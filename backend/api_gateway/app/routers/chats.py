from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.auth import get_current_user
from app.clients import service_clients
from app.database import User
from app.rabbitmq import rpc_client
from app.rate_limit import rate_limit_chat
from app.schemas import (
    ChatMessageOut,
    ChatRequest,
    ChatResponse,
    ChatSessionOut,
    CreateChatRequest,
    EditMessageRequest,
    PaginatedMessagesOut,
    ReactionRequest,
)

router = APIRouter(prefix="/api/chats", tags=["chats"])


async def _chat_req(
    method: str,
    path: str,
    user_id: int,
    json_body: dict | None = None,
):
    return await service_clients.request(
        service_clients.chat,
        method,
        path,
        headers={"X-User-Id": str(user_id)},
        json_body=json_body,
    )


@router.get("", response_model=list[ChatSessionOut])
async def list_chats(current_user: User = Depends(get_current_user)) -> list[ChatSessionOut]:
    chats = await _chat_req("GET", "/chats", current_user.id)
    return [ChatSessionOut(**c) for c in chats]


@router.post("", response_model=ChatSessionOut, status_code=status.HTTP_201_CREATED)
async def create_chat(
    body: CreateChatRequest,
    current_user: User = Depends(get_current_user),
) -> ChatSessionOut:
    chat = await _chat_req(
        "POST",
        "/chats",
        current_user.id,
        {"title": body.title, "type": body.type},
    )
    return ChatSessionOut(**chat)


@router.delete("/{chat_id}")
async def delete_chat(chat_id: str, current_user: User = Depends(get_current_user)) -> dict[str, bool]:
    return await _chat_req("DELETE", f"/chats/{chat_id}", current_user.id)


@router.get("/{chat_id}/messages", response_model=PaginatedMessagesOut)
async def get_chat_messages(
    chat_id: str,
    limit: int = 25,
    before_id: str | None = None,
    current_user: User = Depends(get_current_user),
) -> PaginatedMessagesOut:
    query = f"/chats/{chat_id}/messages?limit={limit}"
    if before_id:
        query += f"&before_id={before_id}"
    data = await _chat_req("GET", query, current_user.id)
    return PaginatedMessagesOut(**data)


@router.post("/{chat_id}/messages", response_model=ChatResponse)
async def send_chat_message(
    chat_id: str,
    body: ChatRequest,
    current_user: User = Depends(rate_limit_chat),
) -> ChatResponse:
    if not body.message.strip() and not body.attachments:
        raise HTTPException(status_code=400, detail="Message text or attachments required")
    if len(body.attachments) > 10:
        raise HTTPException(status_code=400, detail="Maximum 10 photos allowed per message")

    chat_meta = await _chat_req("GET", f"/chats/{chat_id}", current_user.id)
    chat_summary = str(chat_meta.get("summary") or "")
    summarized_count = int(chat_meta.get("summarized_count") or 0)

    # Context optimization: if a rolling summary exists, fetch only the unsummarized tail;
    # if summary is not yet built, fetch from start=0 (token budget is enforced in worker).
    start_idx = summarized_count if (chat_summary.strip() and summarized_count > 0) else 0
    existing_messages = await _chat_req(
        "GET",
        f"/chats/{chat_id}/messages/slice?start={start_idx}&end=-1",
        current_user.id,
    )
    if not isinstance(existing_messages, list):
        existing_messages = []
    total_before = start_idx + len(existing_messages)

    history_payload = [
        {"role": m["role"], "content": m["content"]}
        for m in existing_messages
    ]

    attachments_dicts = [a.model_dump() for a in body.attachments]
    user_msg = await _chat_req(
        "POST",
        f"/chats/{chat_id}/messages",
        current_user.id,
        {
            "role": "user",
            "content": body.message,
            "attachments": attachments_dicts,
            "reply_to_id": body.reply_to_id,
        },
    )

    agent_prompt = body.message or "Analyze the attached image(s)."
    if user_msg.get("reply_to"):
        rt = user_msg["reply_to"]
        agent_prompt = f"[Replying to {rt['role']} message: \"{rt['content']}\"]\n{agent_prompt}"

    try:
        worker_resp = await rpc_client.call(
            action="chat",
            payload={
                "user_id": current_user.id,
                "username": current_user.username,
                "chat_id": chat_id,
                "message": agent_prompt,
                "attachments": attachments_dicts,
                "history": history_payload,
                "summary": chat_summary,
            },
            timeout=300.0,
        )
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc))

    if "error" in worker_resp:
        raise HTTPException(status_code=502, detail=worker_resp["error"])

    reply_text = worker_resp.get("reply", "")
    reply_attachments = worker_resp.get("attachments", [])
    trace = worker_resp.get("trace", [])

    assistant_msg = await _chat_req(
        "POST",
        f"/chats/{chat_id}/messages",
        current_user.id,
        {
            "role": "assistant",
            "content": reply_text,
            "attachments": reply_attachments,
            "trace_json": trace,
        },
    )
    updated_chat = await _chat_req("GET", f"/chats/{chat_id}", current_user.id)

    total_after = total_before + 2
    if total_after - summarized_count >= 10:
        await rpc_client.publish_event(
            "chat.summarize",
            {"user_id": current_user.id, "chat_id": chat_id, "keep_last": 6},
        )

    return ChatResponse(
        chat=ChatSessionOut(**updated_chat),
        user_message=ChatMessageOut(**user_msg),
        assistant_message=ChatMessageOut(**assistant_msg),
        profile_updated=bool(worker_resp.get("profile_updated", False)),
        trace=trace,
    )


@router.patch("/{chat_id}/messages/{msg_id}", response_model=ChatMessageOut)
async def edit_chat_message(
    chat_id: str,
    msg_id: str,
    body: EditMessageRequest,
    current_user: User = Depends(get_current_user),
) -> ChatMessageOut:
    updated = await _chat_req(
        "PATCH",
        f"/chats/{chat_id}/messages/{msg_id}",
        current_user.id,
        {"content": body.content},
    )
    return ChatMessageOut(**updated)


@router.post("/{chat_id}/messages/{msg_id}/reactions", response_model=ChatMessageOut)
async def toggle_message_reaction(
    chat_id: str,
    msg_id: str,
    body: ReactionRequest,
    current_user: User = Depends(get_current_user),
) -> ChatMessageOut:
    updated = await _chat_req(
        "POST",
        f"/chats/{chat_id}/messages/{msg_id}/reactions",
        current_user.id,
        {"emoji": body.emoji},
    )
    return ChatMessageOut(**updated)


@router.get("/{chat_id}/attachments")
async def list_chat_attachments(
    chat_id: str,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    return await _chat_req(
        "GET",
        f"/chats/{chat_id}/attachments?limit={limit}&offset={offset}",
        current_user.id,
    )


@router.get("/{chat_id}/search")
async def search_chat_messages(
    chat_id: str,
    q: str = Query(default=""),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    from urllib.parse import quote

    return await _chat_req(
        "GET",
        f"/chats/{chat_id}/search?q={quote(q)}",
        current_user.id,
    )


@router.get("/{chat_id}/info")
async def get_chat_info(
    chat_id: str,
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    return await _chat_req("GET", f"/chats/{chat_id}/info", current_user.id)


@router.get("/{chat_id}/links")
async def list_chat_links(
    chat_id: str,
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    return await _chat_req("GET", f"/chats/{chat_id}/links", current_user.id)
