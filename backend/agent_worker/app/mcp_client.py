import logging
from typing import Any

from langchain_core.tools import BaseTool
from langchain_mcp_adapters.client import MultiServerMCPClient

from app.config import settings

logger = logging.getLogger("agent_worker")


async def _load_from_server(name: str, url: str) -> list[BaseTool]:
    if not url:
        return []
    try:
        client = MultiServerMCPClient(
            {
                name: {
                    "transport": "streamable_http",
                    "url": url,
                }
            }
        )
        tools = await client.get_tools()
        for t in tools:
            if not t.description.startswith("[MCP:"):
                t.description = f"[MCP: {name}] {t.description}"
        return list(tools)
    except Exception as exc:
        logger.warning("Could not load tools from MCP '%s' (%s): %s", name, url, exc)
        return []


async def load_mcp_tools() -> list[BaseTool]:
    """Load tools dynamically from Task MCP, Docs MCP, Profile MCP, and DM MCP servers."""
    task_tools = await _load_from_server("task-mcp", settings.TASK_MCP_URL)
    docs_tools = await _load_from_server("docs-mcp", settings.DOCS_MCP_URL)
    profile_tools = await _load_from_server("profile-mcp", settings.PROFILE_MCP_URL)
    dm_tools = await _load_from_server("dm-mcp", settings.DM_MCP_URL)
    return [*task_tools, *docs_tools, *profile_tools, *dm_tools]


def mcp_tools_to_metadata(mcp_tools: list[BaseTool]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for t in mcp_tools:
        schema = t.args_schema
        if isinstance(schema, dict):
            params = schema
        elif schema is not None and hasattr(schema, "model_json_schema"):
            params = schema.model_json_schema()
        else:
            params = {"type": "object", "properties": {}}
        items.append(
            {
                "name": t.name,
                "description": t.description,
                "parameters": params,
            }
        )
    return items
