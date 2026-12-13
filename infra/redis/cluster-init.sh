#!/bin/sh
set -e

NODES="redis_node_1:7001 redis_node_2:7002 redis_node_3:7003 redis_node_4:7004 redis_node_5:7005 redis_node_6:7006"

for hostport in $NODES; do
  host=$(echo "$hostport" | cut -d: -f1)
  port=$(echo "$hostport" | cut -d: -f2)
  until redis-cli -h "$host" -p "$port" ping | grep -q PONG; do
    echo "Waiting for $host:$port..."
    sleep 1
  done
done

STATE=$(redis-cli -h redis_node_1 -p 7001 cluster info 2>/dev/null | grep cluster_state | cut -d: -f2 | tr -d '\r')
if [ "$STATE" = "ok" ]; then
  echo "Redis Cluster already initialized and healthy."
  exit 0
fi

echo "Initializing 6-node Redis Cluster (3 masters + 3 replicas)..."
redis-cli --cluster create \
  redis_node_1:7001 \
  redis_node_2:7002 \
  redis_node_3:7003 \
  redis_node_4:7004 \
  redis_node_5:7005 \
  redis_node_6:7006 \
  --cluster-replicas 1 \
  --cluster-yes

echo "Redis Cluster initialized successfully."
