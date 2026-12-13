import csv
import io
import json
import logging
import os
import subprocess
import time
from dataclasses import dataclass

import httpx

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [autoscaler] %(levelname)s %(message)s",
)
logger = logging.getLogger("autoscaler")

PROJECT_NAME = os.getenv("COMPOSE_PROJECT_NAME", "ai-rag")
COMPOSE_FILE = os.getenv("COMPOSE_FILE", "/workspace/docker-compose.yml")
HAPROXY_STATS_URL = os.getenv("HAPROXY_STATS_URL", "http://lb:8404/stats;csv")
RABBITMQ_API_URL = os.getenv("RABBITMQ_API_URL", "http://lb:15672/api/queues")
RABBITMQ_USER = os.getenv("RABBITMQ_USER", "guest")
RABBITMQ_PASS = os.getenv("RABBITMQ_PASS", "guest")

POLL_INTERVAL_SEC = int(os.getenv("POLL_INTERVAL_SEC", "3"))
SCALE_UP_COOLDOWN_SEC = int(os.getenv("SCALE_UP_COOLDOWN_SEC", "15"))
SCALE_DOWN_COOLDOWN_SEC = int(os.getenv("SCALE_DOWN_COOLDOWN_SEC", "30"))


@dataclass
class ServicePolicy:
    service: str
    backend: str
    min_replicas: int = 1
    max_replicas: int = 8
    rps_up_per_replica: float = 25.0
    rps_down_per_replica: float = 8.0
    scur_up_per_replica: float = 8.0


HTTP_POLICIES = [
    ServicePolicy("api_gateway", "be_gateway", min_replicas=1, max_replicas=8, rps_up_per_replica=30.0, rps_down_per_replica=8.0, scur_up_per_replica=10.0),
    ServicePolicy("auth_service", "be_auth", min_replicas=1, max_replicas=6, rps_up_per_replica=25.0, rps_down_per_replica=6.0, scur_up_per_replica=8.0),
    ServicePolicy("chat_service", "be_chat", min_replicas=1, max_replicas=8, rps_up_per_replica=25.0, rps_down_per_replica=6.0, scur_up_per_replica=8.0),
    ServicePolicy("task_service", "be_task", min_replicas=1, max_replicas=8, rps_up_per_replica=25.0, rps_down_per_replica=6.0, scur_up_per_replica=8.0),
    ServicePolicy("profile_service", "be_profile", min_replicas=1, max_replicas=8, rps_up_per_replica=25.0, rps_down_per_replica=6.0, scur_up_per_replica=8.0),
    ServicePolicy("dm_service", "be_dm", min_replicas=1, max_replicas=8, rps_up_per_replica=25.0, rps_down_per_replica=6.0, scur_up_per_replica=8.0),
]

WORKER_MIN = int(os.getenv("WORKER_MIN_REPLICAS", "0"))
WORKER_MAX = int(os.getenv("WORKER_MAX_REPLICAS", "6"))
BROKER_SERVICES = ["rabbitmq"]

_last_scale_ts: dict[str, float] = {}


