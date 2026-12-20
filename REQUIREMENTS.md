# 文件打开与试听 — 原始需求档案

- 插件 ID：`paseo-mobile-file-open`
- 最后更新：`2026-12-20`
- 维护规范：遵循 `paseo-island/requirements-spec.md`；凡需求新增、修改、纠偏或退役，须在同一次改动提交中同步更新本文件及对应自动化测试绑定。

## 需求条目

### REQ-01：常见音频应用内试听（10MB 上限与播放错误中文映射）
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）—— `OVERVIEW.md`、`shared/file-actions.ts`、`client/panel-operations.ts`。
- 原始需求：用户为 wav/mp3/m4a 等常见音频点「在 Paseo 内试听」即应用内直听；超过 10MB 提示改用其他应用打开，避免大文件经中继搬运并以 base64 驻留内存；浏览器需用户点击触发播放，设备无法解码时提示改用其他应用。
- 验收场景与真实宿主契约：
  1. 恰好 10MB 仍可试听，超限在读取前即拒绝（不 readBytes）；播放错误串与真实宿主 playAudio 文案一致并映射中文。
  2. base64 编码（原生/btoa/纯 JS 三通道）与 Node 逐字节等价。
- 验证级别：`hybrid`
- 自动化验证：
  - `tests/file-actions.test.mjs` :: `file sizes are formatted in B, KB and MB`
  - `tests/file-actions.test.mjs` :: `playbackErrorMessage explains the SDK playback errors`
  - `tests/file-actions.test.mjs` :: `toBase64 matches Node for every padding length`
- 手动/真机验证范围与最近实测：播放错误文案四串已于 0.22.0 web bundle 实测存在（2026-12-20 探针），0.22.1 web bundle 复核三条宿主错误文案与 createPlayAudio 实现锚点均在位（2026-12-20 派单 76-C 探针）；真机解码能力依设备而异，OVERVIEW 自述部分格式尚未逐项实机验证。

### REQ-02：网页端 PDF 20MB 自动预览门限
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）—— OVERVIEW v0.2.6、`shared/file-actions.ts` shouldAutoLoadWebPdf、`client/file-panel.tsx`。
- 原始需求：用户在网页/桌面端打开 ≤20MB 的 PDF 直接应用内预览；>20MB 首屏绝不自动加载（不消耗中继流量），显示名/大小并点击「加载 PDF 预览」后才加载，可关闭退回；切换文件/磁盘变更/删除重置手动批准。
- 验收场景与真实宿主契约：
  1. 恰好 20MB 自动加载，超 1 字节需手动批准；未知/非法大小不自动加载。
  2. 手动批准按文件句柄键控，retarget 不继承；大 PDF 未批准前不解析 useFileUrl。
- 验证级别：`auto`
- 自动化验证：
  - `tests/file-actions.test.mjs` :: `the web PDF auto-preview limit is 20 MB`
  - `tests/ui-structure/file-panel.structure.test.tsx` :: `web large PDF (>20 MB) never resolves useFileUrl until approved`
  - `tests/ui-structure/file-panel.structure.test.tsx` :: `switching to another large file resets the manual approval`

### REQ-03：原生端视频/图片/文档预览与 iOS 系统分享
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）—— OVERVIEW、`client/file-panel.tsx`、`shared/file-actions.ts` canPreview/shareOnIOS。
- 原始需求：用户在 iOS/Android 为 PDF/视频/HEIC 等图片预览，Office 文档「尝试预览」；iOS 经系统分享「使用其他应用打开」；网页端文档框架仅初始化 PDF。
- 验收场景与真实宿主契约：
  1. canPreview 网页仅 PDF、原生全类型；分享仅接受本机 file:// URL，远端 URL 拒绝。
  2. iOS 分享与试听独立串行，试听期间仍可分享。
- 验证级别：`hybrid`
- 自动化验证：
  - `tests/file-actions.test.mjs` :: `canPreview offers only PDF on the web and every kind on native clients`
  - `tests/file-actions.test.mjs` :: `shareOnIOS shares local files with their name and refuses remote URLs`
  - `tests/panel-operations.test.mjs` :: `the share sheet is not locked by a running audio preview`
