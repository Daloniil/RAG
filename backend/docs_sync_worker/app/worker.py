import asyncio
import json
import logging

import aio_pika
from aio_pika.abc import AbstractIncomingMessage

from app.config import settings
from app.database import init_docs_db
from app.syncer import DocsSyncService
from shared.logging_config import setup_logging

logger = setup_logging("docs_sync_worker")

DOCS_SYNC_QUEUE = "docs.sync"


async def cron_loop(sync_svc: DocsSyncService) -> None:
    while True:
        try:
            stats = await sync_svc.sync_once()
            if stats["added"] or stats["updated"] or stats["deleted"] or stats["errors"]:
                logger.info("Cron sync result: %s", stats)
        except Exception:
            logger.exception("Cron sync iteration failed")
        await asyncio.sleep(settings.DOCS_SYNC_INTERVAL_SECONDS)


async def handle_rpc_message(
    message: AbstractIncomingMessage,
    channel: aio_pika.abc.AbstractChannel,
    sync_svc: DocsSyncService,
) -> None:
    async with message.process():
        try:
            body = json.loads(message.body.decode("utf-8"))
            action = body.get("action", "sync")
            payload = body.get("payload", {})

            if action == "list_docs":
                docs = await sync_svc.list_docs()
                resp = {"docs": docs}
            elif action == "read_doc":
                resp = await sync_svc.read_doc(str(payload["file_path"]))
            elif action == "update_doc":
                resp = await sync_svc.update_doc(
                    str(payload["file_path"]),
                    str(payload["content"]),
                )
            elif action == "create_doc":
                resp = await sync_svc.create_doc(
                    str(payload["file_path"]),
                    str(payload["content"]),
                )
            elif action == "delete_doc":
                resp = await sync_svc.delete_doc(str(payload["file_path"]))
            else:
                stats = await sync_svc.sync_once()
                resp = {"status": "ok", "stats": stats}
        except Exception as exc:
            logger.exception("Docs RPC action failed")
            resp = {"error": str(exc)}

        if message.reply_to:
            await channel.default_exchange.publish(
                aio_pika.Message(
                    body=json.dumps(resp, ensure_ascii=False).encode("utf-8"),
                    content_type="application/json",
                    correlation_id=message.correlation_id,
                ),
                routing_key=message.reply_to,
            )


async def main() -> None:
    await init_docs_db()
    sync_svc = DocsSyncService()

    # Run cron loop in background
    cron_task = asyncio.create_task(cron_loop(sync_svc))

    logger.info("Connecting to RabbitMQ at %s ...", settings.RABBITMQ_URL)
    connection = await aio_pika.connect_robust(settings.RABBITMQ_URL)
    try:
        async with connection:
            channel = await connection.channel()
            queue = await channel.declare_queue(DOCS_SYNC_QUEUE, durable=True)
            logger.info(
                "Docs sync worker listening on '%s' (cron every %ss)",
                DOCS_SYNC_QUEUE,
                settings.DOCS_SYNC_INTERVAL_SECONDS,
            )
            async with queue.iterator() as queue_iter:
                async for message in queue_iter:
                    await handle_rpc_message(message, channel, sync_svc)
    finally:
        cron_task.cancel()


if __name__ == "__main__":
    asyncio.run(main())
