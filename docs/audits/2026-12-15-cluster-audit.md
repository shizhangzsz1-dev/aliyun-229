# 集群巡检报告（2026-12-15 02:40 CST）

巡检方式：本机 → Tailscale `100.123.128.96` 登录雅加达主节点，其余 6 台经主节点 `10.88.0.x` 隧道 ProxyJump 采集。**全程只读，未改动任何线上配置。**

## 一、总体结论

- 7 节点 Swarm 全部 Ready，Leader 为 `byteplus-id`；但**没有任何 Swarm service/stack**，业务全部是单机 Docker 容器直接跑在节点上。
- 资源整体充裕：负载均 < 0.25，内存最高 41%，磁盘最高 56%。
- 所有对外业务域名 HTTPS 正常（200/302），证书到期 2027-03-10。
- **主要风险集中在 3 件事**：① 主节点 Tailscale MagicDNS 接管 DNS 后外部域名全部解析失败（已持续 26 小时，拖垮 vendor-sync 和 Caddy 续证书链路）；② panel 站点的敏感路径拦截规则没生效；③ 全集群没有数据库定时备份。

## 二、节点资源与容器

| 节点 | 系统 | 负载 | 内存 | 磁盘 | Docker | 运行容器 | 异常 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 雅加达 master (`69.5.0.209`, tailscale `100.123.128.96`) | CentOS 7 | 0.23 | 41% | 33% | 26.1.4 | 28 | `ruoyi393-web` Exited(1) 18h |
| 新加坡 (`10.88.0.2`) | CentOS 7 | 0.11 | 15% | 26% | 26.1.4 | 10 | 无 |
| 上海 (`10.88.0.6`) | Ubuntu 24.04 | 0.04 | 35% | 34% | 29.1.3 | 2 | 无 |
| 杭州 (`10.88.0.10`) | Alibaba Cloud Linux 3 | 0.03 | 25% | 56% | 26.1.3 | 2 | 无（K8s 残留） |
| 杭州229 (`10.88.0.14`) | Ubuntu 26.04 | 0.17 | 11% | 32% | 29.1.3 | 2 | 无 |
| 杭州236 (`10.88.0.18`) | Ubuntu 26.04 | 0.14 | 20% | 23% | 29.1.3 | 3 | 无 |
| 杭州136 (`10.88.0.22`) | Ubuntu 26.04 | 0.19 | 19% | 23% | 29.1.3 | 3 | 无 |

健康检查全绿：vm2api-postgres / vm2api-redis / agent2api / model-chat / fire-db-1 / sub2api(-postgres/-redis) 等均 healthy，无 unhealthy、无反复重启。

## 三、业务域名健康（本机实测）

| 域名 | 状态 | 证书到期 | 敏感路径拦截 |
| :--- | :--- | :--- | :--- |
| agent.copenroute.cc | 302（登录跳转） | 2027-03-10 | 404 ✅ |
| vm.copenroute.cc | 200 | 2027-03-10 | 404 ✅ |
| sub.copenroute.cc | 200 | 2027-03-10 | 404 ✅ |
| panel.copenroute.cc | 200 | 2027-03-10 | **200 ❌ 规则未生效** |
| runcc.copenroute.cc | 200 | 2027-03-10 | 404 ✅ |
| admin.copenroute.cc | 200 | 2027-03-10 | 404 ✅ |
| ruoyi.copenroute.cc | 200 | - | 404 ✅ |
| fire.copenroute.cc | 200 | - | 404 ✅ |
| copenroute.cc（主域，走 Cloudflare 代理，不经 Caddy） | 200 | - | 由 CF 侧处理 |

公网端口实测：仅开放 master `22/80/443` 与新加坡 `443`（VLESS）；`8787/8084/8080/111/2375` 等均被云安全组挡住。节点无本机防火墙，完全依赖云安全组。

Tailscale 成员现状：master `100.123.128.96`、上海 `100.74.63.127`、杭州 `100.95.89.33` 在线；新加坡节点曾登录已 `Logged out`。本机 → 雅加达延迟本次 1.3–2.3s，抖动明显。

## 四、发现的问题（按优先级）

