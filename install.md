# 安装 Dispike Drama

生产入口：https://drama.dispike.com
账户和 Credits：https://dispike.com

```sh
npm ci
npm run build
DRAMA_ORIGIN=http://127.0.0.1:41731 PORT=41731 npm run start:hosted
```

需要 Node >=22.19、FFmpeg 和 FFprobe。真实账户接入使用 Dispike https 子域，避免向任意本地网页开放账户凭证。

生产部署和服务端环境变量见 docs/dispike-deployment.md；开发与测试见 README.md。凭证不放入仓库。
