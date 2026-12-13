#!/usr/bin/env python3
"""Seed realistic synthetic users, tasks, DM messages, and chats for non-LLM load testing."""

from __future__ import annotations

import json
import subprocess
import urllib.error
import urllib.request
from pathlib import Path

BASE_URL = "http://localhost:8010"
USER_COUNT = 20
DM_COUNT = 5000
TASK_COUNT = 500
OUT_FILE = Path(__file__).resolve().parent / "tokens.json"


def clear_auth_rate_limit() -> None:
    subprocess.run(
        [
            "docker",
            "compose",
            "exec",
            "-T",
            "redis",
            "sh",
            "-c",
            "redis-cli --scan --pattern 'rl:auth:*' | xargs -r redis-cli del",
        ],
        check=False,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def http_json(method: str, path: str, body: dict | None = None, token: str | None = None) -> dict:
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(
        f"{BASE_URL}{path}",
        data=json.dumps(body).encode("utf-8") if body is not None else None,
        headers=headers,
        method=method,
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def psql(sql: str) -> str:
    res = subprocess.run(
        ["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "ai_agent_db", "-t", "-A"],
        input=sql,
        text=True,
        capture_output=True,
        check=True,
    )
    return res.stdout.strip()


def main() -> None:
    users: list[dict] = []
    for i in range(1, USER_COUNT + 1):
        if i % 10 == 1:
            clear_auth_rate_limit()
        uname = f"load_user_{i:02d}"
        email = f"{uname}@example.com"
        password = "loadtest_password_123"
        try:
            data = http_json(
                "POST",
                "/api/auth/register",
                {"username": uname, "email": email, "password": password},
            )
        except urllib.error.HTTPError:
            data = http_json(
                "POST",
                "/api/auth/login",
                {"email": email, "password": password},
            )

        token = data["access_token"]
        uid = int(data["user"]["id"])

        chats = http_json("GET", "/api/chats", token=token)
        if not chats:
            c1 = http_json("POST", "/api/chats", {"title": f"Load Chat {i}-1"}, token=token)
            c2 = http_json("POST", "/api/chats", {"title": f"Load Chat {i}-2"}, token=token)
            chat_ids = [c1["id"], c2["id"]]
        else:
            chat_ids = [c["id"] for c in chats[:2]]

        users.append({"id": uid, "username": uname, "token": token, "chat_ids": chat_ids})

    user_ids = [u["id"] for u in users]
    min_uid, max_uid = min(user_ids), max(user_ids)

    # Seed board tasks if not already seeded
    existing_tasks = int(psql("SELECT COUNT(*) FROM board_tasks WHERE title LIKE '[LOAD] %';") or "0")
    if existing_tasks < TASK_COUNT:
        to_add = TASK_COUNT - existing_tasks
        sql_tasks = f"""
        INSERT INTO board_tasks (title, description, status, priority, creator_username, assignee_username)
        SELECT
          '[LOAD] Load test task #' || g,
          'Synthetic task description for load testing search and board endpoints #' || g,
          (ARRAY['todo','in_progress','review','done'])[1 + (g % 4)],
          (ARRAY['low','medium','high'])[1 + (g % 3)],
          'load_user_' || lpad((1 + (g % {USER_COUNT}))::text, 2, '0'),
          'load_user_' || lpad((1 + ((g + 1) % {USER_COUNT}))::text, 2, '0')
        FROM generate_series(1, {to_add}) AS g;
        """
        psql(sql_tasks)

    # Seed DM messages with sender_id & recipient_id
    existing_dms = int(psql("SELECT COUNT(*) FROM dm_messages WHERE sender_username LIKE 'load_user_%';") or "0")
    if existing_dms < DM_COUNT:
        to_add = DM_COUNT - existing_dms
        sql_dms = f"""
        WITH u AS (
          SELECT id, username, row_number() OVER (ORDER BY id) AS rn
          FROM users
          WHERE username LIKE 'load_user_%'
        ),
        cnt AS (SELECT COUNT(*)::int AS n FROM u),
        pairs AS (
          SELECT
            g,
            1 + (g % (SELECT n FROM cnt)) AS r1,
            1 + ((g + 1 + (g % 5)) % (SELECT n FROM cnt)) AS r2
          FROM generate_series(1, {to_add}) AS g
        )
        INSERT INTO dm_messages (sender_id, recipient_id, sender_username, recipient_username, content, created_at)
        SELECT
          u1.id,
          CASE WHEN u1.id = u2.id THEN (SELECT id FROM u WHERE id <> u1.id LIMIT 1) ELSE u2.id END,
          u1.username,
          CASE WHEN u1.id = u2.id THEN (SELECT username FROM u WHERE id <> u1.id LIMIT 1) ELSE u2.username END,
          '[LOAD] Synthetic DM message #' || p.g || ' for index and pagination benchmark',
          NOW() - ((p.g % 10000) || ' seconds')::interval
        FROM pairs p
        JOIN u u1 ON u1.rn = p.r1
        JOIN u u2 ON u2.rn = p.r2;
        """
        psql(sql_dms)

    # Fetch sample task IDs for GET /board-tasks/:id
    task_ids_raw = psql("SELECT id FROM board_tasks WHERE title LIKE '[LOAD] %' ORDER BY id DESC LIMIT 100;")
    task_ids = [int(x) for x in task_ids_raw.splitlines() if x.strip()]

    payload = {"users": users, "task_ids": task_ids, "user_id_range": [min_uid, max_uid]}
    OUT_FILE.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"Seeded {len(users)} users, {TASK_COUNT} tasks, {DM_COUNT} DM messages -> {OUT_FILE}")


if __name__ == "__main__":
    main()
