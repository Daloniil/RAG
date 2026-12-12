from langchain_core.messages import HumanMessage
from langchain_openai import ChatOpenAI

from app.config import settings
from app.prompts import SUMMARIZE_PROMPT_TEMPLATE


async def summarize_chat_slice(previous_summary: str, messages: list[dict[str, str]]) -> str:
    """Compress older conversation turns into a concise rolling summary."""
    llm = ChatOpenAI(
        base_url=settings.LM_STUDIO_BASE_URL,
        api_key="lm-studio",
        model=settings.LM_STUDIO_CHAT_MODEL,
        temperature=0.1,
        max_tokens=350,
    )
    turns_text = "\n".join(f"{m.get('role', 'user')}: {m.get('content', '')}" for m in messages)
    prompt = SUMMARIZE_PROMPT_TEMPLATE.format(
        previous_summary=previous_summary or "(empty)",
        turns_text=turns_text,
    )
    resp = await llm.ainvoke([HumanMessage(content=prompt)])
    return str(resp.content).strip()
