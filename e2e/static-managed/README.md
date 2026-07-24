# static managed e2e

真实 Envoy 验收 static 托管与 S10 控制台路径：初始 epoch 0、双视角 preview token、发布/确认、线性历史与双 diff、异步回滚、route/cluster stats、桌面/移动真实浏览器、发布窗口持续流量、管理面单独重启接管同一 Envoy PID，以及坏草稿不改动 live artifact/epoch/PID。

```sh
make e2e-static-managed
```

测试镜像通过 tar stdin 构建，运行时无 bind mount；这也让 CI/WSL 不依赖宿主目录共享。依赖 Docker、curl、Python 3、Node.js、已安装的 Web 依赖/Playwright Chromium，以及官方 `envoyproxy/envoy:v1.39.0` / `hashicorp/http-echo` 镜像。
