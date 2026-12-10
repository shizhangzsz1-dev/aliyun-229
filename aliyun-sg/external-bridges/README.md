# 外部 MySQL / OSS 对接口

这两个容器跑在新加坡 `aliyun-sg`，只监听隧道内网 `10.88.0.2`。集群里的其他机器通过隧道访问它们，再由它们转到外部服务。容器本身不存数据、不存文件。

- MySQL 对接口：`10.88.0.2:3306` → `rm-t4njmkqywjl160zbdbo.mysql.singapore.rds.aliyuncs.com:3306`
- OSS 对接口：`10.88.0.2:9000` → `oss-cn-hangzhou.aliyuncs.com:443`，桶名 `copenclaw-system`。密钥只在服务器环境文件里。

真实环境文件 `mysql.env`、`oss.env` 不进公开仓库。
