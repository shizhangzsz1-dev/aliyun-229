#!/bin/sh
# vendor-sync pod 入口：每 15 分钟整点（:00 / :15 / :30 / :45）执行一轮
# 「录入台 → 供货追踪」同步。脚本幂等，容器重启后会立即补跑一轮。
set -u

echo "[vendor-sync] 容器启动 $(date '+%Y-%m-%d %H:%M:%S')"
while :; do
  python3 /app/vendor-entry-sync.py "$@"
  now=$(date +%s)
  left=$(( 900 - now % 900 ))
  echo "[vendor-sync] 本轮结束 $(date '+%Y-%m-%d %H:%M:%S')，${left}s 后下一轮"
  sleep "$left"
done
