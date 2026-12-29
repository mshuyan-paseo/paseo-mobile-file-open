## v0.3.0（2026-12-30）

- **R229（2026-12-30，`paseo-mobile-file-open` Wave 2B 纯 0.23.0 收敛与 D-B4 死分支清理，目标版本 v0.3.0；基线 `origin/main == v0.2.16^{} == 0429bca4273f2a6c9ec0fea822b5196fc08afc68`，仅推功能分支 `feat/r229-0230-simplify`，不发版/不打 tag/不推 `main` 或 `dev`，`package.json.version` 保持 `0.2.16`）**
  - **D-B4 可空旧宿主 `playAudio` 死分支清理**：`client/file-panel.tsx` 的 `FilePanel` 属性不再接受 `playAudio: null`，试听按钮不再被可空判断遮蔽；`client/panel-operations.ts` 的 `PanelOperationsDeps.playAudio` 改为 0.23.0 宿主必供的非空函数，移除不可达的缺 `playAudio` 分支（非音频格式的错误兜底保留）；`shared/file-actions.ts` 的 `handledExtensions(platform)` 移除旧 `canPlayAudio` 能力参数，音频格式在所有平台始终接管；`index.client.tsx` 同步调用。正常播放、错误映射中文兜底、`readBytes → playAudio → settle` 原子音频槽与取消/删除/卸载释放保护全部保持原样，未改动音频防护逻辑。
  - **SDK / manifest / 白名单 `sdk-mock.ts` 对齐 0.23.0**：`package.json` 的 `@getpaseo/plugin` 精确升至 `0.23.0`，`npm install` 同步 `package-lock.json`（传递 `@getpaseo/client`、`@getpaseo/protocol`、`@getpaseo/relay` 均为 `0.23.0`）；`paseo-plugin.json` 的 `requirements.paseo` 抬升为 `>=0.23.0`；唯一 `scripts/**` 白名单变更 `scripts/ui-structure/sdk-mock.ts` 补齐第 10 个根导出 `DirectoryFieldValueSchema`，与 `node_modules/@getpaseo/protocol/dist/provider-config.js:46-49` 逐字一致。其余 `scripts/**` 与共享脱敏母版零改动。
  - **先红后绿与文档**：在未改生产代码上，SDK 升级后 UI 结构对齐门禁红（缺 `DirectoryFieldValueSchema`），新增类型契约红 2 条、新增回归红 3 条；修复后全部转绿：`npm test` 真实 Edge 全量通过（Node 单测 3917/3917、UI 结构 10/10、真实浏览器 `verify:ui` 50/50 且全程零页面错误），`typecheck`、`build:check`（真实 0.23.0 宿主编译通过）、`check-host-compile --managed-install`、`check-docs`、`check-requirements`、`check-log-sanitize` 全部 exit 0。`REQUIREMENTS.md` 新增 REQ-16 并同步 REQ-05 现时态与全部绑定；`OVERVIEW.md` 现时态 SDK/底线同步 `0.23.0`/`>=0.23.0`；本文件作为根 CHANGELOG 顶部保持 `## Unreleased`。红绿日志留存于仓外 `artifacts/work-r229-mfo/logs/`（不入 Git）。

## v0.2.16（2026-12-29）

- R132 共享脱敏母版 a9fc4d76 与发布门禁模板同步（发布说明见 `OVERVIEW.md` 的 v0.2.16 版本记录）。
