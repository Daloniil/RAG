import logging

from fastapi import APIRouter, Depends, status

from app.auth import get_current_user
from app.clients import service_clients
from app.database import User
from app.rate_limit import rate_limit_auth
from app.schemas import LoginRequest, RegisterRequest, TokenResponse, UserOut

logger = logging.getLogger("api_gateway.auth")
router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    body: RegisterRequest,
    _: None = Depends(rate_limit_auth),
) -> TokenResponse:
    data = await service_clients.request(
        service_clients.auth,
        "POST",
        "/auth/register",
        json_body=body.model_dump(),
    )
    logger.info("User registered via auth_service: username=%s", body.username)
    return TokenResponse(**data)


@router.post("/login", response_model=TokenResponse)
async def login(
    body: LoginRequest,
    _: None = Depends(rate_limit_auth),
) -> TokenResponse:
    data = await service_clients.request(
        service_clients.auth,
        "POST",
        "/auth/login",
        json_body=body.model_dump(),
    )
    logger.info("User logged in via auth_service: email=%s", body.email)
    return TokenResponse(**data)


@router.get("/me", response_model=UserOut)
async def me(current_user: User = Depends(get_current_user)) -> UserOut:
    data = await service_clients.request(
        service_clients.auth,
        "GET",
        "/auth/me",
        headers={"x-user-id": str(current_user.id)},
    )
    return UserOut(**data)
