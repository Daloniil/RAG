from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, status

from app.auth import get_current_user
from app.clients import service_clients
from app.database import User

router = APIRouter(prefix="/api/dm", tags=["dm"])


async def _dm_req(
    method: str,
    path: str,
    username: str,
    json_body: dict[str, Any] | None = None,
    user_id: int | None = None,
) -> Any:
    headers = {"X-Username": username}
    if user_id is not None:
        headers["X-User-Id"] = str(user_id)
    return await service_clients.request(
        service_clients.dm,
        method,
        path,
        headers=headers,
        json_body=json_body,
    )


@router.get("/conversations")
async def dm_list_conversations(
    current_user: User = Depends(get_current_user),
) -> list[dict[str, Any]]:
    return await _dm_req(
        "GET",
        "/dm/conversations",
        current_user.username,
        user_id=current_user.id,
    )


@router.get("/messages/{peer_username}/attachments")
async def dm_list_attachments(
    peer_username: str,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    safe_peer = quote(peer_username.strip(), safe="")
    return await _dm_req(
        "GET",
        f"/dm/messages/{safe_peer}/attachments?limit={limit}&offset={offset}",
        current_user.username,
    )


@router.get("/messages/{peer_username}/search")
async def dm_search_messages(
    peer_username: str,
    q: str = Query(default=""),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    safe_peer = quote(peer_username.strip(), safe="")
    return await _dm_req(
        "GET",
        f"/dm/messages/{safe_peer}/search?q={quote(q)}",
        current_user.username,
    )


@router.get("/messages/{peer_username}/info")
async def dm_get_info(
    peer_username: str,
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    safe_peer = quote(peer_username.strip(), safe="")
    return await _dm_req(
        "GET",
        f"/dm/messages/{safe_peer}/info",
        current_user.username,
    )


@router.get("/messages/{peer_username}/links")
async def dm_list_links(
    peer_username: str,
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    safe_peer = quote(peer_username.strip(), safe="")
    return await _dm_req(
        "GET",
        f"/dm/messages/{safe_peer}/links",
        current_user.username,
    )


@router.get("/messages/{peer_username}")
async def dm_get_messages(
    peer_username: str,
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    safe_peer = quote(peer_username.strip(), safe="")
    return await _dm_req(
        "GET",
        f"/dm/messages/{safe_peer}?limit={limit}",
        current_user.username,
        user_id=current_user.id,
    )


@router.post("/messages/{peer_username}", status_code=status.HTTP_201_CREATED)
async def dm_send_message(
    peer_username: str,
    payload: dict[str, Any],
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    safe_peer = quote(peer_username.strip(), safe="")
    return await _dm_req(
        "POST",
        f"/dm/messages/{safe_peer}",
        current_user.username,
        json_body=payload,
    )


@router.post("/messages/{peer_username}/read")
async def dm_mark_read(
    peer_username: str,
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    safe_peer = quote(peer_username.strip(), safe="")
    return await _dm_req(
        "POST",
        f"/dm/messages/{safe_peer}/read",
        current_user.username,
        user_id=current_user.id,
    )


@router.patch("/messages/{message_id}")
async def dm_edit_message(
    message_id: int,
    payload: dict[str, Any],
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    return await _dm_req(
        "PATCH",
        f"/dm/messages/{message_id}",
        current_user.username,
        json_body=payload,
    )


@router.delete("/messages/{message_id}")
async def dm_delete_message(
    message_id: int,
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    return await _dm_req(
        "DELETE",
        f"/dm/messages/{message_id}",
        current_user.username,
    )


@router.post("/messages/{message_id}/reactions")
async def dm_toggle_reaction(
    message_id: int,
    payload: dict[str, Any],
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    return await _dm_req(
        "POST",
        f"/dm/messages/{message_id}/reactions",
        current_user.username,
        json_body=payload,
    )


@router.post("/messages/{peer_username}/forward", status_code=status.HTTP_201_CREATED)
async def dm_forward_message(
    peer_username: str,
    payload: dict[str, Any],
    current_user: User = Depends(get_current_user),
) -> dict[str, Any]:
    safe_peer = quote(peer_username.strip(), safe="")
    return await _dm_req(
        "POST",
        f"/dm/messages/{safe_peer}/forward",
        current_user.username,
        json_body=payload,
    )
