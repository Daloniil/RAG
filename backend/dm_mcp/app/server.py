import json
from typing import Any, Optional
from urllib.parse import quote

from mcp.server.fastmcp import FastMCP

from app.config import DM_SERVICE_URL, PORT
from shared.http_client import ServiceHttpClient
from shared.logging_config import setup_logging

logger = setup_logging("dm_mcp")

mcp = FastMCP("dm-mcp", host="0.0.0.0", port=PORT)
dm_client = ServiceHttpClient(DM_SERVICE_URL)


async def _available_peers(username: str) -> list[str]:
    raw = await dm_client.request_text(
        "GET",
        "/dm/conversations",
        headers={"X-Username": username},
    )
    try:
        items = json.loads(raw)
        if isinstance(items, list):
            return [c["username"] for c in items if isinstance(c, dict) and c.get("username")]
    except Exception:
        pass
    return []


@mcp.tool()
async def dm_list_conversations(username: str) -> str:
    """List the active user's direct-message conversations with company colleagues, including last messages and unread counts."""
    return await dm_client.request_text(
        "GET",
        "/dm/conversations",
        headers={"X-Username": username},
    )


@mcp.tool()
async def dm_get_messages(
    username: str,
    peer_username: str,
    limit: int = 30,
) -> str:
    """Read direct messages between the active user and a colleague (peer_username) to summarize or inspect shared images/tasks/reactions."""
    safe_peer = quote(peer_username.strip(), safe="")
    raw = await dm_client.request_text(
        "GET",
        f"/dm/messages/{safe_peer}",
        params={"limit": max(1, min(limit, 200))},
        headers={"X-Username": username},
    )
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict) and parsed.get("status_code") == 404:
            peers = await _available_peers(username)
            return json.dumps(
                {
                    "error": f"Colleague '{peer_username}' not found.",
                    "available_usernames": peers,
                    "hint": "Retry dm_get_messages with an exact username from available_usernames.",
                },
                ensure_ascii=False,
            )
    except Exception:
        pass
    return raw


@mcp.tool()
async def dm_send_message(
    sender_username: str,
    recipient_username: str,
    content: str = "",
    attachments: Optional[list[dict[str, Any]]] = None,
    task_ids: Optional[list[int]] = None,
    reply_to_id: Optional[int] = None,
) -> str:
    """Send a direct message from the active user (sender_username) to a colleague (recipient_username). Supports text, image attachments (from generate_images or task/comment attachments retrieved via task_get_details), Kanban task_ids, and reply_to_id."""
    safe_recipient = quote(recipient_username.strip(), safe="")
    raw = await dm_client.request_text(
        "POST",
        f"/dm/messages/{safe_recipient}",
        json_body={
            "content": content,
            "attachments": attachments or [],
            "task_ids": task_ids or [],
            "reply_to_id": reply_to_id,
        },
        headers={"X-Username": sender_username},
    )
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict) and parsed.get("status_code") == 404:
            peers = await _available_peers(sender_username)
            return json.dumps(
                {
                    "error": f"Colleague '{recipient_username}' not found.",
                    "available_usernames": peers,
                    "hint": "Retry dm_send_message with an exact username from available_usernames.",
                },
                ensure_ascii=False,
            )
    except Exception:
        pass
    return raw


@mcp.tool()
async def dm_edit_message(username: str, message_id: int, content: str) -> str:
    """Edit one of the active user's own direct messages by message_id."""
    return await dm_client.request_text(
        "PATCH",
        f"/dm/messages/{message_id}",
        json_body={"content": content},
        headers={"X-Username": username},
    )


@mcp.tool()
async def dm_delete_message(username: str, message_id: int) -> str:
    """Delete one of the active user's own direct messages by message_id."""
    return await dm_client.request_text(
        "DELETE",
        f"/dm/messages/{message_id}",
        headers={"X-Username": username},
    )


@mcp.tool()
async def dm_react_message(username: str, message_id: int, emoji: str) -> str:
    """Toggle an emoji reaction (e.g. '👍', '❤️', '🔥') on a direct message in a conversation the active user participates in."""
    return await dm_client.request_text(
        "POST",
        f"/dm/messages/{message_id}/reactions",
        json_body={"emoji": emoji},
        headers={"X-Username": username},
    )


@mcp.tool()
async def dm_forward_message(
    username: str,
    recipient_username: str,
    message_id: int,
) -> str:
    """Forward a direct message (message_id) from any of the active user's conversations to another colleague (recipient_username)."""
    safe_recipient = quote(recipient_username.strip(), safe="")
    raw = await dm_client.request_text(
        "POST",
        f"/dm/messages/{safe_recipient}/forward",
        json_body={"message_id": message_id},
        headers={"X-Username": username},
    )
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict) and parsed.get("status_code") == 404:
            peers = await _available_peers(username)
            return json.dumps(
                {
                    "error": f"Colleague '{recipient_username}' or message #{message_id} not found.",
                    "available_usernames": peers,
                },
                ensure_ascii=False,
            )
    except Exception:
        pass
    return raw


if __name__ == "__main__":
    mcp.run(transport="streamable-http")
