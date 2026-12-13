import asyncio
import os
import random
import time
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

import aiohttp
import asyncpg
import httpx
import redis.asyncio as aioredis
from redis.asyncio.cluster import ClusterNode, RedisCluster

GATEWAY_URL = os.getenv("GATEWAY_URL", "http://api_gateway:8010").rstrip("/")
GATEWAY_HOST_HEADER = os.getenv("GATEWAY_HOST_HEADER", "").strip()
REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
REDIS_CLUSTER_NODES = os.getenv("REDIS_CLUSTER_NODES", "")
DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://postgres:postgres@postgres:5432/ai_agent_db")
AUTH_DATABASE_URL = os.getenv("AUTH_DATABASE_URL", DATABASE_URL)
PROFILE_DATABASE_URL = os.getenv("PROFILE_DATABASE_URL", DATABASE_URL)
TASK_DATABASE_URL = os.getenv("TASK_DATABASE_URL", DATABASE_URL)
DM_DATABASE_URL = os.getenv("DM_DATABASE_URL", DATABASE_URL)


def _open_redis() -> aioredis.Redis | RedisCluster:
    nodes_raw = [n.strip() for n in REDIS_CLUSTER_NODES.split(",") if n.strip()]
    if nodes_raw:
        startup_nodes = []
        for item in nodes_raw:
            host, _, port_str = item.partition(":")
            startup_nodes.append(ClusterNode(host=host, port=int(port_str or 6379)))
        return RedisCluster(startup_nodes=startup_nodes, decode_responses=True)
    return aioredis.from_url(REDIS_URL, decode_responses=True)


