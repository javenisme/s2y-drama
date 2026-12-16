# Dispike Drama

AI 短剧、漫剧与视频创作工作台，与 Dispike 共用账户及 Credits。

- 官网：https://drama.dispike.com
- 账户、模型价格与账单：https://dispike.com
- 画布编排文本、图像、视频与配音；云端导演先生成分镜草稿，媒体由用户确认后生成。
- 每个账户独立项目目录和任务运行时；生产数据存于 Railway /data 持久卷，单实例部署。
- 云端禁用本地目录链接、命令行 Agent、自定义供应商密钥、插件安装和上游充值。

## 本地开发

Node >=22.19，FFmpeg 与 FFprobe。

```sh
npm ci
npm run build
DRAMA_ORIGIN=http://127.0.0.1:41731 PORT=41731 npm run start:hosted
```

真实账户跨域登录使用生产 https://drama.dispike.com；本地浏览器回归使用合成账户，不调用付费模型。

```sh
npm run typecheck
npm run lint:ui
npm run test:hosted
node --experimental-strip-types --test tests/dispike-hosted-browser.test.ts
```

Railway 构建 Dockerfile。配置 DRAMA_ORIGIN、DRAMA_DATA_DIR=/data；年度账户还需服务端 STUDIO_SERVER_TOKEN 与 STUDIO_GATEWAY_SIGNING_SECRET。凭证不进入源码或客户端。

## 来源与许可

基于 nexu-io/opendesign-tv，fork 基线 806b1def0537406d71cda0b0f4008f4851040956（2026-12-16）。Apache-2.0 原版权和 NOTICE 保留。Dispike 修改包含品牌、账户隔离、网关适配、云端安全边界和部署配置。UNLICENSED 的 vela-cli 与 prism-client 已从运行依赖移除，不随云端镜像分发。

原有桌面本地模式可用 VITE_DISPIKE_HOSTED=0 构建；它不使用 Dispike 云端账户适配，不能暴露到公网。
