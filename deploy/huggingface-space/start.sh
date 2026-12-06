#!/usr/bin/env bash
set -euo pipefail

# With DEBUG=false the backend refuses to start without Redis. It only holds
# rate-limit counters, which may be lost on restart, so a Redis inside the
# container is enough for a single-container Space. Point REDIS_URL at an
# external Redis (e.g. Upstash) instead if you run more than one replica.
redis-server --daemonize yes --bind 127.0.0.1 --port 6379 \
    --save "" --appendonly no --dir /tmp

cd /home/user/aegisai/backend
exec uvicorn app.main:app --host 0.0.0.0 --port 7860 \
    --proxy-headers --forwarded-allow-ips '*'
