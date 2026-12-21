# 文件打开与试听

在文件面板中为视频、PDF、图片与 Office 类文档提供应用内预览，为常见音频提供应用内试听，并在 iOS 上通过系统分享“使用其他应用打开”。文件经已有连接传到本机缓存，无需公开下载地址。这是纯客户端插件：Paseo 只加载 `index.client.tsx`，不会为它启动服务端进程，提供文件的主机不需要任何额外设置。需要 Paseo 0.22.0 及以上（清单要求 `>=0.22.0`；SDK 对齐 `0.22.2`）。

WAV、MP3、M4A、AAC、FLAC、AIFF、OGG、OPUS 可选择“在 Paseo 内试听”，应用内直听上限 10 MB（超过时提示使用“其他应用打开”，避免把大文件整体经中继搬运并以 base64 驻留内存），实际播放取决于设备解码能力。音频输出在开始播放时才绑定，打开文件不会占用音频设备。网页端的浏览器要求播放由用户点击触发；若浏览器拒绝了播放，面板会提示再点一次。设备无法解码时会提示改用其他应用打开。

网页端/桌面端不超过 20 MB（含）的 PDF 在打开面板时直接用 `useFileUrl(file)` + 官方 `<Loading />` + `<DocumentFrame />` 渲染，不需要额外点一次“在 Paseo 内预览”。超过 20 MB 的 PDF 首屏绝不自动加载（不触发 `useFileUrl`、不消耗中继流量）：面板显示文件名、格式化大小与体积说明，点击“加载 PDF 预览”后才开始加载，顶部提供“关闭预览”退回待加载状态；切换文件、磁盘变更或删除都会重置这次手动批准。原生客户端的视频、超过上限的音频和 Office 类文档仍保持点击后按需加载，不提前消耗中继流量。文件大小统一按 B / KB / MB 显示。

文件在磁盘上变化时，只有已打开或正在加载的预览会被收起；正在进行的试听或系统分享不会被无关的保存打断。文件被删除或移动时，面板收起旧预览并提示“文件已被删除或移动”，不会留下失效的画面。

原生客户端（iOS、Android 等）可为 PDF、视频及 HEIC、TIFF、PSD 等图片选择“在 Paseo 内预览”，Office 类文档提供“尝试在 Paseo 内预览”，不保证每种文档都能显示。网页端（浏览器中的 Paseo）的文档框架只会初始化 PDF，因此只提供 PDF 预览按钮；视频、图片与 Office 文档请从文件菜单下载后用本机应用打开。面板内容较长时可滚动。

文件面板只接管在当前平台确实能预览或试听的格式：网页端为常见音频与 PDF；原生客户端为常见音频、视频、PDF、Office 类文档及 HEIC、HEIF、TIFF、PSD 图片。清单底线 `>=0.22.0` 起宿主必供试听能力（`playAudio`），音频格式始终接管；旧版客户端的能力探测垫片已随底线升级移除。压缩包（zip、7z、rar、tar、gz）、电子书（epub、mobi）、WMA 以及 3D 模型与不透明二进制（blend、glb、gltf、stl、bin）在面板内没有任何可用操作，因此不再接管，这些文件交由 Paseo 自身的默认方式处理。

原生 iOS 0.14.0 上的 MP4 预览已由用户实机确认画面、播放控件及播放正常。PDF、其他编码/格式以及网页端行为尚未逐项实机验证；不兼容时仍可外部打开。Windows 默认程序打开插件保持独立。

## v0.2.9（2026-12-21）

- 派单 120-D（0.22.2 先红后绿根治，仅推 dev 不发版）：
  - `G3-MFO-01`（必修）：`package.json` 的 `@getpaseo/plugin` 精确升至 `0.22.2` 并同步 `package-lock.json`；`requirements.paseo` 保持 `>=0.22.0`；同步更新 `OVERVIEW.md`、`REQUIREMENTS.md`（`REQ-05`）与 `tests/ui-e2e/{host-dom.tsx,fixture.tsx,verify-ui.mjs}` 版本注释及共享门禁母版（`check-docs.mjs`、`check-log-sanitize.mjs`）；同步 `ui-doubles.tsx` 补齐 SDK `0.22.2` 新增 `SidebarFooterIcon` 导出。
  - `G3-MFO-02`（建议）：`client/panel-operations.ts` 与 `client/file-panel.tsx` 维护与当前 `file` 绑定的删除态标志（`handleDeleted()` 置位、`reset()`/`handleChanged()` 清除，`WebPdfPreview` 收到 `PluginFileDeletedError` 同步触发）；Web PDF 删除后小/大分支均彻底收起 220px 边框占位框与「加载 PDF 预览」「关闭预览」按钮，仅留文件名、元信息与单一中文内联提示。
  - `G3-MFO-03`（建议）：`client/panel-operations.ts` 在 `readBytes()` 前补充 `Number.isFinite(file.size)` 与非负检查，并在 `readBytes()` 返回后立即复核 `bytes.byteLength > AUDIO_PREVIEW_LIMIT_BYTES`，杜绝 `size` 滞后/文件增大绕过 10 MB 试听上限。
  - `G3-MFO-04`（可选）：`shared/file-actions.ts` 新增 `sanitizeUiErrorMessage`（单行压缩、脱敏 URL 凭据/查询串与常见令牌前缀/敏感键值、限长 300 字符），统一收口 `WebPdfPreview`、`playbackErrorMessage` 未知错误与 `panel-operations.ts` 非音频错误出口。
  - `G3-MFO-05`（旧宿主兼容精简）：`index.client.tsx` 移除过时 `>=0.21.5`/`>=0.21.2` 版本锚点注释。

