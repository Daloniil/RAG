from typing import Any
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Query, status

from app.auth import get_current_user
from app.clients import service_clients
from app.database import User

router = APIRouter(prefix="/api", tags=["board"])


async def _task_req(
    method: str,
    path: str,
    username: str,
    json_body: dict[str, Any] | None = None,
) -> Any:
    return await service_clients.request(
        service_clients.task,
        method,
        path,
        headers={"X-Username": username},
        json_body=json_body,
    )


@router.get("/board-users")
async def board_users(current_user: User = Depends(get_current_user)) -> list[dict]:
    return await _task_req("GET", "/users", current_user.username)


@router.get("/board-tasks")
async def board_list_tasks(
    status_filter: str | None = Query(default=None, alias="status"),
    priority: str | None = None,
    assignee_username: str | None = None,
    search: str | None = None,
    sort: str | None = None,
    current_user: User = Depends(get_current_user),
) -> list[dict]:
    params = {
        k: v
        for k, v in {
            "status": status_filter,
            "priority": priority,
            "assignee_username": assignee_username,
            "search": search,
            "sort": sort,
        }.items()
        if v is not None and str(v).strip() != ""
    }
    qs = f"?{urlencode(params)}" if params else ""
    return await _task_req("GET", f"/tasks{qs}", current_user.username)


@router.get("/board-tasks/{task_id}")
async def board_get_task(task_id: int, current_user: User = Depends(get_current_user)) -> dict:
    return await _task_req("GET", f"/tasks/{task_id}", current_user.username)


@router.post("/board-tasks", status_code=status.HTTP_201_CREATED)
async def board_create_task(
    body: dict[str, Any],
    current_user: User = Depends(get_current_user),
) -> dict:
    return await _task_req("POST", "/tasks", current_user.username, body)


@router.patch("/board-tasks/{task_id}")
async def board_update_task(
    task_id: int,
    body: dict[str, Any],
    current_user: User = Depends(get_current_user),
) -> dict:
    return await _task_req("PATCH", f"/tasks/{task_id}", current_user.username, body)


@router.delete("/board-tasks/{task_id}")
async def board_delete_task(task_id: int, current_user: User = Depends(get_current_user)) -> dict:
    return await _task_req("DELETE", f"/tasks/{task_id}", current_user.username)


@router.post("/board-tasks/{task_id}/comments", status_code=status.HTTP_201_CREATED)
async def board_add_comment(
    task_id: int,
    body: dict[str, Any],
    current_user: User = Depends(get_current_user),
) -> dict:
    return await _task_req("POST", f"/tasks/{task_id}/comments", current_user.username, body)


@router.delete("/board-tasks/{task_id}/comments/{comment_id}")
async def board_delete_comment(
    task_id: int,
    comment_id: int,
    current_user: User = Depends(get_current_user),
) -> dict:
    return await _task_req(
        "DELETE",
        f"/tasks/{task_id}/comments/{comment_id}",
        current_user.username,
    )