- 手动/真机验证范围与最近实测：OVERVIEW 自述 iOS 0.14.0 MP4 预览已实机确认；PDF/其他编码与网页端行为尚未逐项实机验证（最近实测日期沿用 OVERVIEW 声明，本次 51-D 未新增实机）。

### REQ-04：磁盘变更/删除与操作互斥不留失效画面
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）—— OVERVIEW v0.2.0/v0.2.4、`client/panel-operations.ts` 序列号/全局 busy。
- 原始需求：用户文件在磁盘变化时只收起已打开/加载中的预览，不打断无关试听/分享；文件删除/移动时收起旧预览并内联提示「文件已被删除或移动」，不留失效画面；被取代的旧操作结束不误解锁新操作。
- 验收场景与真实宿主契约：
  1. 删除经 handleDeleted  supersede 全部操作并写单一中文提示，SDK 英文错误不外露。
  2. 被取代的旧 audio 操作 settle 不解锁新文件 audio 锁；磁盘变更不解锁运行中 audio。
- 验证级别：`auto`
- 自动化验证：
  - `tests/panel-operations.test.mjs` :: `a deletion while an operation runs leaves one Chinese notice`
  - `tests/panel-operations.test.mjs` :: `a superseded audio operation settling never unlocks the new file audio lock`
  - `tests/ui-structure/file-panel.structure.test.tsx` :: `deletion shows FILE_DELETED_MESSAGE inline`

### REQ-05：文档现时态 SDK 版本与代码一致
- 状态：`active`
- 来源：用户原始指令（2026-12-20 派单 51-D G4-03，依据 r1-audit-G4.md）。
- 原始需求：维护者按 OVERVIEW 核对升级时，现时态 SDK 叙述应与 package.json 实际 pin 一致（0.22.1），历史 changelog 原文保留。
- 验收场景与真实宿主契约：
  1. OVERVIEW 首段 SDK 叙述为 0.22.1；v0.2.4/v0.2.0 历史条目不改。
- 验证级别：`manual-only`
- 自动化验证：无（文档一致性核对；最近实测 2026-12-20 派单 76-C 人工核对 OVERVIEW.md:3 与 package.json devDependency 一致（0.22.1），历史 changelog 保留）。
- 无法自动化的具体原因：文档现时态叙述与历史条目区分属语义核对，非运行时单测可覆盖。

## 非目标与显式取舍

- 纯客户端插件，无服务端进程；提供文件的主机无需额外设置（OVERVIEW 明示）。
- 压缩包/电子书/WMA/3D 模型等无可用操作的格式不接管，交还 Paseo 默认处理。
- 真机独有解码/预览体验依设备而异，部分格式尚未逐项实机验证（REQ-01/03 hybrid）。
- 本次 51-D 仅推 dev，不发版、不改版本号、不动 main、不打 tag、不安装/重载插件或重启 Paseo。

## 需求变更记录

- `2026-12-20`：派单 76-C（四机升级 Paseo 0.22.1 后 SDK 对齐，仅推 dev 不发版）：devDependency `@getpaseo/plugin` 0.22.0 → 0.22.1，lock 同步（未引入 zod-aot）；OVERVIEW.md:3 现时态 SDK 叙述同步 0.22.1，OVERVIEW Unreleased 追加 76-C 条目；REQ-05 现时态口径同步 0.22.1，REQ-01 最近实测加注 0.22.1 复核（历史 changelog 原文保留）。真实 0.22.1 宿主只读核验：21/21 锚点 PASS（含三条 playAudio 错误文案、createPlayAudio、PluginFileDeletedError）；SDK client/contracts.d.ts 与 server/lifecycle.d.ts 与 0.22.0 字节级一致。运行时零改动，测试绑定不变。
- `2026-12-20`：派单 51-D 根治 r1-audit-G4 一项 —— REQ-05（G4-03 OVERVIEW.md:3 现时态 SDK 叙述对齐 0.22.0，保留历史 changelog）。同步建立本需求档案（Dimension 0）。
- `2026-12-20`：首次建立 REQUIREMENTS.md，依据 OVERVIEW.md 与 r1-audit-G4.md 忠实还原 REQ-01–04 原始需求并绑定既有通过测试（历史还原条目显式标注待用户核对）。
