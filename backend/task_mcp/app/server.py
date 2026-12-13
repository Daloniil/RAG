import json
from typing import Any, Literal, Optional

from mcp.server.fastmcp import FastMCP

from app.config import PORT, TASK_SERVICE_URL
from shared.http_client import ServiceHttpClient
from shared.logging_config import setup_logging

logger = setup_logging("task_mcp")

mcp = FastMCP("task-mcp", host="0.0.0.0", port=PORT)
task_client = ServiceHttpClient(TASK_SERVICE_URL)


@mcp.tool()
async def task_list_users() -> str:
    """List all registered users (usernames) so you can assign tasks or @mention them."""
    return await task_client.request_text("GET", "/users")


@mcp.tool()
async def task_list_tasks(
    status: Optional[Literal["todo", "in_progress", "review", "done"]] = None,
    assignee_username: Optional[str] = None,
) -> str:
    """List tasks on the global Kanban board, optionally filtered by status or exact assignee_username (call task_list_users first if you only know a person's display/first name)."""
    resolved_assignee = assignee_username
    if assignee_username and assignee_username not in {"all", "unassigned"}:
        users_raw = await task_client.request_text("GET", "/users")
        try:
            users = json.loads(users_raw)
        except Exception:
            users = []
        if isinstance(users, list):
            usernames = [u["username"] for u in users if isinstance(u, dict) and u.get("username")]
            target = assignee_username.strip().lower()
            matched = next((u for u in usernames if u.lower() == target), None)
            if matched is None:
                return json.dumps(
                    {
                        "tasks": [],
                        "warning": f"User '{assignee_username}' not found.",
                        "available_usernames": usernames,
                        "hint": "Retry task_list_tasks with the exact matching username from available_usernames.",
                    },
                    ensure_ascii=False,
                )
            resolved_assignee = matched

    params = {
        k: v
        for k, v in {"status": status, "assignee_username": resolved_assignee}.items()
        if v is not None
    }
    return await task_client.request_text("GET", "/tasks", params=params or None)


@mcp.tool()
async def task_get_details(task_id: int) -> str:
    """Get full details of a specific task by its numeric ID, including all comments and @mentions."""
    return await task_client.request_text("GET", f"/tasks/{task_id}")


@mcp.tool()
async def task_create(
    title: str,
    description: str = "",
    status: Literal["todo", "in_progress", "review", "done"] = "todo",
    priority: Literal["low", "medium", "high"] = "medium",
    assignee_username: Optional[str] = None,
    creator_username: str = "agent",
    due_date: Optional[str] = None,
    attachments: Optional[list[dict[str, Any]]] = None,
) -> str:
    """Create a new task on the global Kanban board (supports up to 5 photo attachments) and broadcast a WebSocket event."""
    return await task_client.request_text(
        "POST",
        "/tasks",
        json_body={
            "title": title,
            "description": description,
            "status": status,
            "priority": priority,
            "assignee_username": assignee_username,
            "due_date": due_date,
            "attachments": attachments or [],
        },
        headers={"X-Username": creator_username},
    )


@mcp.tool()
async def task_update(
    task_id: int,
    title: Optional[str] = None,
    description: Optional[str] = None,
    status: Optional[Literal["todo", "in_progress", "review", "done"]] = None,
    priority: Optional[Literal["low", "medium", "high"]] = None,
    assignee_username: Optional[str] = None,
    attachments: Optional[list[dict[str, Any]]] = None,
) -> str:
    """Update a task's status, owner (assignee_username), priority, title, description, or photo attachments (max 5)."""
    body = {
        k: v
        for k, v in {
            "title": title,
            "description": description,
            "status": status,
            "priority": priority,
            "assignee_username": assignee_username,
            "attachments": attachments,
        }.items()
        if v is not None
    }
    return await task_client.request_text("PATCH", f"/tasks/{task_id}", json_body=body)


@mcp.tool()
async def task_add_comment(
    task_id: int,
    content: str,
    author_username: str = "agent",
    attachments: Optional[list[dict[str, Any]]] = None,
) -> str:
    """Add a comment to a task (supports @username tags and up to 2 photo attachments) and broadcast a WebSocket event."""
    return await task_client.request_text(
        "POST",
        f"/tasks/{task_id}/comments",
        json_body={"content": content, "attachments": attachments or []},
        headers={"X-Username": author_username},
    )


@mcp.tool()
async def task_delete_comment(
    task_id: int,
    comment_id: int,
    author_username: str = "agent",
) -> str:
    """Delete a comment from a task. Users can ONLY delete their own comments."""
    return await task_client.request_text(
        "DELETE",
        f"/tasks/{task_id}/comments/{comment_id}",
        headers={"X-Username": author_username},
    )


@mcp.tool()
async def task_delete(task_id: int) -> str:
    """Delete a global Kanban task by its numeric ID."""
    return await task_client.request_text("DELETE", f"/tasks/{task_id}")


if __name__ == "__main__":
    mcp.run(transport="streamable-http")
