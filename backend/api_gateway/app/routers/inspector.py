from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import IndexedDocument, User, get_db
from app.rabbitmq import rpc_client

router = APIRouter(prefix="/api", tags=["inspector"])


@router.get("/tools")
async def list_tools(current_user: User = Depends(get_current_user)) -> dict:
    resp = await rpc_client.call(action="list_tools", payload={"user_id": current_user.id})
    if "error" in resp:
        raise HTTPException(status_code=502, detail=resp["error"])
    return resp


@router.get("/memory")
async def list_memory(current_user: User = Depends(get_current_user)) -> dict:
    resp = await rpc_client.call(
        action="list_memory",
        payload={"user_id": current_user.id, "username": current_user.username},
    )
    if "error" in resp:
        raise HTTPException(status_code=502, detail=resp["error"])
    return resp


@router.delete("/memory/{vector_id}")
async def delete_memory(vector_id: str, current_user: User = Depends(get_current_user)) -> dict:
    resp = await rpc_client.call(
        action="delete_memory",
        payload={
            "user_id": current_user.id,
            "username": current_user.username,
            "vector_id": vector_id,
        },
    )
    if "error" in resp:
        raise HTTPException(status_code=502, detail=resp["error"])
    return resp


@router.get("/docs")
async def list_indexed_docs(
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    res = await db.execute(select(IndexedDocument).order_by(IndexedDocument.updated_at.desc()))
    return [
        {
            "id": d.id,
            "file_path": d.file_path,
            "file_name": d.file_name,
            "chunk_count": d.chunk_count,
            "status": d.status,
            "updated_at": d.updated_at.isoformat(),
        }
        for d in res.scalars().all()
    ]


@router.post("/docs/sync")
async def trigger_docs_sync(_: User = Depends(get_current_user)) -> dict:
    resp = await rpc_client.call(
        action="sync",
        payload={},
        routing_key="docs.sync",
    )
    if "error" in resp:
        raise HTTPException(status_code=502, detail=resp["error"])
    return resp
