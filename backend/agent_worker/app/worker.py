import asyncio
import json
import logging
from typing import Any

import aio_pika
import httpx
from aio_pika.abc import AbstractIncomingMessage

from app.config import settings
from app.graph import run_agent_graph
from app.summarizer import summarize_chat_slice
from app.mcp_client import load_mcp_tools, mcp_tools_to_metadata
from app.pinecone_service import PineconeMemoryService
from app.tools import get_tools_metadata
from shared.logging_config import setup_logging

logger = setup_logging("agent_worker")

AGENT_QUEUE = "agent.requests"
SUMMARIZE_QUEUE = "chat.summarize"


async def handle_action(
    action: str,
    payload: dict[str, Any],
    pinecone_svc: PineconeMemoryService,
) -> dict[str, Any]:
    if action == "chat":
        logger.info("Processing chat request for user_id=%s username=%s", payload.get("user_id"), payload.get("username"))
        return await run_agent_graph(
            user_id=int(payload["user_id"]),
            username=str(payload["username"]),
            user_message=str(payload["message"]),
            history=payload.get("history", []),
            pinecone_svc=pinecone_svc,
            chat_summary=str(payload.get("summary", "") or ""),
            attachments=payload.get("attachments", []),
            chat_id=str(payload.get("chat_id", "") or ""),
        )

    if action == "list_tools":
        mcp_tools = await load_mcp_tools()
        return {"tools": get_tools_metadata() + mcp_tools_to_metadata(mcp_tools)}

    if action == "list_memory":
        user_id = int(payload["user_id"])
        username = str(payload["username"])
        memories = await pinecone_svc.list_memories(user_id=user_id, username=username)
        return {"namespace": username, "memories": memories}

    if action == "delete_memory":
        username = str(payload["username"])
        vector_id = str(payload["vector_id"])
        await pinecone_svc.delete_memory(username=username, vector_id=vector_id)
        return {"deleted": True, "id": vector_id}

    logger.warning("Received unknown RPC action '%s'", action)
    return {"error": f"Unknown action '{action}'"}


async def process_summarize_message(message: AbstractIncomingMessage) -> None:
    async with message.process():
        try:
            body = json.loads(message.body.decode("utf-8"))
            user_id = int(body["user_id"])
            chat_id = str(body["chat_id"])
            keep_last = int(body.get("keep_last", 6))

            async with httpx.AsyncClient(base_url=settings.CHAT_SERVICE_URL, timeout=20.0) as client:
                headers = {"X-User-Id": str(user_id)}
                chat_resp = await client.get(f"/chats/{chat_id}", headers=headers)
                if chat_resp.status_code != 200:
                    return
                chat_data = chat_resp.json()
                prev_summary = str(chat_data.get("summary") or "")
                summarized_count = int(chat_data.get("summarized_count") or 0)

                page_resp = await client.get(f"/chats/{chat_id}/messages?limit=1", headers=headers)
                if page_resp.status_code != 200:
                    return
                total = int(page_resp.json().get("total", 0))

                # Summarize everything up to (total - keep_last)
                target_end = total - keep_last - 1
                if target_end < summarized_count:
                    return

                slice_resp = await client.get(
                    f"/chats/{chat_id}/messages/slice?start={summarized_count}&end={target_end}",
                    headers=headers,
                )
                if slice_resp.status_code != 200:
                    return
                msgs_to_summarize = slice_resp.json()
                if len(msgs_to_summarize) < 4:
                    return

                new_summary = await summarize_chat_slice(prev_summary, msgs_to_summarize)
                if not new_summary.strip():
                    logger.warning("Skipping empty summary update for chat=%s", chat_id)
                    return
                new_count = target_end + 1
                await client.patch(
                    f"/chats/{chat_id}/summary",
                    headers=headers,
                    json={"summary": new_summary, "summarized_count": new_count},
                )
                logger.info(
                    "Background summary updated for chat=%s (summarized_count=%d/%d)",
                    chat_id,
                    new_count,
                    total,
                )
        except Exception:
            logger.exception("Background summarization failed")


async def consume_summarize_queue(connection: aio_pika.abc.AbstractRobustConnection) -> None:
    channel = await connection.channel()
    await channel.set_qos(prefetch_count=1)
    queue = await channel.declare_queue(SUMMARIZE_QUEUE, durable=True)
    logger.info("Listening for background summarization on '%s'", SUMMARIZE_QUEUE)
    async with queue.iterator() as queue_iter:
        async for message in queue_iter:
            await process_summarize_message(message)


async def main() -> None:
    pinecone_svc = PineconeMemoryService()
    logger.info("Connecting to RabbitMQ at %s ...", settings.RABBITMQ_URL)
    connection = await aio_pika.connect_robust(settings.RABBITMQ_URL)

    async with connection:
        summarize_task = asyncio.create_task(consume_summarize_queue(connection))
        try:
            channel = await connection.channel()
            await channel.set_qos(prefetch_count=5)
            queue = await channel.declare_queue(AGENT_QUEUE, durable=True)
            logger.info("Agent worker listening on queue '%s'", AGENT_QUEUE)

            async with queue.iterator() as queue_iter:
                async for message in queue_iter:
                    await process_message(message, channel, pinecone_svc)
        finally:
            summarize_task.cancel()


async def process_message(
    message: AbstractIncomingMessage,
    channel: aio_pika.abc.AbstractChannel,
    pinecone_svc: PineconeMemoryService,
) -> None:
    async with message.process():
        try:
            body = json.loads(message.body.decode("utf-8"))
            action = body.get("action", "")
            payload = body.get("payload", {})
            logger.info("Processing action=%s user_id=%s", action, payload.get("user_id"))
            response_data = await handle_action(action, payload, pinecone_svc)
        except Exception as exc:
            logger.exception("Error processing message")
            response_data = {"error": str(exc)}

        if message.reply_to:
            await channel.default_exchange.publish(
                aio_pika.Message(
                    body=json.dumps(response_data, ensure_ascii=False).encode("utf-8"),
                    content_type="application/json",
                    correlation_id=message.correlation_id,
                ),
                routing_key=message.reply_to,
            )


if __name__ == "__main__":
    asyncio.run(main())
