#!/usr/bin/env python3
"""Remove all synthetic load-test users, tasks, DM messages, and Redis chats."""

import subprocess
from pathlib import Path

OUT_FILE = Path(__file__).resolve().parent / "tokens.json"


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
    uids_raw = psql("SELECT id FROM users WHERE username LIKE 'load_user_%';")
    uids = [x.strip() for x in uids_raw.splitlines() if x.strip()]

    for uid in uids:
        subprocess.run(
            [
                "docker",
                "compose",
                "exec",
                "-T",
                "redis",
                "sh",
                "-c",
                f"redis-cli --scan --pattern 'user:{uid}:*' | xargs -r redis-cli del",
            ],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    psql("DELETE FROM dm_messages WHERE sender_username LIKE 'load_user_%' OR recipient_username LIKE 'load_user_%';")
    psql("DELETE FROM board_tasks WHERE title LIKE '[LOAD] %' OR creator_username LIKE 'load_user_%';")
    psql("DELETE FROM users WHERE username LIKE 'load_user_%';")

    if OUT_FILE.exists():
        OUT_FILE.unlink()

    print(f"Cleaned up {len(uids)} load_user_* accounts, tasks, DM messages, and Redis keys.")


if __name__ == "__main__":
    main()
