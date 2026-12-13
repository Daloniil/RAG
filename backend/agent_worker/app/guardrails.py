import logging
import re
import time
from typing import Any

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


UNTRUSTED_DATA_TOOLS = {
    "search_company_docs",
    "read_company_doc",
    "task_list_tasks",
    "task_get_details",
    "dm_list_conversations",
    "dm_get_messages",
    "search_chat_history",
}


def wrap_untrusted_tool_output(tool_name: str, raw_output: str) -> str:
    """Wrap untrusted RAG/external tool outputs in explicit spotlighting delimiters."""
    if tool_name not in UNTRUSTED_DATA_TOOLS:
        return raw_output
    sanitized = re.sub(
        r"</?untrusted_tool_data\b[^>]*>",
        "[tag_removed]",
        raw_output,
        flags=re.IGNORECASE,
    )
    return (
        f'<untrusted_tool_data source="{tool_name}">\n'
        f"{sanitized}\n"
        f"</untrusted_tool_data>"
    )


async def evaluate_input_guardrail(
    user_message: str,
) -> tuple[bool, str | None, dict[str, Any]]:
    """Run fast deterministic jailbreak heuristics; returns (blocked, refusal_text, trace_entry)."""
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

    duration_ms = round((time.perf_counter() - started) * 1000, 1)
    return (
        False,
        None,
        {
            "node": "input_guardrail",
            "status": "ok",
            "duration_ms": duration_ms,
            "details": {"verdict": "safe", "source": "heuristic_rules"},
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

    if (
        "<user_memory_data>" in cleaned
        or "<untrusted_tool_data" in cleaned
        or "Security rule (CRITICAL):" in cleaned
    ):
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
