# S10 local real-runtime e2e

在宿主 Docker 不可用时，以临时数据目录、真实 `esgw serve`、官方 Envoy 和本地 HTTP backend 重放 S10 Configuration/Releases 桌面与移动主路径。fixture 会创建 baseline、持续发流并断言 route/cluster query-layer rate，再由浏览器完成 object form↔YAML、发布确认、历史选择与异步回滚，并验证五个版本保持线性。宿主依赖只有 curl、Python 3、Node.js、setsid、已安装的 Web 依赖和 Chromium，不要求 jq。

```sh
ESGW_ENVOY_PATH=/path/to/envoy \
ESGW_PLAYWRIGHT_LIBS=/optional/host/browser/libs \
  e2e/s10-local/run.sh
```

此 fixture 不替代 `e2e/static-managed/run.sh` 的无 bind-mount 容器验收；两者共享真实管理 API 和嵌入式控制台，前者提供无 Docker 的快速运行证据，后者验证最终 OCI 运行形态。
