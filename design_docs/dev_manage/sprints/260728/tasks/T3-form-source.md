# T3：协议表单与 YAML 双向编辑

## 目标

让六种协议对象可通过 schema 驱动表单完整 CRUD，并与 YAML 文件真源无损切换。

## 步骤

1. schema resolver/form engine；2. object list/detail/create/delete；3. variant/array/scalar 与 RawJSON fallback；4. resourceVersion 冲突；5. round-trip tests。

## 进展

- 已完成第一阶段：配置页新增 Objects/YAML 双视图；Objects 视图由 `/config/schemas` 驱动，读取六种协议对象并支持 kind 过滤、对象选择、新建、编辑、删除和保存。
- 已完成第一阶段：表单引擎支持 `$ref`、object properties/required、array、enum/const、scalar、oneOf/anyOf variant 和未知字段 JSON 逃生舱；`apiVersion`、`kind`、`metadata.name` 作为身份字段只读。
- 已完成第一阶段：表单与 YAML 均以 filesystem draft 为唯一真源；成功写入后失效整个 `config` query 域，所有对象写操作携带 `resourceVersion`，冲突通过状态提示阻止切换和覆盖。
- 已完成第一阶段：移动端改为上下堆叠布局，桌面端为对象导航 + 表单工作区；YAML 专家模式保留 Monaco 编辑器，不隐藏高级字段。
- 已完成第二阶段：`oneOf/anyOf` 对象 variant 按 `const`、required 和已存在属性评分选择，避免同形状分支固定落到第一项；RawJSON 解析错误会上浮到表单层并禁用保存；补充了 variant/default/invalid JSON interaction coverage。
- 已完成第二阶段：Configuration 发布对话框先调用 `/config/preview`，只有当前 draft 的 preview token 有效且 `ok=true` 时才允许发布；任何配置刷新都会清除旧 preview，避免复用过期证据。
- 已完成真实运行核验：`e2e/s10-local/run.sh` 在临时数据目录与官方 Envoy v1.39.0 上启动实际 `esgw serve`，desktop/mobile 均通过 Policy 表单创建、YAML 文件检视、切回表单、删除，以及 Upstream 字段修改保存；所有写操作走真实 `resourceVersion` 和文件真源 API。
- 已完成 static 运行模式纠偏：Configuration 的 validate/preview 不再硬编码 xDS，省略 mode 后由服务端使用当前交付模式；四组合组成测试固定该不变量。

## 设计决策与边界

- 不在客户端维护第二份配置真源；表单保存只提交完整对象，API 负责 document 定位/新增文件和原子写入。
- 无法由 schema 表达的字段进入 preserved-fields JSON 编辑器；用户切换视图或对象前必须保存/丢弃，避免静默丢字段。
- 新对象先进入本地草稿状态，直到显式 `Save object` 才创建服务端对象；Discard 会清除未落盘的新对象。

## 验证证据

- `npm run typecheck`
- `npm run test -- --run`（11 tests）
- `npm run build`
- `LD_LIBRARY_PATH=/tmp/esgw-playwright-libs-4398/root/usr/lib/x86_64-linux-gnu npm run e2e`（7 passed，1 desktop-only skip；host 缺 NSS/NSPR，临时解包 Ubuntu `libnspr4`/`libnss3` 后验证）。
- `node /home/linking/.agents/skills/impeccable/scripts/detect.mjs --json web/src/pages/configuration-page.tsx web/src/pages/releases-page.tsx web/src/features/config/schema-form.tsx web/src/styles/globals.css` 返回 `[]`。
- `ESGW_ENVOY_PATH=/tmp/esgw-envoy-1.39.0 ESGW_PLAYWRIGHT_LIBS=/tmp/esgw-playwright-libs-w92Frw/root/usr/lib/x86_64-linux-gnu e2e/s10-local/run.sh`：真实 embedded console desktop/mobile 4 tests 全通过，其中两条 form↔YAML CRUD 主路径通过。
