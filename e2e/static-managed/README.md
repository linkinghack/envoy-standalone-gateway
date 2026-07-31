# static managed e2e

真实 Envoy 验收 static 托管与控制台路径：初始 epoch 0、双视角 preview
token、发布/确认、线性历史与双 diff、异步回滚、route/cluster stats、桌面
真实浏览器、发布窗口持续流量、管理面单独重启接管同一 Envoy PID，以及坏
草稿不改动 live artifact/epoch/PID。

浏览器链路还会在 Graph 中创建并挂接共享 Policy，经原子保存、validate、
preview、publish 后持续断言代理 200；随后检查真实 Listener → Route →
Cluster → Endpoint 拓扑、Endpoint health 和非零 QPS/2xx/连接指标。测试会
制造一次外部草稿更新，证明 409 时本地 Graph 变更仍保留并可下载。

```sh
make e2e-static-managed
```

测试镜像通过 tar stdin 构建，运行时无 bind mount；这也让 CI/WSL 不依赖宿主目录共享。依赖 Docker、curl、Python 3、Node.js、已安装的 Web 依赖/Playwright Chromium，以及官方 `envoyproxy/envoy:v1.39.0` / `hashicorp/http-echo` 镜像。
