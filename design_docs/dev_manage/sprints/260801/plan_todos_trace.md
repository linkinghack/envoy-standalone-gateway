# Sprint 260801 进度追踪

目标与验收见 [requirements.md](requirements.md)；技术方案见 [technical_design.md](technical_design.md)。

| Task | 内容 | 状态 | 依赖 |
|---|---|---|---|
| T1 | 配置 schema：`deliver.xds.tls` + 校验 + 非 loopback 放行 | 未开始 | — |
| T2 | ADS server TLS credentials 与握手测试 | 未开始 | T1 |
| T3 | 接入 bootstrap `UpstreamTlsContext` + 两处调用点 + golden | 未开始 | T1 |
| T4 | 测试证书材料扩充（xds-server / xds-client） | 未开始 | — |
| T5 | xDS mTLS e2e（正向 + 双向负向） | 未开始 | T2、T3、T4 |
| T6 | 文档同步（security/release/configuration + 下发层 §2.7） | 未开始 | T1~T5 接口冻结后 |

## 验证记录

（待开发过程填写：各 task 的单测/golden/e2e 结果与 CI 状态。）

## 备注

- T2 与 T3 在 T1 schema 冻结后可并行。
- 每个 task 至少一个独立 commit；提交信息遵循仓库既有约定。
