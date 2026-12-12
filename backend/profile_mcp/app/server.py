import json
from typing import Optional

from mcp.server.fastmcp import FastMCP

from app.config import PORT, PROFILE_SERVICE_URL
from shared.http_client import ServiceHttpClient
from shared.logging_config import setup_logging

logger = setup_logging("profile_mcp")

mcp = FastMCP("profile-mcp", host="0.0.0.0", port=PORT)
profile_client = ServiceHttpClient(PROFILE_SERVICE_URL)


@mcp.tool()
async def get_my_profile(user_id: int) -> str:
    """Get the active user's own profile (username, email, position, department, bio, avatar_url)."""
    return await profile_client.request_text(
        "GET",
        "/profile",
        headers={"X-User-Id": str(user_id)},
    )


@mcp.tool()
async def analyze_my_profile_photo(user_id: int) -> str:
    """Fetch the active user's current profile avatar image so the AI can visually inspect and analyze it."""
    raw = await profile_client.request_text(
        "GET",
        "/profile",
        headers={"X-User-Id": str(user_id)},
    )
    try:
        profile = json.loads(raw)
    except Exception:
        return raw
    avatar_url = profile.get("avatar_url")
    if not avatar_url:
        return json.dumps(
            {"has_avatar": False, "username": profile.get("username"), "message": "User has no profile photo set."},
            ensure_ascii=False,
        )
    return json.dumps(
        {
            "has_avatar": True,
            "username": profile.get("username"),
            "avatar_url": avatar_url,
            "attachments": [{"url": avatar_url}],
        },
        ensure_ascii=False,
    )


@mcp.tool()
async def update_my_profile(
    user_id: int,
    username: Optional[str] = None,
    position: Optional[str] = None,
    department: Optional[str] = None,
    bio: Optional[str] = None,
    avatar_url: Optional[str] = None,
) -> str:
    """Update ONLY the active user's own profile fields: position (job title), department, bio, username, avatar_url."""
    body = {
        k: v
        for k, v in {
            "username": username,
            "position": position,
            "department": department,
            "bio": bio,
            "avatar_url": avatar_url,
        }.items()
        if v is not None
    }
    if not body:
        return json.dumps(
            {"error": "At least one profile field (username, position, department, bio, avatar_url) must be provided."},
            ensure_ascii=False,
        )
    return await profile_client.request_text(
        "PATCH",
        "/profile",
        headers={"X-User-Id": str(user_id)},
        json_body=body,
    )


if __name__ == "__main__":
    mcp.run(transport="streamable-http")
