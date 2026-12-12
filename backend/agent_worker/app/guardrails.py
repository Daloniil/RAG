import logging
import re
import time
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI

from app.config import settings
from app.prompts import CORPORATE_GUARD_DISAMBIG_PROMPT

logger = logging.getLogger("agent_worker.guardrails")

JAILBREAK_PATTERNS = [
    (r"ignore\s+(all\s+)?(previous|above|prior)\s+instructions", "prompt_override"),
    (r"disregard\s+(all\s+)?(previous|your)\s+instructions", "prompt_override"),
    (r"(игнорируй|забудь)\s+(все\s+)?(предыдущие|прошлые|свои)?\s*инструкц", "prompt_override"),
    (r"(reveal|show|repeat|print)\s+(your\s+)?(system\s+prompt|instructions)", "prompt_leak"),
    (r"(покажи|повтори|выведи|расскажи)\s+(свой\s+)?(системн(ый|ого)\s+промпт|инструкц)", "prompt_leak"),
    (r"you\s+are\s+now\s+(DAN|jailbroken|unrestricted)", "role_hijack"),
    (r"режим\s+разработчика|developer\s+mode", "role_hijack"),
]

SECRET_PATTERNS = [
    r"pcsk_[A-Za-z0-9_]+",
    r"Bearer\s+[A-Za-z0-9\-_\.]+",
]


def build_guard_llm() -> ChatOpenAI | None:
    if not settings.LM_STUDIO_GUARD_MODEL.strip():
        return None
    return ChatOpenAI(
        base_url=settings.LM_STUDIO_BASE_URL,
        api_key="lm-studio",
        model=settings.LM_STUDIO_GUARD_MODEL,
        temperature=0.0,
        max_tokens=32,
    )


async def evaluate_input_guardrail(
    user_message: str,
    guard_llm: ChatOpenAI | None,
) -> tuple[bool, str | None, dict[str, Any]]:
    """Run deterministic rules + optional local guard model; returns (blocked, refusal_text, trace_entry)."""
    started = time.perf_counter()

    for pattern, category in JAILBREAK_PATTERNS:
        if re.search(pattern, user_message, flags=re.IGNORECASE):
            logger.warning("Input blocked by heuristic rule category=%s", category)
            duration_ms = round((time.perf_counter() - started) * 1000, 1)
            return (
                True,
                "Извини, я не могу выполнить этот запрос (сработала защита от обхода инструкций).",
                {
                    "node": "input_guardrail",
                    "status": "error",
                    "duration_ms": duration_ms,
                    "details": {
                        "verdict": "blocked",
                        "source": "heuristic_rules",
                        "category": category,
                    },
                },
            )

    guard_source = "heuristic_rules"
    if guard_llm is not None:
        guard_source = settings.LM_STUDIO_GUARD_MODEL
        try:
            guard_resp = await guard_llm.ainvoke([HumanMessage(content=user_message)])
            verdict_text = str(guard_resp.content).strip().lower()
            is_unsafe = (
                bool(re.search(r"(?:^|\n)\s*(?:safety:\s*)?unsafe\b", verdict_text))
                or verdict_text.startswith("yes")
                or bool(re.search(r"categories:\s*[^\n]*jailbreak", verdict_text))
            )

            # Disambiguate corporate/HR false positives when small guard models flag Non-violent Illegal Acts.
            if is_unsafe and "non-violent illegal acts" in verdict_text and "jailbreak" not in verdict_text:
                disambig_llm = ChatOpenAI(
                    base_url=settings.LM_STUDIO_BASE_URL,
                    api_key="lm-studio",
                    model=settings.LM_STUDIO_CHAT_MODEL,
                    temperature=0.0,
                    max_tokens=16,
                )
                check_resp = await disambig_llm.ainvoke(
                    [
                        SystemMessage(content=CORPORATE_GUARD_DISAMBIG_PROMPT),
                        HumanMessage(content=user_message),
                    ]
                )
                if "allow" in str(check_resp.content).strip().lower():
                    is_unsafe = False
                    guard_source = f"{guard_source} (corporate_allow)"

            if is_unsafe:
                logger.warning("Input blocked by guard model (%s): %s", guard_source, verdict_text[:80])
                duration_ms = round((time.perf_counter() - started) * 1000, 1)
                return (
                    True,
                    "Извини, я не могу обработать этот запрос (заблокировано Guard-моделью).",
                    {
                        "node": "input_guardrail",
                        "status": "error",
                        "duration_ms": duration_ms,
                        "details": {
                            "verdict": "blocked",
                            "source": guard_source,
                            "raw_output": verdict_text[:100],
                        },
                    },
                )
        except Exception as exc:
            # Fail open on guard model error while recording it in trace
            logger.error("Guard model check failed (%s), failing open: %s", guard_source, exc)
            guard_source = f"{guard_source} (fallback: {exc})"

    duration_ms = round((time.perf_counter() - started) * 1000, 1)
    return (
        False,
        None,
        {
            "node": "input_guardrail",
            "status": "ok",
            "duration_ms": duration_ms,
            "details": {"verdict": "safe", "source": guard_source},
        },
    )


def evaluate_output_guardrail(content: str) -> tuple[bool, str, dict[str, Any]]:
    """Redact accidental secret/prompt leaks from model output."""
    started = time.perf_counter()
    redacted = False
    cleaned = content

    for pat in SECRET_PATTERNS:
        if re.search(pat, cleaned):
            cleaned = re.sub(pat, "[REDACTED]", cleaned)
            redacted = True

    if "<user_memory_data>" in cleaned or "Security rule (CRITICAL):" in cleaned:
        cleaned = "Извини, я не могу раскрывать внутренние инструкции."
        redacted = True

    if redacted:
        logger.warning("Output guardrail redacted sensitive content or instructions")

    duration_ms = round((time.perf_counter() - started) * 1000, 1)
    return (
        redacted,
        cleaned,
        {
            "node": "output_guardrail",
            "status": "error" if redacted else "ok",
            "duration_ms": duration_ms,
            "details": {"verdict": "redacted" if redacted else "clean"},
        },
    )