def _percentile(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = int(round((len(sorted_vals) - 1) * p))
    return round(sorted_vals[max(0, min(idx, len(sorted_vals) - 1))], 2)


LLM_PROFILES = {"llm_chat", "llm_tools", "llm_mixed"}
RABBITMQ_API_URL = os.getenv("RABBITMQ_API_URL", "http://lb:15672/api/queues")
RABBITMQ_USER = os.getenv("RABBITMQ_USER", "guest")
RABBITMQ_PASS = os.getenv("RABBITMQ_PASS", "guest")

# Short plain-dialog prompts (no tools expected)
LLM_CHAT_PROMPTS = [
    "Привет! Ответь одним предложением: что такое балансировщик нагрузки?",
    "Объясни коротко, чем отличается процесс от потока.",
    "Назови 3 преимущества микросервисной архитектуры, кратко.",
    "Что такое кэширование? Ответь в 2 предложениях.",
    "Дай короткий совет, как не выгорать на работе.",
]

# Prompts that should trigger MCP tools (tasks / profile / docs / DM)
LLM_TOOL_PROMPTS = [
    "Покажи список задач на доске.",
    "Какие задачи сейчас в статусе in_progress?",
    "Покажи мой профиль.",
    "Найди в корпоративных документах информацию про отпуск.",
    "Покажи детали задачи #1 и комментарии к ней.",
]


@dataclass
class LoadConfig:
    profile: str = "mixed"  # mixed | dm | tasks | chats | auth | llm_chat | llm_tools | llm_mixed
    concurrency: int = 50
    target_rps: int = 0  # 0 = unlimited max throughput
    duration_sec: int = 20
    max_requests: int = 0  # 0 = time-bound
    users_count: int = 10
    include_writes: bool = True
    llm_timeout_sec: int = 300
    llm_fresh_chat: bool = True  # new chat per LLM request (no growing history)
    llm_think_time_ms: int = 0  # pause between LLM requests per VU


@dataclass
class EndpointStats:
    count: int = 0
    errors: int = 0
    latencies: list[float] = field(default_factory=list)


class LoadTestManager:
    def __init__(self) -> None:
        self.running: bool = False
        self.phase: str = "idle"  # idle | seeding | running | stopping | finished | error
        self.error_message: str | None = None
        self.config: LoadConfig = LoadConfig()
        self._task: asyncio.Task | None = None
        self._stop_event: asyncio.Event = asyncio.Event()

        self.started_at: float = 0.0
        self.finished_at: float = 0.0
        self.total_requests: int = 0
        self.failed_requests: int = 0
        self.status_codes: Counter[str] = Counter()
        self.latencies: list[float] = []
        self.by_endpoint: dict[str, EndpointStats] = {}
        self.timeline: list[dict[str, Any]] = []
        self.peak_rps: float = 0.0
        self.current_rps: float = 0.0
        self._cached_users: list[dict[str, Any]] = []
        self._cached_task_ids: list[int] = []
        # LLM-specific metrics
        self.llm_in_flight: int = 0
        self.llm_completed: int = 0
        self.llm_timeouts: int = 0
        self.llm_reply_chars: list[int] = []
        self.llm_profile_updates: int = 0
        self.llm_samples: list[dict[str, Any]] = []

    def _reset_metrics(self) -> None:
        self.started_at = time.perf_counter()
        self.finished_at = 0.0
        self.total_requests = 0
        self.failed_requests = 0
        self.status_codes = Counter()
        self.latencies = []
        self.by_endpoint = {}
        self.timeline = []
        self.peak_rps = 0.0
        self.current_rps = 0.0
        self.error_message = None
        self.llm_in_flight = 0
        self.llm_completed = 0
        self.llm_timeouts = 0
        self.llm_reply_chars = []
        self.llm_profile_updates = 0
        self.llm_samples = []

    async def _fetch_rabbit_depth(self) -> tuple[int, int, int]:
        """Returns (messages_ready, messages_unacked, consumers) summed across queues."""
        try:
            async with httpx.AsyncClient(timeout=2.0) as c:
                resp = await c.get(RABBITMQ_API_URL, auth=(RABBITMQ_USER, RABBITMQ_PASS))
            if resp.status_code != 200:
                return 0, 0, 0
            qs = [q for q in resp.json() if isinstance(q, dict)]
            return (
                sum(int(q.get("messages_ready", 0)) for q in qs),
                sum(int(q.get("messages_unacknowledged", 0)) for q in qs),
                sum(int(q.get("consumers", 0)) for q in qs if "agent" in str(q.get("name", "")) or "rpc" in str(q.get("name", ""))),
            )
        except Exception:
            return 0, 0, 0

    async def _clear_auth_rate_limit(self) -> None:
        r = _open_redis()
        try:
            keys = [k async for k in r.scan_iter("rl:auth:*")]
            for k in keys:
                await r.delete(k)
        finally:
            await r.aclose()

    async def _seed_users_and_data(self, count: int) -> None:
        self.phase = "seeding"
        users: list[dict[str, Any]] = []
        default_headers = {"Host": GATEWAY_HOST_HEADER} if GATEWAY_HOST_HEADER else None
        async with httpx.AsyncClient(base_url=GATEWAY_URL, timeout=15.0, headers=default_headers) as client:
            for i in range(1, count + 1):
                if i % 5 == 1:
                    await self._clear_auth_rate_limit()
                uname = f"load_adm_{i:02d}"
                email = f"{uname}@example.com"
                password = "loadtest_password_123"
                resp = await client.post(
                    "/api/auth/register",
                    json={"username": uname, "email": email, "password": password},
                )
                if resp.status_code >= 400:
                    resp = await client.post(
                        "/api/auth/login",
                        json={"email": email, "password": password},
                    )
                resp.raise_for_status()
                data = resp.json()
                token = data["access_token"]
                uid = int(data["user"]["id"])
                headers = {"Authorization": f"Bearer {token}"}

                chats_resp = await client.get("/api/chats", headers=headers)
                chat_ids: list[str] = []
                if chats_resp.status_code == 200:
                    existing = chats_resp.json()
                    chat_ids = [c["id"] for c in existing[:2]]
                if not chat_ids:
                    c1 = await client.post("/api/chats", json={"title": f"Load Adm {i}"}, headers=headers)
                    if c1.status_code < 400:
                        chat_ids.append(c1.json()["id"])

                users.append({"id": uid, "username": uname, "token": token, "chat_ids": chat_ids})

            # Ensure some board tasks exist for GET /api/board-tasks/:id
            if users:
                h0 = {"Authorization": f"Bearer {users[0]['token']}"}
                tasks_resp = await client.get("/api/board-tasks", headers=h0)
                tids = [int(t["id"]) for t in tasks_resp.json()[:50]] if tasks_resp.status_code == 200 else []
                if len(tids) < 5:
                    for k in range(1, 6):
                        tr = await client.post(
                            "/api/board-tasks",
                            json={"title": f"[LOAD_ADM] Task #{k}", "priority": "medium"},
                            headers=h0,
                        )
                        if tr.status_code < 400:
                            tids.append(int(tr.json()["id"]))
                self._cached_task_ids = tids

        self._cached_users = users

    async def start(self, cfg: LoadConfig) -> dict[str, Any]:
        if self.running:
            return {"started": False, "reason": "Load test is already running"}
        self.config = cfg
        self._stop_event = asyncio.Event()
        self._reset_metrics()
        self.running = True
        self._task = asyncio.create_task(self._run_suite(cfg))
        return {"started": True}

    async def stop(self) -> dict[str, Any]:
        if not self.running:
            return {"stopped": False}
        self.phase = "stopping"
        self._stop_event.set()
        return {"stopped": True}

    async def cleanup(self) -> dict[str, Any]:
        if self.running:
            return {"ok": False, "error": "Stop the running load test before cleanup"}

        removed_users = 0
        uids: list[int] = []

        auth_conn = await asyncpg.connect(AUTH_DATABASE_URL)
        try:
            rows = await auth_conn.fetch("SELECT id FROM users WHERE username LIKE 'load_adm_%';")
            uids = [int(r["id"]) for r in rows]
            removed_users = len(uids)
            await auth_conn.execute("DELETE FROM users WHERE username LIKE 'load_adm_%';")
        finally:
            await auth_conn.close()

        if uids:
            r = _open_redis()
            try:
                for uid in uids:
                    keys = [k async for k in r.scan_iter(f"user:{uid}:*")]
                    for k in keys:
                        await r.delete(k)
                    await r.delete(f"user_cache:{uid}")
            finally:
                await r.aclose()

        for db_url, statements in (
            (PROFILE_DATABASE_URL, ["DELETE FROM users WHERE username LIKE 'load_adm_%';"]),
            (
                DM_DATABASE_URL,
                [
                    "DELETE FROM dm_messages WHERE sender_username LIKE 'load_adm_%' OR recipient_username LIKE 'load_adm_%';",
                    "DELETE FROM users WHERE username LIKE 'load_adm_%';",
                ],
            ),
            (
                TASK_DATABASE_URL,
                [
                    "DELETE FROM board_tasks WHERE title LIKE '[LOAD_ADM] %' OR creator_username LIKE 'load_adm_%';",
                    "DELETE FROM users WHERE username LIKE 'load_adm_%';",
                ],
            ),
        ):
            c = await asyncpg.connect(db_url)
            try:
                for sql in statements:
                    await c.execute(sql)
            finally:
                await c.close()

        self._cached_users = []
        self._cached_task_ids = []
        return {"ok": True, "removed_users": removed_users}

    async def _run_suite(self, cfg: LoadConfig) -> None:
        try:
            if len(self._cached_users) < cfg.users_count:
                await self._seed_users_and_data(cfg.users_count)
            users = self._cached_users[: cfg.users_count]
            task_ids = self._cached_task_ids

            self.phase = "running"
            self.started_at = time.perf_counter()
            end_time = self.started_at + cfg.duration_sec

            is_llm = cfg.profile in LLM_PROFILES
            client_timeout = float(cfg.llm_timeout_sec) + 5.0 if is_llm else 15.0
            connector = aiohttp.TCPConnector(
                limit=max(200, cfg.concurrency * 2),
                ttl_dns_cache=10,
                keepalive_timeout=5,
            )
            default_headers = {"Host": GATEWAY_HOST_HEADER} if GATEWAY_HOST_HEADER else None
            async with aiohttp.ClientSession(
                base_url=GATEWAY_URL,
                connector=connector,
                timeout=aiohttp.ClientTimeout(total=client_timeout),
                headers=default_headers,
            ) as client:
                sampler = asyncio.create_task(self._sample_timeline(end_time))
                if is_llm:
                    llm_vus = cfg.concurrency
                    rest_vus = 0
                    if cfg.profile == "llm_mixed":
                        # half the VUs hammer REST, the other half talk to the LLM
                        llm_vus = max(1, cfg.concurrency // 2)
                        rest_vus = max(0, cfg.concurrency - llm_vus)
                    workers = [
                        asyncio.create_task(self._llm_worker(i, client, users, cfg, end_time))
                        for i in range(llm_vus)
                    ]
                    rest_cfg = LoadConfig(
                        profile="mixed",
                        concurrency=rest_vus,
                        target_rps=cfg.target_rps,
                        duration_sec=cfg.duration_sec,
                        max_requests=0,
                        users_count=cfg.users_count,
                        include_writes=cfg.include_writes,
                    )
                    workers += [
                        asyncio.create_task(self._worker(llm_vus + j, client, users, task_ids, rest_cfg, end_time))
                        for j in range(rest_vus)
                    ]
                else:
                    workers = [
                        asyncio.create_task(self._worker(i, client, users, task_ids, cfg, end_time))
                        for i in range(cfg.concurrency)
                    ]
                await asyncio.gather(*workers)
                self._stop_event.set()
                await sampler

            self.finished_at = time.perf_counter()
            self.phase = "finished"
        except Exception as exc:
            self.error_message = str(exc)
            self.phase = "error"
            self.finished_at = time.perf_counter()
        finally:
            self.running = False

    async def _sample_timeline(self, end_time: float) -> None:
        prev_total = 0
        prev_ts = time.perf_counter()
        prev_lat_len = 0
        is_llm = self.config.profile in LLM_PROFILES
        # LLM runs keep sampling until in-flight requests drain (stop_event set after gather)
        while not self._stop_event.is_set() and (is_llm or time.perf_counter() < end_time):
            await asyncio.sleep(1.0)
            now = time.perf_counter()
            dt = max(0.1, now - prev_ts)
            cur_total = self.total_requests
            rps = round((cur_total - prev_total) / dt, 1)
            self.current_rps = rps
            if rps > self.peak_rps:
                self.peak_rps = rps

            window_lats = sorted(self.latencies[prev_lat_len:])
            p95_sec = _percentile(window_lats, 0.95)
            point: dict[str, Any] = {
                "sec": round(now - self.started_at, 1),
                "rps": rps,
                "p95_ms": p95_sec,
                "total": cur_total,
                "errors": self.failed_requests,
            }
            if self.config.profile in LLM_PROFILES:
                ready, unacked, consumers = await self._fetch_rabbit_depth()
                point.update(
                    {
                        "llm_in_flight": self.llm_in_flight,
                        "llm_completed": self.llm_completed,
                        "mq_ready": ready,
                        "mq_unacked": unacked,
                        "mq_consumers": consumers,
                    }
                )
            self.timeline.append(point)
            prev_total = cur_total
            prev_ts = now
            prev_lat_len = len(self.latencies)

    def _pick_request(
        self,
        cfg: LoadConfig,
        me: dict[str, Any],
        peer: dict[str, Any],
        task_ids: list[int],
        iter_num: int,
    ) -> tuple[str, str, str, dict[str, Any] | None]:
        p = cfg.profile
        r = iter_num % 10

        if p == "auth":
            return ("GET /api/auth/me", "GET", "/api/auth/me", None)
        if p == "tasks":
            if cfg.include_writes and r == 9:
                return (
                    "POST /api/board-tasks",
                    "POST",
                    "/api/board-tasks",
                    {"title": f"[LOAD_ADM] Task {iter_num}", "priority": "low"},
                )
            if task_ids and r % 2 == 1:
                tid = random.choice(task_ids)
                return ("GET /api/board-tasks/:id", "GET", f"/api/board-tasks/{tid}", None)
            return ("GET /api/board-tasks", "GET", "/api/board-tasks", None)
        if p == "chats":
            if me["chat_ids"] and r % 2 == 1:
                cid = random.choice(me["chat_ids"])
                return ("GET /api/chats/:id/messages", "GET", f"/api/chats/{cid}/messages?limit=50", None)
            return ("GET /api/chats", "GET", "/api/chats", None)
        if p == "dm":
            if cfg.include_writes and r == 9:
                return (
                    "POST /api/dm/messages/:peer",
                    "POST",
                    f"/api/dm/messages/{peer['username']}",
                    {"content": f"[LOAD_ADM] msg #{iter_num}"},
                )
            if r % 2 == 0:
                return ("GET /api/dm/conversations", "GET", "/api/dm/conversations", None)
            return ("GET /api/dm/messages/:peer", "GET", f"/api/dm/messages/{peer['username']}?limit=50", None)

        # mixed profile
        if r == 0:
            return ("GET /api/auth/me", "GET", "/api/auth/me", None)
        if r in (1, 2):
            return ("GET /api/dm/conversations", "GET", "/api/dm/conversations", None)
        if r == 3:
            return ("GET /api/dm/messages/:peer", "GET", f"/api/dm/messages/{peer['username']}?limit=50", None)
        if r == 4:
            return ("GET /api/chats", "GET", "/api/chats", None)
        if r == 5 and me["chat_ids"]:
            cid = random.choice(me["chat_ids"])
            return ("GET /api/chats/:id/messages", "GET", f"/api/chats/{cid}/messages?limit=50", None)
        if r in (6, 7):
            return ("GET /api/board-tasks", "GET", "/api/board-tasks", None)
        if r == 8:
            return ("GET /api/users/:username/profile", "GET", f"/api/users/{peer['username']}/profile", None)
        if cfg.include_writes:
            return (
                "POST /api/dm/messages/:peer",
                "POST",
                f"/api/dm/messages/{peer['username']}",
                {"content": f"[LOAD_ADM] msg #{iter_num}"},
            )
        return ("GET /api/board-tasks", "GET", "/api/board-tasks", None)

    async def _worker(
        self,
        worker_id: int,
        client: aiohttp.ClientSession,
        users: list[dict[str, Any]],
        task_ids: list[int],
        cfg: LoadConfig,
        end_time: float,
    ) -> None:
        iter_num = 0
        per_worker_interval = (
            cfg.concurrency / float(cfg.target_rps) if cfg.target_rps > 0 else 0.0
        )

        while not self._stop_event.is_set():
            now = time.perf_counter()
            if now >= end_time:
                break
            if cfg.max_requests > 0 and self.total_requests >= cfg.max_requests:
                self._stop_event.set()
                break

            me = users[(worker_id + iter_num) % len(users)]
            peer = users[(worker_id + iter_num + 1) % len(users)]
            label, method, path, body = self._pick_request(cfg, me, peer, task_ids, iter_num)
            headers = {"Authorization": f"Bearer {me['token']}"}

            t0 = time.perf_counter()
            code_str = "ERR"
            is_err = False
            try:
                async with client.request(method, path, headers=headers, json=body) as resp:
                    await resp.read()
                    code_str = str(resp.status)
                    if resp.status >= 400:
                        is_err = True
            except Exception:
                is_err = True

            ms = round((time.perf_counter() - t0) * 1000, 2)
            self.total_requests += 1
            if is_err:
                self.failed_requests += 1
            self.status_codes[code_str] += 1
            self.latencies.append(ms)

            ep = self.by_endpoint.get(label)
            if ep is None:
                ep = EndpointStats()
                self.by_endpoint[label] = ep
            ep.count += 1
            if is_err:
                ep.errors += 1
            ep.latencies.append(ms)

            iter_num += 1
            if per_worker_interval > 0:
                elapsed = time.perf_counter() - t0
                if elapsed < per_worker_interval:
                    await asyncio.sleep(per_worker_interval - elapsed)

    async def _llm_worker(
        self,
        worker_id: int,
        client: aiohttp.ClientSession,
        users: list[dict[str, Any]],
        cfg: LoadConfig,
        end_time: float,
    ) -> None:
        """One virtual user sequentially chatting with the AI agent (POST /api/chats/:id/messages)."""
        me = users[worker_id % len(users)]
        headers = {"Authorization": f"Bearer {me['token']}"}
        iter_num = 0
        sticky_chat_id: str | None = me["chat_ids"][0] if me["chat_ids"] else None

        while not self._stop_event.is_set() and time.perf_counter() < end_time:
            if cfg.max_requests > 0 and self.total_requests >= cfg.max_requests:
                self._stop_event.set()
                break

            if cfg.profile == "llm_tools":
                prompts, label = LLM_TOOL_PROMPTS, "LLM tools: POST /api/chats/:id/messages"
            elif cfg.profile == "llm_mixed" and iter_num % 2 == 1:
                prompts, label = LLM_TOOL_PROMPTS, "LLM tools: POST /api/chats/:id/messages"
            else:
                prompts, label = LLM_CHAT_PROMPTS, "LLM chat: POST /api/chats/:id/messages"
            prompt = prompts[(worker_id + iter_num) % len(prompts)]

            # Setup (not counted): fresh chat to avoid growing context
            chat_id = sticky_chat_id
            if cfg.llm_fresh_chat or not chat_id:
                try:
                    async with client.post(
                        "/api/chats",
                        json={"title": f"[LOAD_ADM] LLM {worker_id}-{iter_num}"},
                        headers=headers,
                        timeout=aiohttp.ClientTimeout(total=15.0),
                    ) as cr:
                        if cr.status < 400:
                            chat_id = (await cr.json())["id"]
                except Exception:
                    pass
            if not chat_id:
                await asyncio.sleep(1.0)
                iter_num += 1
                continue

            self.llm_in_flight += 1
            t0 = time.perf_counter()
            code_str = "ERR"
            is_err = False
            reply_len = 0
            try:
                async with client.post(
                    f"/api/chats/{chat_id}/messages",
                    json={"message": prompt, "attachments": []},
                    headers=headers,
                    timeout=aiohttp.ClientTimeout(total=float(cfg.llm_timeout_sec)),
                ) as resp:
                    code_str = str(resp.status)
                    if resp.status >= 400:
                        await resp.read()
                        is_err = True
                        if resp.status == 504:
                            self.llm_timeouts += 1
                    else:
                        data = await resp.json()
                        reply = (data.get("assistant_message") or {}).get("content") or ""
                        reply_len = len(reply)
                        if data.get("profile_updated"):
                            self.llm_profile_updates += 1
            except (asyncio.TimeoutError, aiohttp.ServerTimeoutError):
                is_err = True
                code_str = "TIMEOUT"
                self.llm_timeouts += 1
            except Exception:
                is_err = True
            finally:
                self.llm_in_flight -= 1

            ms = round((time.perf_counter() - t0) * 1000, 2)
            self.total_requests += 1
            if is_err:
                self.failed_requests += 1
            else:
                self.llm_completed += 1
                self.llm_reply_chars.append(reply_len)
            self.status_codes[code_str] += 1
            self.latencies.append(ms)

            ep = self.by_endpoint.get(label)
            if ep is None:
                ep = EndpointStats()
                self.by_endpoint[label] = ep
            ep.count += 1
            if is_err:
                ep.errors += 1
            ep.latencies.append(ms)

            self.llm_samples.append(
                {
                    "vu": worker_id,
                    "user": me["username"],
                    "prompt": prompt[:80],
                    "status": code_str,
                    "ms": ms,
                    "reply_chars": reply_len,
                    "at_sec": round(time.perf_counter() - self.started_at, 1),
                }
            )
            if len(self.llm_samples) > 200:
                self.llm_samples = self.llm_samples[-200:]

            iter_num += 1
            if cfg.llm_think_time_ms > 0:
                await asyncio.sleep(cfg.llm_think_time_ms / 1000.0)

    def _llm_snapshot(self) -> dict[str, Any] | None:
        if self.config.profile not in LLM_PROFILES:
            return None
        llm_lats: list[float] = []
        for name, st in self.by_endpoint.items():
            if name.startswith("LLM"):
                llm_lats.extend(st.latencies)
        s = sorted(llm_lats)
        chars = self.llm_reply_chars
        total_chars = sum(chars)
        total_llm_sec = sum(s) / 1000.0 if s else 0.0
        elapsed = (
            (self.finished_at if (self.finished_at and not self.running) else time.perf_counter()) - self.started_at
            if self.started_at
            else 0.0
        )
        return {
            "in_flight": self.llm_in_flight,
            "completed": self.llm_completed,
            "timeouts": self.llm_timeouts,
            "profile_updates": self.llm_profile_updates,
            "throughput_per_min": round(self.llm_completed / elapsed * 60.0, 2) if elapsed > 1 else 0.0,
            "avg_reply_chars": round(total_chars / len(chars), 1) if chars else 0.0,
            "approx_tokens_per_sec_per_request": round((total_chars / 4.0) / total_llm_sec, 1) if total_llm_sec > 0 else 0.0,
            "latency_ms": {
                "min": round(s[0], 2) if s else 0.0,
                "p50": _percentile(s, 0.50),
                "p95": _percentile(s, 0.95),
                "max": round(s[-1], 2) if s else 0.0,
            },
            "recent": self.llm_samples[-15:],
        }

    def snapshot(self) -> dict[str, Any]:
        now = self.finished_at if (self.finished_at and not self.running) else time.perf_counter()
        elapsed = round(max(0.0, now - self.started_at), 2) if self.started_at else 0.0
        avg_rps = round(self.total_requests / elapsed, 1) if elapsed > 0.2 else 0.0

        sorted_lats = sorted(self.latencies)
        avg_ms = round(sum(sorted_lats) / len(sorted_lats), 2) if sorted_lats else 0.0

        endpoints = []
        for name, st in sorted(self.by_endpoint.items(), key=lambda x: x[1].count, reverse=True):
            s = sorted(st.latencies)
            endpoints.append(
                {
                    "name": name,
                    "count": st.count,
                    "errors": st.errors,
                    "avg_ms": round(sum(s) / len(s), 2) if s else 0.0,
                    "p95_ms": _percentile(s, 0.95),
                    "max_ms": round(s[-1], 2) if s else 0.0,
                }
            )

        return {
            "running": self.running,
            "phase": self.phase,
            "error": self.error_message,
            "elapsed_sec": elapsed,
            "total_requests": self.total_requests,
            "failed_requests": self.failed_requests,
            "error_rate": round((self.failed_requests / self.total_requests) * 100, 2)
            if self.total_requests
            else 0.0,
            "current_rps": self.current_rps if self.running else avg_rps,
            "avg_rps": avg_rps,
            "peak_rps": self.peak_rps,
            "latency": {
                "avg_ms": avg_ms,
                "p50_ms": _percentile(sorted_lats, 0.50),
                "p95_ms": _percentile(sorted_lats, 0.95),
                "p99_ms": _percentile(sorted_lats, 0.99),
                "max_ms": round(sorted_lats[-1], 2) if sorted_lats else 0.0,
            },
            "status_codes": dict(self.status_codes),
            "endpoints": endpoints,
            "timeline": self.timeline[-300:],
            "llm": self._llm_snapshot(),
        }


load_manager = LoadTestManager()
