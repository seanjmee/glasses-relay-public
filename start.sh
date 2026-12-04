#!/bin/sh
# No-build deploy: runs on stock node:24-slim (see fly.toml). Only the shim runs now.
set -e
export HOME=/data REPLY_DIR=/data/glasses SHIM_PORT=18900 SHIM_HOST=0.0.0.0
mkdir -p /data/glasses
exec node /app/shim.js
