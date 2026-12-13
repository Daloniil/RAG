import json
import os
import time
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.load_runner import LoadConfig, load_manager

LOKI_URL = os.getenv("LOKI_URL", "http://loki:3100").rstrip("/")
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

app = FastAPI(title="AI Trace Admin", version="0.1.0")


async def _query_loki(
    logql: str,
    hours: int = 24,
    limit: int = 300,
) -> list[dict[str, Any]]:
    now_ns = time.time_ns()
    start_ns = now_ns - max(1, hours) * 3600 * 1_000_000_000
    params = {
        "query": logql,
        "start": str(start_ns),
        "end": str(now_ns),
        "limit": str(limit),
        "direction": "backward",
    }
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(f"{LOKI_URL}/loki/api/v1/query_range", params=params)
        resp.raise_for_status()
        data = resp.json()

    rows: list[dict[str, Any]] = []
    for stream in data.get("data", {}).get("result", []):
        labels = stream.get("stream", {})
        for ts_ns, line in stream.get("values", []):
            rows.append(
                {
                    "ts_ns": int(ts_ns),
                    "ts_iso": time.strftime(
                        "%Y-%m-%dT%H:%M:%SZ", time.gmtime(int(ts_ns) // 1_000_000_000)
                    ),
                    "labels": labels,
                    "line": line,
                }
            )
    rows.sort(key=lambda r: r["ts_ns"], reverse=True)
    return rows


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/health")
async def health() -> dict[str, Any]:
    loki_ok = False
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            r = await client.get(f"{LOKI_URL}/ready")
            if r.status_code == 200:
                loki_ok = True
            else:
                r2 = await client.get(f"{LOKI_URL}/loki/api/v1/labels")
                loki_ok = r2.status_code == 200
    except Exception:
        loki_ok = False
    return {"status": "ok", "service": "admin_trace_app", "loki": "ready" if loki_ok else "unreachable"}


@app.get("/api/traces")
async def list_traces(
    hours: int = Query(default=24, ge=1, le=720),
    username: str = Query(default=""),
    chat_id: str = Query(default=""),
    status: str = Query(default="all"),
    q: str = Query(default=""),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict[str, Any]:
    rows = await _query_loki('{service="agent_worker"} |= "CHAT_TRACE"', hours=hours, limit=limit)
    traces: list[dict[str, Any]] = []

    u_filter = username.strip().lower()
    c_filter = chat_id.strip().lower()
    q_filter = q.strip().lower()

    for r in rows:
        line = r["line"]
        marker = "CHAT_TRACE "
        idx = line.find(marker)
        if idx < 0:
            continue
        raw_json = line[idx + len(marker) :].strip()
        try:
            parsed = json.loads(raw_json)
        except Exception:
            continue

        item_user = str(parsed.get("username") or "")
        item_chat = str(parsed.get("chat_id") or "")
        item_status = str(parsed.get("status") or ("error" if any(s.get("status") != "ok" for s in parsed.get("trace", [])) else "ok"))

        if u_filter and u_filter not in item_user.lower():
            continue
        if c_filter and c_filter not in item_chat.lower():
            continue
        if status != "all" and item_status != status:
            continue
        if q_filter and q_filter not in raw_json.lower():
            continue

        traces.append(
            {
                "id": f"{r['ts_ns']}-{item_chat}",
                "ts_iso": r["ts_iso"],
                "ts_ns": r["ts_ns"],
                "chat_id": item_chat,
                "user_id": parsed.get("user_id"),
                "username": item_user,
                "user_message": parsed.get("user_message", ""),
                "reply_preview": parsed.get("reply_preview", ""),
                "status": item_status,
                "tools_called": parsed.get("tools_called", []),
                "steps": parsed.get("steps", len(parsed.get("trace", []))),
                "total_duration_ms": parsed.get("total_duration_ms", 0),
                "trace": parsed.get("trace", []),
            }
        )

    avg_ms = (
        round(sum(float(t.get("total_duration_ms") or 0) for t in traces) / len(traces), 1)
        if traces
        else 0.0
    )
    error_count = sum(1 for t in traces if t.get("status") != "ok")

    return {
        "total": len(traces),
        "error_count": error_count,
        "avg_duration_ms": avg_ms,
        "items": traces,
    }


@app.get("/api/events")
async def list_events(
    hours: int = Query(default=6, ge=1, le=720),
    service: str = Query(default="all"),
    q: str = Query(default=""),
    limit: int = Query(default=300, ge=1, le=1000),
) -> dict[str, Any]:
    allowed = [
        "agent_worker",
        "api_gateway",
        "chat_service",
        "docs_sync_worker",
        "task_mcp",
        "docs_mcp",
        "profile_mcp",
        "dm_mcp",
        "image_gen_service",
    ]
    if service != "all" and service in allowed:
        selector = f'{{service="{service}"}}'
    else:
        selector = '{service=~"' + "|".join(allowed) + '"}'

    if q.strip():
        safe_q = q.strip().replace('"', '\\"')
        selector = f'{selector} |= "{safe_q}"'

    rows = await _query_loki(selector, hours=hours, limit=limit)
    items = [
        {
            "ts_iso": r["ts_iso"],
            "ts_ns": r["ts_ns"],
            "service": r["labels"].get("service", "unknown"),
            "container": r["labels"].get("container", ""),
            "line": r["line"],
        }
        for r in rows
    ]
    return {"total": len(items), "items": items}


class LoadStartRequest(BaseModel):
    profile: str = Field(default="mixed")
    concurrency: int = Field(default=50, ge=1, le=300)
    target_rps: int = Field(default=0, ge=0, le=5000)
    duration_sec: int = Field(default=20, ge=5, le=1800)
    max_requests: int = Field(default=0, ge=0, le=100000)
    users_count: int = Field(default=10, ge=2, le=30)
    include_writes: bool = Field(default=True)
    llm_timeout_sec: int = Field(default=300, ge=10, le=900)
    llm_fresh_chat: bool = Field(default=True)
    llm_think_time_ms: int = Field(default=0, ge=0, le=60000)


@app.post("/api/load/start")
async def start_load_test(body: LoadStartRequest) -> dict[str, Any]:
    return await load_manager.start(
        LoadConfig(
            profile=body.profile,
            concurrency=body.concurrency,
            target_rps=body.target_rps,
            duration_sec=body.duration_sec,
            max_requests=body.max_requests,
            users_count=body.users_count,
            include_writes=body.include_writes,
            llm_timeout_sec=body.llm_timeout_sec,
            llm_fresh_chat=body.llm_fresh_chat,
            llm_think_time_ms=body.llm_think_time_ms,
        )
    )


@app.post("/api/load/stop")
async def stop_load_test() -> dict[str, Any]:
    return await load_manager.stop()


@app.get("/api/load/status")
async def get_load_status() -> dict[str, Any]:
    return load_manager.snapshot()


@app.post("/api/load/cleanup")
async def cleanup_load_data() -> dict[str, Any]:
    return await load_manager.cleanup()
