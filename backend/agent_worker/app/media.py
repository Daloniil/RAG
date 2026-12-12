import base64
import json
from typing import Any

import httpx
from langchain_core.messages import BaseMessage, HumanMessage, ToolMessage

from app.config import settings


def approx_token_count(messages: list[BaseMessage]) -> int:
    total_chars = 0
    for m in messages:
        if isinstance(m.content, str):
            total_chars += len(m.content)
        elif isinstance(m.content, list):
            for part in m.content:
                if isinstance(part, dict) and part.get("type") == "text":
                    total_chars += len(str(part.get("text", "")))
                elif isinstance(part, dict) and part.get("type") == "image_url":
                    total_chars += 600
        else:
            total_chars += len(str(m.content))
    return max(1, total_chars // 4)


def _guess_content_type(url: str, fallback: str = "image/jpeg") -> str:
    lower = url.lower()
    if lower.endswith(".png"):
        return "image/png"
    if lower.endswith(".webp"):
        return "image/webp"
    if lower.endswith(".jpg") or lower.endswith(".jpeg"):
        return "image/jpeg"
    return fallback


def _resolve_s3_path(url: str) -> str | None:
    if url.startswith("/media/"):
        return f"/buckets/chat-media/{url[len('/media/'):]}"
    if url.startswith("/avatars/"):
        return f"/buckets/avatars/{url[len('/avatars/'):]}"
    return None


async def build_multimodal_human_message(
    user_message: str, attachments: list[dict[str, Any]]
) -> HumanMessage:
    if not attachments:
        return HumanMessage(content=user_message)

    content_parts: list[dict[str, Any]] = [{"type": "text", "text": user_message}]
    async with httpx.AsyncClient(base_url=settings.S3_FILER_URL, timeout=15.0) as client:
        for idx, att in enumerate(attachments[:10], start=1):
            url = str(att.get("url", ""))
            ctype = str(att.get("contentType") or _guess_content_type(url))
            s3_path = _resolve_s3_path(url)
            if not s3_path:
                continue
            try:
                resp = await client.get(s3_path)
                if resp.status_code == 200:
                    b64 = base64.b64encode(resp.content).decode("ascii")
                    content_parts.append({"type": "text", "text": f"Image #{idx} ({url}):"})
                    content_parts.append(
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:{ctype};base64,{b64}"},
                        }
                    )
            except Exception:
                pass
    return HumanMessage(content=content_parts)


def extract_attachments_from_tool_output(parsed_output: Any) -> list[dict[str, Any]]:
    """Extract unique /media/ or /avatars/ image attachments from tool outputs."""
    collected: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    def _add_url(att: dict[str, Any]) -> None:
        url = str(att.get("url", ""))
        if (url.startswith("/media/") or url.startswith("/avatars/")) and url not in seen_urls:
            seen_urls.add(url)
            collected.append(att)

    def _collect_list(items: Any) -> None:
        if not isinstance(items, list):
            return
        for att in items:
            if isinstance(att, dict):
                _add_url(att)

    def _visit(node: Any) -> None:
        if isinstance(node, str):
            try:
                _visit(json.loads(node))
            except Exception:
                return
        elif isinstance(node, list):
            for item in node:
                _visit(item)
        elif isinstance(node, dict):
            if node.get("type") == "text" and isinstance(node.get("text"), str):
                _visit(node["text"])
            _collect_list(node.get("attachments"))
            if isinstance(node.get("comments"), list):
                for c in node["comments"]:
                    if isinstance(c, dict):
                        _collect_list(c.get("attachments"))

    _visit(parsed_output)
    return collected[:10]


def compact_messages_for_llm(
    messages: list[BaseMessage],
    keep_full_tool_msgs: int = 12,
    max_old_tool_chars: int = 1200,
) -> list[BaseMessage]:
    """Keep recent tool outputs in full while compacting older tool results and stale multimodal frames."""
    tool_indices = [i for i, m in enumerate(messages) if isinstance(m, ToolMessage)]
    keep_tool_set = set(tool_indices[-keep_full_tool_msgs:])

    # Find the latest tool-injected multimodal HumanMessage so older base64 frames aren't repeated
    tool_image_indices = [
        i
        for i, m in enumerate(messages)
        if isinstance(m, HumanMessage)
        and isinstance(m.content, list)
        and any(
            isinstance(p, dict)
            and p.get("type") == "text"
            and "Attached images retrieved from" in str(p.get("text", ""))
            for p in m.content
        )
    ]
    latest_tool_img_idx = tool_image_indices[-1] if tool_image_indices else -1

    compacted: list[BaseMessage] = []
    for i, m in enumerate(messages):
        if isinstance(m, ToolMessage) and i not in keep_tool_set:
            text = m.content if isinstance(m.content, str) else str(m.content)
            if len(text) > max_old_tool_chars:
                text = f"{text[:max_old_tool_chars]}... [compacted older tool output]"
            compacted.append(ToolMessage(content=text, tool_call_id=m.tool_call_id))
        elif i in tool_image_indices and i != latest_tool_img_idx:
            compacted.append(
                HumanMessage(content="[Earlier tool-attached images compacted to save context]")
            )
        else:
            compacted.append(m)
    return compacted
