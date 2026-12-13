from datetime import datetime, timedelta, timezone
import json
import time
import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients import service_clients
from app.config import settings
from app.database import User, get_read_db
from app.redis_store import redis_store

bearer_scheme = HTTPBearer()


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))


def create_access_token(user_id: int, username: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "username": username,
        "iat": now,
        "exp": now + timedelta(minutes=settings.JWT_EXPIRE_MINUTES),
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


# L1 in-memory user cache (5s TTL, bounded to 5000 entries) in front of L2 Redis Cluster
_L1_USER_CACHE: dict[int, tuple[float, dict]] = {}
_L1_TTL_SEC = 5.0
_L1_MAX_ENTRIES = 5000


def _user_from_dict(data: dict) -> User:
    created_at = data.get("created_at")
    return User(
        id=int(data["id"]),
        username=data["username"],
        email=data["email"],
        hashed_password="",
        avatar_url=data.get("avatar_url"),
        position=data.get("position"),
        department=data.get("department"),
        bio=data.get("bio"),
        created_at=datetime.fromisoformat(created_at) if created_at else datetime.now(timezone.utc),
    )


async def invalidate_user_cache(user_id: int) -> None:
    _L1_USER_CACHE.pop(user_id, None)
    if redis_store.client is None:
        return
    try:
        await redis_store.client.delete(f"user_cache:{user_id}")
    except Exception:
        pass


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_read_db),
) -> User:
    token = credentials.credentials
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired access token",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        user_id_str = payload.get("sub")
        if user_id_str is None:
            raise credentials_exception
        user_id = int(user_id_str)
    except (jwt.PyJWTError, ValueError):
        raise credentials_exception

    now = time.monotonic()
    l1_entry = _L1_USER_CACHE.get(user_id)
    if l1_entry is not None:
        expires_at, l1_data = l1_entry
        if now < expires_at:
            return _user_from_dict(l1_data)
        _L1_USER_CACHE.pop(user_id, None)

    cache_key = f"user_cache:{user_id}"
    if redis_store.client is not None:
        try:
            cached = await redis_store.client.get(cache_key)
            if cached:
                data = json.loads(cached)
                if len(_L1_USER_CACHE) >= _L1_MAX_ENTRIES:
                    _L1_USER_CACHE.pop(next(iter(_L1_USER_CACHE)), None)
                _L1_USER_CACHE[user_id] = (now + _L1_TTL_SEC, data)
                return _user_from_dict(data)
        except Exception:
            pass

    user: User | None = None
    try:
        prof = await service_clients.request(
            service_clients.profile,
            "GET",
            "/profile",
            headers={"x-user-id": str(user_id)},
        )
        if isinstance(prof, dict) and prof.get("id"):
            user = _user_from_dict(prof)
    except HTTPException as exc:
        if exc.status_code == 404:
            raise credentials_exception
    except Exception:
        pass

    if user is None:
        result = await db.execute(select(User).where(User.id == user_id))
        user = result.scalar_one_or_none()
    if user is None:
        raise credentials_exception

    payload_dict = {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "avatar_url": user.avatar_url,
        "position": user.position,
        "department": user.department,
        "bio": user.bio,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }
    if len(_L1_USER_CACHE) >= _L1_MAX_ENTRIES:
        _L1_USER_CACHE.pop(next(iter(_L1_USER_CACHE)), None)
    _L1_USER_CACHE[user_id] = (time.monotonic() + _L1_TTL_SEC, payload_dict)

    if redis_store.client is not None:
        try:
            await redis_store.client.set(cache_key, json.dumps(payload_dict), ex=45)
        except Exception:
            pass

    return user