### P1-1 主节点 DNS 被 Tailscale MagicDNS 接管后解析全挂
- 证据：主节点 `/etc/resolv.conf` = `nameserver 100.100.100.100` + `fd7a:115c:a1e0::53`；python 解析 `www.baidu.com` / `api.deepseek.com` / `acme-v02.api.letsencrypt.org` 全部 FAIL；`curl` 访问 Let's Encrypt 20 秒超时。其他 6 台 DNS 正常（上海/杭州虽装了 Tailscale 但未接管 DNS）。
- 影响：Tailscale 于 12-14 00:24 安装，`vendor-sync`（每 15 分钟）从 **12-14 00:45 起全部失败**至今 26 小时（`Name or service not known`），供货追踪数据未推送；Caddy 的 ACME/ARI 更新持续报错，证书 2027-03-10 到期，若不修续期窗口会失败。
- 建议修复（待确认）：`tailscale set --accept-dns=false` 关闭 DNS 接管并恢复原 DNS，然后手动跑一次 vendor-sync、看 Caddy 日志恢复；或在 Tailscale 管理台配置全局上游 DNS。

### P1-2 `panel.copenroute.cc` 敏感路径拦截未生效
- 证据：`/.env`、`/phpinfo.php` 返回 200（实测响应体与首页完全一致，是 dpanel 前端 SPA 的 796 字节 HTML，**不是文件泄露**）；其余 7 个 Caddy 站点均为 404。
- 原因：panel 站点块里 `import deny-sensitive` 之后跟了两个 `handle_path /monitor*` / `handle` 互斥分支，`respond @sensitive 404` 被后面的 `handle` 路由覆盖，未在顶层生效。
- 建议修复（待确认）：在 panel 站点用 `route { import deny-sensitive ... }` 或把 deny 规则分别放进两个 handle 分支，改完 `caddy validate` + `caddy reload` 并复测。

### P2-3 `ruoyi-fresh-server` 报错刷屏（9480 条/24h，日志 75MB）
- 证据：`Table 'ruoyi-fresh.qrtz_locks' doesn't exist`、`qrtz_triggers doesn't exist`（Quartz 集群管理/Misfire 每 30 秒刷一次）、`微信公众号 yudao-module-mp 表结构未导入` 定时刷屏。
- 影响：主业务接口正常，但日志快速增长（磁盘 33% 尚有余量），且掩盖真正故障。需确认 Quartz 是否要集群调度、mp 模块是否启用；不需要就关闭，需要就补表。

### P2-4 全集群没有数据库定时备份
- 证据：主节点 crontab 只有 `vendor-sync`；`/opt/backup` 里只有 12-10 前旧 K8s 的 etcd/manifests 备份；各节点 cron 均空。新加坡 RDS 是否开了云厂商自动备份未查证。
- 建议：给新加坡 RDS 与本地库建定时备份任务，并确认备份可恢复。

### P3-5 `ruoyi393-web` 僵尸容器
- Exited(1) 18 小时，restart=no，原因老坑：nginx 无权限写 `/run/nginx.pid`。旁边 `ruoyi-fresh-*` 在正常跑，疑似旧替代品。确认无引用后可删除。

### P3-6 `vm2api` 探针失败 1966 条/24h
- `gemini-usage-probe scheduled run failed: gemini_host_socket_missing`，主业务 200 正常，属次要探针缺失，可观察或降配。

### P3-7 杭州节点 K8s 残留
- hz (`10.88.0.10`) 还有 3 个 kube* 二进制与 iptables `KUBE-*` 链；无 kubelet 进程、无 kube 容器。建议清 iptables 残留、移除二进制。

### P3-8 其他
- 容器日志无轮转上限：`ruoyi-fresh-server` 75MB、`copenclaw-server` 68MB（后者是 DEBUG 正常量）。
- Docker 版本混杂：master/新加坡 26.1.x，其余 29.1.3；当前无 Swarm 调度任务，暂不影响，后续要做 Swarm 部署需统一。
- 新加坡节点 Tailscale 处于 `Logged out`，如要统一内网运维需重新登录。
- master 公网 22 目前只放行管理 IP，本次可达是因为本机出口恰好为白名单 `218.63.81.5`；出口漂移会再次断 SSH（因此走 Tailscale `100.x` 更稳）。

## 五、已排除的误报
- `copenroute.cc` 的 `/.env` 返回 503：该域名走 Cloudflare 代理，503 是 CF 返回，与 Caddy 拦截无关。
- `singbox-vpn` 4881 条 REALITY invalid connection：公网扫描噪声，正常。
- `sub2api` 80 条含 `error_logs` 字样的日志：INFO 级业务字段，非错误。
- 新加坡 `8080/111`、master `8787/8084` 监听在 `*`：公网实测均被云安全组挡住，符合预期。
- `236/136` 的 `cn-egress-proxy`、新服务 `fire-*` / `model-chat`：0 错误、0 重启，正常。