def get_running_counts() -> dict[str, int]:
    cmd = [
        "docker", "ps",
        "--filter", f"label=com.docker.compose.project={PROJECT_NAME}",
        "--filter", "status=running",
        "--format", "{{.Label \"com.docker.compose.service\"}}",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
    counts: dict[str, int] = {}
    for line in res.stdout.splitlines():
        svc = line.strip()
        if svc:
            counts[svc] = counts.get(svc, 0) + 1
    return counts


def scale_service(service: str, target_replicas: int, reason: str) -> None:
    logger.info("Scaling %s -> %d replicas (%s)", service, target_replicas, reason)
    cmd = [
        "docker", "compose",
        "-p", PROJECT_NAME,
        "-f", COMPOSE_FILE,
        "up", "-d", "--no-recreate", "--no-deps",
        "--scale", f"{service}={target_replicas}",
        service,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if res.returncode != 0:
        logger.warning("Failed to scale %s: %s", service, res.stderr.strip())
    else:
        _last_scale_ts[service] = time.monotonic()


def ensure_broker_running(counts: dict[str, int]) -> None:
    for svc in BROKER_SERVICES:
        if counts.get(svc, 0) < 1:
            logger.warning("Message broker node %s is down! Auto-starting...", svc)
            scale_service(svc, 1, "broker auto-recovery")


def fetch_haproxy_metrics() -> dict[str, dict[str, float]]:
    metrics: dict[str, dict[str, float]] = {}
    try:
        resp = httpx.get(HAPROXY_STATS_URL, timeout=3.0)
        if resp.status_code != 200:
            return metrics
        text = resp.text.lstrip("# ")
        reader = csv.DictReader(io.StringIO(text))
        for row in reader:
            if row.get("svname") == "BACKEND":
                px = row.get("pxname", "")
                metrics[px] = {
                    "scur": float(row.get("scur") or 0),
                    "rate": float(row.get("rate") or 0),
                    "qcur": float(row.get("qcur") or 0),
                }
    except Exception as exc:
        logger.debug("HAProxy stats fetch error: %s", exc)
    return metrics


def fetch_rabbitmq_counts() -> tuple[int, int]:
    try:
        resp = httpx.get(
            RABBITMQ_API_URL,
            auth=(RABBITMQ_USER, RABBITMQ_PASS),
            timeout=3.0,
        )
        if resp.status_code != 200:
            return 0, 0
        queues = resp.json()
        ready = sum(int(q.get("messages_ready", 0)) for q in queues if isinstance(q, dict))
        unacked = sum(int(q.get("messages_unacknowledged", 0)) for q in queues if isinstance(q, dict))
        return ready, unacked
    except Exception:
        return 0, 0


def evaluate_once() -> None:
    counts = get_running_counts()
    ensure_broker_running(counts)

    ha_metrics = fetch_haproxy_metrics()
    now = time.monotonic()

    for pol in HTTP_POLICIES:
        current = counts.get(pol.service, 0)
        if current < pol.min_replicas:
            scale_service(pol.service, pol.min_replicas, f"below min ({current} < {pol.min_replicas})")
            continue

        m = ha_metrics.get(pol.backend, {"scur": 0.0, "rate": 0.0, "qcur": 0.0})
        rps_per_rep = m["rate"] / max(current, 1)
        scur_per_rep = m["scur"] / max(current, 1)
        last_ts = _last_scale_ts.get(pol.service, 0.0)

        if (
            (rps_per_rep > pol.rps_up_per_replica or scur_per_rep > pol.scur_up_per_replica or m["qcur"] > 5)
            and current < pol.max_replicas
            and (now - last_ts) >= SCALE_UP_COOLDOWN_SEC
        ):
            target = min(pol.max_replicas, current + 1)
            scale_service(
                pol.service,
                target,
                f"high load: rate={m['rate']:.1f}/s ({rps_per_rep:.1f}/rep), scur={m['scur']:.0f}",
            )
        elif (
            rps_per_rep < pol.rps_down_per_replica
            and m["scur"] < current
            and m["qcur"] == 0
            and current > pol.min_replicas
            and (now - last_ts) >= SCALE_DOWN_COOLDOWN_SEC
        ):
            target = max(pol.min_replicas, current - 1)
            scale_service(
                pol.service,
                target,
                f"low load: rate={m['rate']:.1f}/s ({rps_per_rep:.1f}/rep)",
            )

    # Scale RabbitMQ worker consumers (agent_worker) on-demand (0 when idle, 1..6 when queued)
    worker_current = counts.get("agent_worker", 0)
    ready, unacked = fetch_rabbitmq_counts()
    last_w_ts = _last_scale_ts.get("agent_worker", 0.0)
    if ready > 0 and worker_current == 0:
        scale_service("agent_worker", 1, f"on-demand wake: rabbitmq ready={ready}")
    elif ready > max(worker_current, 1) * 3 and worker_current < WORKER_MAX and (now - last_w_ts) >= SCALE_UP_COOLDOWN_SEC:
        scale_service("agent_worker", min(WORKER_MAX, worker_current + 1), f"rabbitmq ready={ready}")
    elif ready == 0 and unacked == 0 and worker_current > WORKER_MIN and (now - last_w_ts) >= SCALE_DOWN_COOLDOWN_SEC:
        scale_service("agent_worker", max(WORKER_MIN, worker_current - 1), "rabbitmq queue idle")


def main() -> None:
    logger.info(
        "Autoscaler started (project=%s, poll=%ds, up_cooldown=%ds, down_cooldown=%ds)",
        PROJECT_NAME,
        POLL_INTERVAL_SEC,
        SCALE_UP_COOLDOWN_SEC,
        SCALE_DOWN_COOLDOWN_SEC,
    )
    while True:
        try:
            evaluate_once()
        except Exception as exc:
            logger.exception("Autoscaler loop error: %s", exc)
        time.sleep(POLL_INTERVAL_SEC)


if __name__ == "__main__":
    main()