## v0.2.8（2026-12-20）

- 派单 99-Master（R31）：宿主底线 `>=0.21.5` → `>=0.22.0`（paseo-plugin.json 与 OVERVIEW 现时态同步，历史条目原文保留）；同步共享母版门禁 G1-11（release.mjs 在 build:check 后强制 check-host-compile.mjs --managed-install，非零退出阻断发版）与 G1-12（check-log-sanitize.mjs 扫描扩展至 process.stdout/stderr.write）。仅推 dev 不发版，插件运行时零改动。
- 派单 82-B2（R26 G7+G9）：新增真实浏览器 UI 交互 E2E 门禁 `verify:ui` 并串入 `npm test`（`tests/ui-e2e/`）。仅 devDependencies 添加 `playwright-core` + `react-dom`（安装跳过浏览器下载，回退系统 Microsoft Edge 无头，`CA_BROWSER_CHANNEL` 可覆盖），运行时零依赖污染。在忠实 Paseo 0.22.1 `PluginFilePanelHost` 有界壳体（`flex:1,minHeight:0`，经真实宿主 web bundle 核验）中渲染生产 `FilePanel`，桌面宽屏与 420px 窄分屏双视口：20MB+1B PDF 首屏零 `useFileUrl`、真实点击加载后 iframe 像素高度 ≥220、关闭回门限、换文件/磁盘变更重置批准、删除单条中文内联提示且旧预览收起、音频真实点击试听（base64/MIME 正确）、播放错误中文映射像素可见、试听中分享不被锁，12 项真实点击与像素断言检查。REQUIREMENTS.md REQ-01/02/03/04 同步补齐真实浏览器绑定；REQ-03 以诚实字面日期 2026-12-20 补齐最近实测（iOS 真机 MP4/HEIC/PDF 逐项走查待用户真机确认，不编造历史日期）。
- Dispatch 65-E (C1/C2/C6): synced check-docs / check-log-sanitize gates and the precise check-requirements skip-detection; configured paseoGates.sanitizers; added the missing v0.2.7 version note below (C1 drift fix).
- 派单 76-C：SDK 对齐 Paseo `0.22.1`（devDependency `@getpaseo/plugin` 对齐 `0.22.1`，由 0.22.0 升级，lock 同步，未引入 `zod-aot`），运行时零改动；清单要求保持 `>=0.21.5`。真实 `0.22.1` 宿主只读核验：21/21 锚点 PASS（含三条 playAudio 错误文案、`createPlayAudio` 实现锚点与 `PluginFileDeletedError`）；SDK `client/contracts.d.ts` 与 `server/lifecycle.d.ts` 与 0.22.0 字节级一致。OVERVIEW 现时态 SDK 叙述同步 `0.22.1`（REQ-05）。

## v0.2.7 变化

- 派单 51-D G4-03：现时态 SDK 叙述对齐 `0.22.0`；SDK pin `0.22.0`。
- 派单 34-S5 托管安装门禁 + 派单 53 check-requirements/精确 ASAR pickle 门禁同步。

## v0.2.4 变化

- 修复切换文件后的忙碌锁竞态：被取代的旧操作结束时不再删除同类型新操作的忙碌标记（取代方已清理过锁），新文件试听期间预览与再次试听仍被互斥阻塞，分享或磁盘变更触发的忙碌重算也不会误解锁；补跨取代互斥回归测试。
- 移除仅测试调用的 `dropChangedPreview` 死路径，对应测试迁到生产路径 `handleChanged` 直接验证。
- 文档修正：SDK 叙述对齐 `0.21.4`。清单要求保持 `>=0.21.2`（全部所用 API 在 0.21.2 可用，`theme.fontSize` 已有数值回退）。

## v0.2.0 变化

- 合入 `dev` 已有的 4 个门禁提交，升级 `@getpaseo/plugin` 到 `0.21.3`，清单要求升为 `>=0.21.2`。
- `file.watch` 区分 `deleted` 与 `changed`：删除时收起预览并提示“文件已被删除或移动”；变更时只收起已打开/加载中的预览，不再自增破坏正在进行的试听或分享。
- `toBase64` 优先使用原生 `Uint8Array.prototype.toBase64`，其次分块 `btoa`，保留纯 JS 查表兜底；补等价性测试。应用内直听上限调整为 10 MB，文件大小统一按 B / KB / MB 格式化。
- 试听与“其他应用打开”按操作独立串行与忙碌状态，试听期间仍可使用系统分享。
- 文件面板补 `minWidth: 420`，字号接入 `theme.fontSize`（`lg`/`base`/`sm` 带数值回退），次要文案改用 `foregroundMuted`，加载态使用官方 `<Loading />`；删除提示当时走 `useToast()`（v0.2.0 行为，自 v0.2.4 起已改为面板内联提示“文件已被删除或移动”，不再弹 toast）。
- 网页端/桌面端 PDF 直接渲染；移动端视频、大音频与 Office 保持点击按需加载。清理无效平台字面量，统一文件导入风格。
