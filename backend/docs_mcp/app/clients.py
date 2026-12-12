import asyncio
from typing import Any

from langchain_openai import OpenAIEmbeddings
from pinecone import Pinecone

from app.config import (
    DOCS_NAMESPACE,
    LM_STUDIO_BASE_URL,
    LM_STUDIO_EMBED_MODEL,
    PINECONE_API_KEY,
    PINECONE_INDEX_NAME,
    RABBITMQ_URL,
)
from shared.rabbitmq import call_rabbitmq_rpc


class DocsKnowledgeClient:
    """Encapsulates Pinecone vector search and RabbitMQ RPC calls to docs_sync_worker."""

    def __init__(self) -> None:
        self._pc: Pinecone | None = None
        self._index: Any = None
        self._embeddings: OpenAIEmbeddings | None = None

    def _get_index(self) -> Any:
        if self._index is None:
            self._pc = Pinecone(api_key=PINECONE_API_KEY)
            self._index = self._pc.Index(PINECONE_INDEX_NAME)
        return self._index

    def _get_embeddings(self) -> OpenAIEmbeddings:
        if self._embeddings is None:
            self._embeddings = OpenAIEmbeddings(
                base_url=LM_STUDIO_BASE_URL,
                api_key="lm-studio",
                model=LM_STUDIO_EMBED_MODEL,
                check_embedding_ctx_length=False,
            )
        return self._embeddings

    async def search(self, query: str, top_k: int = 4) -> list[dict[str, Any]]:
        k = max(1, min(top_k, 10))
        embeddings = self._get_embeddings()
        index = await asyncio.to_thread(self._get_index)
        vector = await asyncio.to_thread(embeddings.embed_query, query)
        res = await asyncio.to_thread(
            index.query,
            vector=vector,
            top_k=k,
            include_metadata=True,
            namespace=DOCS_NAMESPACE,
        )
        matches: list[dict[str, Any]] = []
        for match in res.get("matches", []):
            score = round(float(match.get("score", 0.0)), 4)
            if score < 0.35:
                continue
            meta = match.get("metadata") or {}
            matches.append(
                {
                    "id": match.get("id"),
                    "score": score,
                    "file_name": meta.get("file_name", ""),
                    "text": meta.get("text", ""),
                }
            )
        return matches

    async def sync_rpc(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        return await call_rabbitmq_rpc(
            rabbitmq_url=RABBITMQ_URL,
            routing_key="docs.sync",
            action=action,
            payload=payload,
            timeout=60.0,
        )
