import json

from mcp.server.fastmcp import FastMCP

from app.clients import DocsKnowledgeClient
from app.config import PORT
from shared.logging_config import setup_logging

logger = setup_logging("docs_mcp")

mcp = FastMCP("docs-mcp", host="0.0.0.0", port=PORT)
docs_client = DocsKnowledgeClient()


def _validate_docx_path(file_path: str) -> None:
    if ".." in file_path or file_path.startswith("/") or not file_path.lower().endswith(".docx"):
        raise ValueError("file_path must be a relative path ending with .docx")


@mcp.tool()
async def search_company_docs(query: str, top_k: int = 4) -> str:
    """Search company DOCX documentation in Pinecone for policies, guides, and internal knowledge."""
    matches = await docs_client.search(query=query, top_k=top_k)
    return json.dumps({"matches": matches}, ensure_ascii=False)


@mcp.tool()
async def list_company_docs() -> str:
    """List all available .docx company documents in the documents folder."""
    res = await docs_client.sync_rpc("list_docs", {})
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
async def read_company_doc(file_path: str) -> str:
    """Read the full text of a specific .docx company document before deciding how to edit it."""
    _validate_docx_path(file_path)
    res = await docs_client.sync_rpc("read_doc", {"file_path": file_path})
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
async def update_company_doc(file_path: str, content: str) -> str:
    """Update a .docx company document on disk and automatically re-index it in Pinecone."""
    _validate_docx_path(file_path)
    if len(content.strip()) < 10:
        raise ValueError("content must be at least 10 characters")
    res = await docs_client.sync_rpc("update_doc", {"file_path": file_path, "content": content})
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
async def create_company_doc(file_path: str, content: str) -> str:
    """Create a new .docx company document on disk and automatically index it in Pinecone."""
    _validate_docx_path(file_path)
    if len(content.strip()) < 10:
        raise ValueError("content must be at least 10 characters")
    res = await docs_client.sync_rpc("create_doc", {"file_path": file_path, "content": content})
    return json.dumps(res, ensure_ascii=False)


@mcp.tool()
async def delete_company_doc(file_path: str) -> str:
    """Delete a .docx company document from disk and remove its vectors from Pinecone."""
    _validate_docx_path(file_path)
    res = await docs_client.sync_rpc("delete_doc", {"file_path": file_path})
    return json.dumps(res, ensure_ascii=False)


if __name__ == "__main__":
    mcp.run(transport="streamable-http")
