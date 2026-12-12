import asyncio
import time
import uuid
from typing import Any

from langchain_openai import OpenAIEmbeddings
from pinecone import Pinecone, ServerlessSpec

from app.config import settings


class PineconeMemoryService:
    """Manages per-user vector memory in Pinecone using local LM Studio embeddings (bge-m3)."""

    def __init__(self) -> None:
        self.pc = Pinecone(api_key=settings.PINECONE_API_KEY)
        self.embeddings = OpenAIEmbeddings(
            base_url=settings.LM_STUDIO_BASE_URL,
            api_key="lm-studio",
            model=settings.LM_STUDIO_EMBED_MODEL,
            check_embedding_ctx_length=False,
        )
        self._index = None

    def _namespace(self, username: str) -> str:
        return username

    def ensure_index(self) -> Any:
        if self._index is not None:
            return self._index

        existing = [idx.name for idx in self.pc.list_indexes()]
        if settings.PINECONE_INDEX_NAME not in existing:
            self.pc.create_index(
                name=settings.PINECONE_INDEX_NAME,
                dimension=settings.PINECONE_DIMENSION,
                metric="cosine",
                spec=ServerlessSpec(
                    cloud=settings.PINECONE_CLOUD,
                    region=settings.PINECONE_REGION,
                ),
            )
            for _ in range(30):
                desc = self.pc.describe_index(settings.PINECONE_INDEX_NAME)
                if desc.status and desc.status.get("ready"):
                    break
                time.sleep(1)

        self._index = self.pc.Index(settings.PINECONE_INDEX_NAME)
        return self._index

    async def embed_text(self, text: str) -> list[float]:
        return await asyncio.to_thread(self.embeddings.embed_query, text)

    async def upsert_memory(
        self, user_id: int, username: str, fact: str, category: str
    ) -> dict[str, Any]:
        index = await asyncio.to_thread(self.ensure_index)
        vector = await self.embed_text(fact)
        vector_id = f"mem-{uuid.uuid4().hex[:12]}"
        metadata = {
            "user_id": user_id,
            "username": username,
            "text": fact,
            "category": category,
            "created_at": int(time.time()),
        }
        ns = self._namespace(username)
        await asyncio.to_thread(
            index.upsert,
            vectors=[{"id": vector_id, "values": vector, "metadata": metadata}],
            namespace=ns,
        )
        return {"id": vector_id, "text": fact, "category": category, "namespace": ns}

    def _extract_ids_from_list(self, index: Any, namespace: str, limit: int) -> list[str]:
        ids: list[str] = []
        for page in index.list(namespace=namespace):
            if hasattr(page, "vectors") and page.vectors:
                ids.extend(item.id for item in page.vectors)
            elif isinstance(page, list):
                ids.extend(str(item) for item in page)
            if len(ids) >= limit:
                return ids[:limit]
        return ids

    def _migrate_legacy_namespace_sync(self, index: Any, user_id: int, username: str) -> None:
        """One-time migration from legacy 'user-{user_id}' namespace to '{username}'."""
        legacy_ns = f"user-{user_id}"
        target_ns = self._namespace(username)
        if legacy_ns == target_ns:
            return
        legacy_ids = self._extract_ids_from_list(index, legacy_ns, limit=100)
        if not legacy_ids:
            return
        fetched = index.fetch(ids=legacy_ids, namespace=legacy_ns)
        vectors_map = getattr(fetched, "vectors", None) or {}
        to_upsert = []
        for vid, vdata in vectors_map.items():
            meta = dict(getattr(vdata, "metadata", None) or {})
            meta["username"] = username
            values = getattr(vdata, "values", None)
            if values:
                to_upsert.append({"id": vid, "values": values, "metadata": meta})
        if to_upsert:
            index.upsert(vectors=to_upsert, namespace=target_ns)
            index.delete(ids=legacy_ids, namespace=legacy_ns)

    async def query_memory(
        self,
        user_id: int,
        username: str,
        query: str,
        top_k: int = 3,
        min_score: float = 0.0,
    ) -> list[dict[str, Any]]:
        index = await asyncio.to_thread(self.ensure_index)
        await asyncio.to_thread(self._migrate_legacy_namespace_sync, index, user_id, username)
        vector = await self.embed_text(query)
        res = await asyncio.to_thread(
            index.query,
            vector=vector,
            top_k=top_k,
            include_metadata=True,
            namespace=self._namespace(username),
        )
        matches = []
        for match in res.get("matches", []):
            score = round(float(match.get("score", 0.0)), 4)
            if score < min_score:
                continue
            meta = match.get("metadata") or {}
            matches.append(
                {
                    "id": match.get("id"),
                    "score": score,
                    "text": meta.get("text", ""),
                    "category": meta.get("category", "general"),
                }
            )
        return matches

    async def query_company_docs(
        self, query: str, top_k: int = 4, min_score: float = 0.35
    ) -> list[dict[str, Any]]:
        index = await asyncio.to_thread(self.ensure_index)
        vector = await self.embed_text(query)
        res = await asyncio.to_thread(
            index.query,
            vector=vector,
            top_k=top_k,
            include_metadata=True,
            namespace=settings.DOCS_NAMESPACE,
        )
        matches = []
        for match in res.get("matches", []):
            score = round(float(match.get("score", 0.0)), 4)
            if score < min_score:
                continue
            meta = match.get("metadata") or {}
            matches.append(
                {
                    "id": match.get("id"),
                    "score": score,
                    "file_name": meta.get("file_name", ""),
                    "page": meta.get("page", 1),
                    "text": meta.get("text", ""),
                }
            )
        return matches

    async def list_memories(
        self, user_id: int, username: str, limit: int = 50
    ) -> list[dict[str, Any]]:
        index = await asyncio.to_thread(self.ensure_index)
        namespace = self._namespace(username)

        def _fetch_all() -> list[dict[str, Any]]:
            self._migrate_legacy_namespace_sync(index, user_id, username)
            ids = self._extract_ids_from_list(index, namespace, limit=limit)
            if not ids:
                return []
            fetched = index.fetch(ids=ids, namespace=namespace)
            vectors = getattr(fetched, "vectors", None) or (
                fetched.get("vectors", {}) if isinstance(fetched, dict) else {}
            )
            items = []
            for vid, vdata in vectors.items():
                meta = (
                    getattr(vdata, "metadata", None)
                    if not isinstance(vdata, dict)
                    else vdata.get("metadata")
                ) or {}
                items.append(
                    {
                        "id": vid,
                        "text": meta.get("text", ""),
                        "category": meta.get("category", "general"),
                        "created_at": meta.get("created_at"),
                    }
                )
            items.sort(key=lambda x: x.get("created_at") or 0, reverse=True)
            return items

        return await asyncio.to_thread(_fetch_all)

    async def delete_memory(self, username: str, vector_id: str) -> bool:
        index = await asyncio.to_thread(self.ensure_index)
        await asyncio.to_thread(
            index.delete,
            ids=[vector_id],
            namespace=self._namespace(username),
        )
        return True
