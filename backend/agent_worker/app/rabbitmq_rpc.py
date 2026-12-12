from typing import Any

from app.config import settings
from shared.rabbitmq import call_rabbitmq_rpc


async def call_docs_sync(action: str, payload: dict[str, Any], timeout: float = 60.0) -> dict[str, Any]:
    """Send an RPC request from agent_worker to docs_sync_worker via RabbitMQ ('docs.sync')."""
    return await call_rabbitmq_rpc(
        rabbitmq_url=settings.RABBITMQ_URL,
        routing_key="docs.sync",
        action=action,
        payload=payload,
        timeout=timeout,
    )
