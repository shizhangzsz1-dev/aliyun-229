# aliyun-229 Infrastructure & AI Gateway Configs

脱敏后的阿里云双节点（国内 K8s 集群 + 新加坡海外节点）部署配置与本地 WorkBuddy 模型模板。所有真实密码、API Key、VPN 私钥与 UUID 均已移除，仅保留结构与模板。

## 目录结构

```text
.
├── aliyun-cn/
│   ├── k8s/egress-proxy/service.yaml   # K8s 集群内网出口代理 Service + Endpoints (7890..7895)
│   └── singbox/config.example.json     # 宿主机 sing-box 内网代理模板（仅监听 127.0.0.1 & 10.244.0.1）
├── aliyun-sg/
│   ├── sub2api/
│   │   ├── docker-compose.yml          # Sub2API + PostgreSQL 18 + Redis 8
│   │   ├── docker-compose.override.yml # CentOS 7 (kernel 3.10) seccomp=unconfined 兼容覆写
│   │   └── .env.example                # 环境变量模板
│   └── singbox-vpn/
│       └── config.example.json         # VLESS + Reality 服务端模板 (TCP 443)
└── local/
    └── workbuddy/
        └── models.example.json         # WorkBuddy ~/.workbuddy/models.json 接入模板
```

## 部署要点

1. **国内 K8s 集群 (`aliyun-cn`)**：
   - `sing-box` 仅绑定 `127.0.0.1` 与 `10.244.0.1`（不暴露到公网网卡），通过 `aliyun-cn/k8s/egress-proxy/service.yaml` 供集群内 Pod 访问（`egress-proxy.apps.svc.cluster.local:7890..7895`）。
   - 端口 `7895` 指向新加坡自建 VLESS + Reality 节点。
2. **新加坡节点 (`aliyun-sg`)**：
   - `sub2api` 部署于 `/opt/sub2api`，因 CentOS 7 内核 3.10 与新版 `postgres:18-alpine` 默认 seccomp 不兼容，需配合 `docker-compose.override.yml` 启动。
   - `singbox-vpn` 监听 `443/tcp`，需在阿里云安全组放行 TCP `443`。
3. **本地 WorkBuddy (`local/workbuddy`)**：
   - 将 `models.example.json` 中的 `<SUB2API_HOST>` 与 `<SK_*>` 替换为实际值后合并进 `~/.workbuddy/models.json`，WorkBuddy 会通过文件监听自动热加载。
