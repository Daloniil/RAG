from fastapi import Depends, HTTPException, Request, status

from app.auth import get_current_user
from app.database import User
from app.redis_store import redis_store


async def _enforce_limit(key: str, limit: int, window_seconds: int) -> None:
    if redis_store.client is None:
        return
    count = await redis_store.client.incr(key)
    if count == 1:
        await redis_store.client.expire(key, window_seconds)
    if count > limit:
        ttl = await redis_store.client.ttl(key)
        retry_after = max(ttl, 1)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Rate limit exceeded ({limit} requests per {window_seconds}s). Retry in {retry_after}s.",
            headers={"Retry-After": str(retry_after)},
        )


async def rate_limit_auth(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    await _enforce_limit(key=f"rl:auth:{client_ip}", limit=15, window_seconds=60)


async def rate_limit_chat(current_user: User = Depends(get_current_user)) -> User:
    await _enforce_limit(key=f"rl:chat:user:{current_user.id}", limit=20, window_seconds=60)
    return current_user
