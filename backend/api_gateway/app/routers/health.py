from fastapi import APIRouter

from app.clients import service_clients
from app.rabbitmq import rpc_client
from app.redis_store import redis_store

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health")
async def health() -> dict[str, str]:
    rmq_ok = bool(rpc_client.connection and not rpc_client.connection.is_closed)
    redis_ok = await redis_store.ping()
    chat_ok = await service_clients.ping(service_clients.chat)
    task_ok = await service_clients.ping(service_clients.task)
    profile_ok = await service_clients.ping(service_clients.profile)
    whisper_ok = await service_clients.ping(service_clients.whisper)

    return {
        "status": "ok",
        "rabbitmq": "connected" if rmq_ok else "disconnected",
        "redis": "connected" if redis_ok else "disconnected",
        "chat_service": "connected" if chat_ok else "disconnected",
        "task_service": "connected" if task_ok else "disconnected",
        "profile_service": "connected" if profile_ok else "disconnected",
        "whisper": "connected" if whisper_ok else "disconnected",
    }
