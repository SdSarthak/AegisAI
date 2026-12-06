#!/usr/bin/env bash
set -euo pipefail

# With DEBUG=false the backend refuses to start without Redis. It only holds
# rate-limit counters, which may be lost on restart, so a small Redis inside
# the container is enough for a single instance.
redis-server --daemonize yes --bind 127.0.0.1 --port 6379 \
    --save "" --appendonly no --maxmemory 16mb --maxmemory-policy allkeys-lru \
    --dir /tmp

# Bring the database schema up to date. If this fails, the deploy fails
# rather than serving with a schema the code doesn't match.
python -m scripts.migrate

# Render sets PORT. One worker keeps memory within the free plan's 512 MB.
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-10000}" \
    --workers 1 --proxy-headers --forwarded-allow-ips '*'
