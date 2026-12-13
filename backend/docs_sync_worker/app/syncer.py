import asyncio
import hashlib
import logging
import time
from pathlib import Path
from typing import Any

from langchain_openai import OpenAIEmbeddings
from pinecone import Pinecone, ServerlessSpec
from sqlalchemy import select

from app.config import settings
from app.database import AsyncSessionLocal, IndexedDocument
from app.parser import parse_document, read_docx_text, write_docx_text

logger = logging.getLogger("docs_sync_worker")
SUPPORTED_EXTS = {".docx"}


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(65536), b""):
            h.update(block)
    return h.hexdigest()


def _doc_key(rel_path: str) -> str:
    return hashlib.sha1(rel_path.encode("utf-8")).hexdigest()[:12]


class DocsSyncService:
    """Keeps local documents/ (.pdf, .docx) synchronized with Pinecone namespace 'company_docs'."""

    def __init__(self) -> None:
        self.pc = Pinecone(api_key=settings.PINECONE_API_KEY)
        self.embeddings = OpenAIEmbeddings(
            base_url=settings.LM_STUDIO_BASE_URL,
            api_key="lm-studio",
            model=settings.LM_STUDIO_EMBED_MODEL,
            check_embedding_ctx_length=False,
        )
        self._index = None
        self._lock = asyncio.Lock()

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

    async def _delete_doc_vectors(self, rel_path: str, chunk_count: int) -> None:
        if chunk_count <= 0:
            return
        index = await asyncio.to_thread(self.ensure_index)
        key = _doc_key(rel_path)
        ids = [f"doc-{key}-{i}" for i in range(chunk_count)]
        await asyncio.to_thread(index.delete, ids=ids, namespace=settings.DOCS_NAMESPACE)

    async def sync_once(self) -> dict[str, Any]:
        async with self._lock:
            docs_root = Path(settings.DOCS_DIR)
            docs_root.mkdir(parents=True, exist_ok=True)

            disk_files: dict[str, Path] = {}
            for path in docs_root.rglob("*"):
                if path.is_file() and path.suffix.lower() in SUPPORTED_EXTS and not path.name.startswith("~$"):
                    rel = str(path.relative_to(docs_root))
                    disk_files[rel] = path

            stats = {"added": 0, "updated": 0, "deleted": 0, "unchanged": 0, "errors": []}

            async with AsyncSessionLocal() as session:
                res = await session.execute(select(IndexedDocument))
                db_docs = {doc.file_path: doc for doc in res.scalars().all()}

                # 1. Handle deleted files
                for rel_path, db_doc in list(db_docs.items()):
                    if rel_path not in disk_files:
                        try:
                            await self._delete_doc_vectors(rel_path, db_doc.chunk_count)
                            await session.delete(db_doc)
                            stats["deleted"] += 1
                            logger.info("Deleted removed doc from Pinecone: %s", rel_path)
                        except Exception as exc:
                            stats["errors"].append(f"delete {rel_path}: {exc}")

                # 2. Handle new & modified files
                for rel_path, abs_path in disk_files.items():
                    try:
                        file_hash = await asyncio.to_thread(_sha256_file, abs_path)
                        existing = db_docs.get(rel_path)
                        if existing and existing.file_hash == file_hash and existing.status == "indexed":
                            stats["unchanged"] += 1
                            continue

                        chunks = await asyncio.to_thread(parse_document, abs_path)
                        if existing:
                            await self._delete_doc_vectors(rel_path, existing.chunk_count)

                        if chunks:
                            texts = [c.text for c in chunks]
                            vectors = await asyncio.to_thread(self.embeddings.embed_documents, texts)
                            index = await asyncio.to_thread(self.ensure_index)
                            key = _doc_key(rel_path)

                            upsert_payload = [
                                {
                                    "id": f"doc-{key}-{c.chunk_index}",
                                    "values": vec,
                                    "metadata": {
                                        "file_name": abs_path.name,
                                        "file_path": rel_path,
                                        "page": c.page,
                                        "chunk_index": c.chunk_index,
                                        "text": c.text,
                                    },
                                }
                                for c, vec in zip(chunks, vectors)
                            ]
                            await asyncio.to_thread(
                                index.upsert,
                                vectors=upsert_payload,
                                namespace=settings.DOCS_NAMESPACE,
                            )

                        if existing:
                            existing.file_name = abs_path.name
                            existing.file_hash = file_hash
                            existing.chunk_count = len(chunks)
                            existing.status = "indexed"
                            stats["updated"] += 1
                            logger.info("Re-indexed updated doc: %s (%d chunks)", rel_path, len(chunks))
                        else:
                            session.add(
                                IndexedDocument(
                                    file_path=rel_path,
                                    file_name=abs_path.name,
                                    file_hash=file_hash,
                                    chunk_count=len(chunks),
                                    status="indexed",
                                )
                            )
                            stats["added"] += 1
                            logger.info("Indexed new doc: %s (%d chunks)", rel_path, len(chunks))
                    except Exception as exc:
                        logger.exception("Failed syncing %s", rel_path)
                        stats["errors"].append(f"{rel_path}: {exc}")

                await session.commit()

            return stats

    def _resolve_safe_docx_path(self, rel_path: str) -> Path:
        docs_root = Path(settings.DOCS_DIR).resolve()
        target = (docs_root / rel_path).resolve()
        if docs_root not in target.parents or target.suffix.lower() != ".docx":
            raise ValueError("Invalid .docx file path")
        return target

    async def list_docs(self) -> list[dict[str, Any]]:
        docs_root = Path(settings.DOCS_DIR)
        docs_root.mkdir(parents=True, exist_ok=True)
        items = []
        for path in sorted(docs_root.rglob("*.docx")):
            if path.is_file() and not path.name.startswith("~$"):
                items.append(
                    {
                        "file_path": str(path.relative_to(docs_root)),
                        "file_name": path.name,
                    }
                )
        return items

    async def read_doc(self, rel_path: str) -> dict[str, Any]:
        target = self._resolve_safe_docx_path(rel_path)
        if not target.is_file():
            raise FileNotFoundError(f"Document not found: {rel_path}")
        content = await asyncio.to_thread(read_docx_text, target)
        return {"file_path": rel_path, "file_name": target.name, "content": content}

    async def update_doc(self, rel_path: str, content: str) -> dict[str, Any]:
        target = self._resolve_safe_docx_path(rel_path)
        if not target.is_file():
            raise FileNotFoundError(f"Document not found: {rel_path}")
        await asyncio.to_thread(write_docx_text, target, content)
        stats = await self.sync_once()
        return {"status": "updated", "file_path": rel_path, "sync_stats": stats}

    async def create_doc(self, rel_path: str, content: str) -> dict[str, Any]:
        target = self._resolve_safe_docx_path(rel_path)
        if target.exists():
            raise FileExistsError(f"Document already exists: {rel_path}")
        target.parent.mkdir(parents=True, exist_ok=True)
        await asyncio.to_thread(write_docx_text, target, content)
        stats = await self.sync_once()
        return {"status": "created", "file_path": rel_path, "sync_stats": stats}

    async def delete_doc(self, rel_path: str) -> dict[str, Any]:
        target = self._resolve_safe_docx_path(rel_path)
        if not target.is_file():
            raise FileNotFoundError(f"Document not found: {rel_path}")
        await asyncio.to_thread(target.unlink)
        stats = await self.sync_once()
        return {"status": "deleted", "file_path": rel_path, "sync_stats": stats}
