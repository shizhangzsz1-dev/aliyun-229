# vendor-tracker SQL 网关（byteplus-id）

- 部署目录：`/opt/vendor-tracker/`
  - `gateway/`：来自 vendor-tracker 仓库 `gateway/`（server.js + node_modules + import-d1.cjs 等）
  - `gateway.env` / `gateway-dev.env`（600，不进仓库）：`VT_GATEWAY_HOST=127.0.0.1`、
    `VT_GATEWAY_PORT=8791/8792`、`VT_GATEWAY_SECRET`、`MYSQL_HOST=rm-t4njmkqywjl160zbdbo.mysql.singapore.rds.aliyuncs.com`、
    `MYSQL_USER=vt_app`、`MYSQL_PASSWORD`、`MYSQL_DATABASE=vendor_tracker` / `vendor_tracker_dev`
- 容器：`vendor-tracker-gateway`（线上库，127.0.0.1:8791）、`vendor-tracker-gateway-dev`（dev 库，127.0.0.1:8792），
  `docker compose` 在 `/opt/vendor-tracker`，`network_mode: host`，`node:22-alpine`（宿主 CentOS 7 无 Node 22）。
- 公网入口（Caddy `/opt/caddy/Caddyfile` 的 `sub.copenroute.cc` 块，`handle_path` 剥前缀）：
  - `https://sub.copenroute.cc/vt-gw/*` -> `127.0.0.1:8791`
  - `https://sub.copenroute.cc/vt-gw-dev/*` -> `127.0.0.1:8792`
  - 未单独开 DNS：本机 wrangler OAuth token 没有 DNS 写权限，暂借用 `sub.copenroute.cc` 路径；
    以后建 `gw.copenroute.cc A 69.5.0.209`（DNS only）再加 Caddy 站点块即可。
- 健康检查：`curl -s 127.0.0.1:8791/health`；`curl -s https://sub.copenroute.cc/vt-gw/health`。
- 日志：`docker logs vendor-tracker-gateway(-dev)`；只记录启动与 SQL 错误（`[gateway] 400 ...`）。
- 更新代码：把新 `gateway/` 同步到 `/opt/vendor-tracker/gateway`（去掉 `._*`），
  `cd /opt/vendor-tracker && docker compose up -d --force-recreate`。
- RDS 账号 `vt_app`（只授权 `vendor_tracker` / `vendor_tracker_dev` / `vendor_tracker_test` 三个库），
  密码在 `gateway.env`，与 Worker secret `MYSQL_GATEWAY_SECRET` 一起保管。
