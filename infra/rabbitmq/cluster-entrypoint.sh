#!/bin/bash
set -e

# Start RabbitMQ in background, join cluster if not already clustered, then bring to foreground
if [ -n "$RABBITMQ_JOIN_NODE" ]; then
  (
    sleep 8
    until rabbitmqctl status >/dev/null 2>&1; do
      sleep 2
    done
    if ! rabbitmqctl cluster_status | grep -q "$RABBITMQ_JOIN_NODE"; then
      echo "Joining RabbitMQ cluster $RABBITMQ_JOIN_NODE..."
      rabbitmqctl stop_app
      rabbitmqctl reset
      rabbitmqctl join_cluster "$RABBITMQ_JOIN_NODE"
      rabbitmqctl start_app
    fi
  ) &
fi

exec docker-entrypoint.sh rabbitmq-server
