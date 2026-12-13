from typing import Any

from fastapi import APIRouter, Depends

from app.auth import get_current_user, invalidate_user_cache
from app.clients import service_clients
from app.database import User
from app.schemas import UpdateProfileRequest, UploadAvatarRequest, UserOut

router = APIRouter(prefix="/api", tags=["profile & media"])


@router.get("/users/{username}/profile", response_model=UserOut)
async def get_user_profile_by_username(
    username: str,
    _: User = Depends(get_current_user),
) -> UserOut:
    data = await service_clients.request(
        service_clients.profile,
        "GET",
        f"/profile/by-username/{username}",
    )
    return UserOut(**data)


@router.patch("/auth/profile", response_model=UserOut)
async def update_profile(
    body: UpdateProfileRequest,
    current_user: User = Depends(get_current_user),
) -> UserOut:
    data = await service_clients.request(
        service_clients.profile,
        "PATCH",
        "/profile",
        headers={"X-User-Id": str(current_user.id)},
        json_body=body.model_dump(exclude_none=True),
    )
    await invalidate_user_cache(current_user.id)
    return UserOut(**data)


@router.post("/auth/profile/avatar", response_model=UserOut)
async def upload_profile_avatar(
    body: UploadAvatarRequest,
    current_user: User = Depends(get_current_user),
) -> UserOut:
    data = await service_clients.request(
        service_clients.profile,
        "POST",
        "/profile/avatar",
        headers={"X-User-Id": str(current_user.id)},
        json_body={"data_url": body.data_url},
    )
    await invalidate_user_cache(current_user.id)
    return UserOut(**data)


@router.post("/media/check")
async def check_media_hashes(
    body: dict[str, Any],
    _: User = Depends(get_current_user),
) -> dict:
    return await service_clients.request(
        service_clients.profile,
        "POST",
        "/media/check",
        json_body=body,
    )


@router.post("/media/upload")
async def upload_media(
    body: dict[str, Any],
    _: User = Depends(get_current_user),
) -> dict:
    return await service_clients.request(
        service_clients.profile,
        "POST",
        "/media/upload",
        json_body=body,
        timeout=30.0,
    )
