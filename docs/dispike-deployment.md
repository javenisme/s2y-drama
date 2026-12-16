# Dispike Drama 部署

Railway 项目 s2y-dispike，production，独立服务 dsp-drama。
服务 ID：507a463f-794b-48da-96fe-05dd1b8ab31a。
持久卷：e765f30d-a2ea-4593-b9ee-efd17da20c10，挂载 /data。单副本。
域名：drama.dispike.com，目标 nvhh7jod.up.railway.app，Cloudflare DNS only。

使用 Dockerfile 构建；服务端健康检查 /api/health，90 秒；ON_FAILURE 最多三次重启。配置由 Railway 服务设置保存，不使用已弃用的 railway.json，避免对项目其他服务做 IaC 迁移。

DRAMA_ORIGIN=https://drama.dispike.com，DRAMA_DATA_DIR=/data，PORT=8080。
OPENTV_TELEMETRY=0、DO_NOT_TRACK=1、OPENTV_PRISM_ENV=off。
STUDIO_SERVER_TOKEN 和 STUDIO_GATEWAY_SIGNING_SECRET 使用已有 dsp-studio 变量的服务端引用，不写入仓库或网页。

容器在挂载后设置 /data 的属主，再降权为 node 用户。模型密钥只在进程内存；登录会话最长 15 分钟，由原 Dispike 账户定期刷新。重启后重新建立登录，项目与生成资产继续保留。

回滚使用 Railway 上一次成功部署。不删除持久卷。未改变现有 Studio、官网、钱包或网关代码和价格。
