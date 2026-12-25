# 文件打开与试听

在文件面板中为视频、PDF、图片与 Office 类文档提供应用内预览，为常见音频提供应用内试听，并在 iOS 上通过系统分享“使用其他应用打开”。文件经已有连接传到本机缓存，无需公开下载地址。这是纯客户端插件：Paseo 只加载 `index.client.tsx`，不会为它启动服务端进程，提供文件的主机不需要任何额外设置。需要 Paseo 0.22.4 及以上（清单要求 `>=0.22.4`，舰队统一底线；SDK 对齐 `0.22.4`，精确版本固定）。

WAV、MP3、M4A、AAC、FLAC、AIFF、OGG、OPUS 可选择“在 Paseo 内试听”，应用内直听上限 10 MB（超过时提示使用“其他应用打开”，避免把大文件整体经中继搬运并以 base64 驻留内存），实际播放取决于设备解码能力。音频输出在开始播放时才绑定，打开文件不会占用音频设备。网页端的浏览器要求播放由用户点击触发；若浏览器拒绝了播放，面板会提示再点一次。设备无法解码时会提示改用其他应用打开。

网页端/桌面端不超过 20 MB（含）的 PDF 在打开面板时由插件自控的预览控制器直接解析 `file.url()`，用官方 `<Loading />` + `<DocumentFrame />` 渲染，不需要额外点一次“在 Paseo 内预览”；所有网页端 PDF（自动预览与手动批准）都由插件自己监听变更，不再挂载会在 `changed` 时抢先重读的宿主 `useFileUrl`。超过 20 MB 的 PDF 首屏绝不自动加载（零 `file.url()` 读取、不消耗中继流量）：面板显示文件名、格式化大小与体积说明，点击“加载 PDF 预览”后才读取一次，顶部提供“关闭预览”退回待加载状态；切换文件、磁盘变更或删除都会重置这次手动批准。**R108 / M1 跨门限保护**：插件在自己的 `file.watch` 回调中先读取公开的宿主最新 `file.size`（真实 0.22.4 `FileHandle.receive` 在通知 watcher 之前先更新 stat），若文件被外部写大超过 20 MB（或大小未知/非法），不触发任何新的 `file.url()` 读取，立即收起旧预览并回到确认界面，只有用户再次确认才加载；读取在途时文件变大，迟到结果一律丢弃并停留门限；连续快速变化只接受最新一次读取；文件随后又被截断回 ≤20 MB 时按小文件重新自动预览，不沿用任何超限旧画面。原生客户端的视频与 Office 类文档仍保持点击后按需加载，不提前消耗中继流量。**超过 10 MB 上限的音频不属于按需加载**：点击试听时在读取前就直接拒绝，提示改用“其他应用打开”，从不加载字节（`readBytes()` 返回后还会复核实际 `byteLength`，防缓存 `size` 滞后或文件增大绕过上限）。文件大小统一按 B / KB / MB 显示。

文件在磁盘上变化时，正在进行的试听或系统分享不会被无关的保存打断。预览的处置：**≤20 MB 自动加载的网页端 PDF 由插件自控控制器原位刷新**，每次保存先核对最新公开 `file.size` 仍 ≤20 MB 才调用 `file.url()`，新 revision 生成的新对象 URL 替换旧 URL 并释放旧 URL，刷新期间保留当前预览直到最新结果到达；若最新大小已超限或非法，则零新增读取、立即收起旧画面并退回确认门限，只有用户确认后才读取。**已手动批准的大 PDF 与原生客户端预览**遇到保存、切换、关闭或删除都会同步撤销批准并收起已打开或正在加载的画面（在途 URL 迟到结果被丢弃，不触发新读取）；已批准的大文件之后若被截断回 ≤20 MB，原批准已撤销，按小文件策略重新自动预览。文件被删除或移动时，面板收起旧预览并提示“文件已被删除或移动”，不会留下失效的画面。

读取失败时面板只显示友好中文提示：权限不足、文件被其他程序占用、文件不存在或已移动、传输中被修改、读取超时等常见情况都有对应的中文说明；其他未知错误会经共享私有文本脱敏模块 `shared/private-text-redaction.ts` 去掉私有绝对路径（含空格、撇号、`Program Files (x86)`、中文目录）、凭据（含引号/JSON 键值与 `PGPASSWORD=…` 等前缀键名）与普通邮箱（含带 `+` 标签、URL 内嵌及跨限长截断边界的地址，统一显示 `[邮箱已隐藏]`，URL userinfo 凭据仍显示 `[redacted]`）后再限长显示，并以“操作失败”开头，不会把英文原文、完整私有路径或邮箱地址直接展示出来。现行脱敏按收紧后的母版执行：229-1 U1/U2 起 `icon@2x.webp`、`sprite@3x.png`、`assets/icon@2x.png` 等资源倍率整段遮为 `[邮箱已隐藏]`，仅结构安全的 P2 精确 semver 包坐标（如 `left-pad@1.3.0-rc`、`mypkg@1.2.3-rc.1`）保持可读；不会为旧验收文字放宽遮罩。

原生客户端（iOS、Android 等）可为 PDF、视频及 HEIC、TIFF、PSD 等图片选择“在 Paseo 内预览”，Office 类文档提供“尝试在 Paseo 内预览”，不保证每种文档都能显示。网页端（浏览器中的 Paseo）的文档框架只会初始化 PDF，因此只提供 PDF 预览按钮；视频、图片与 Office 文档请从文件菜单下载后用本机应用打开。面板内容较长时可滚动。

文件面板只接管在当前平台确实能预览或试听的格式：网页端为常见音频与 PDF；原生客户端为常见音频、视频、PDF、Office 类文档及 HEIC、HEIF、TIFF、PSD 图片。清单底线 `>=0.22.4` 起宿主必供试听能力（`playAudio`），音频格式始终接管；旧版客户端的能力探测垫片已随底线升级移除。压缩包（zip、7z、rar、tar、gz）、电子书（epub、mobi）、WMA 以及 3D 模型与不透明二进制（blend、glb、gltf、stl、bin）在面板内没有任何可用操作，因此不再接管，这些文件交由 Paseo 自身的默认方式处理。

原生 iOS 0.14.0 上的 MP4 预览已由用户实机确认画面、播放控件及播放正常。PDF、其他编码/格式以及网页端行为尚未逐项实机验证；不兼容时仍可外部打开。Windows 默认程序打开插件保持独立。

### v0.2.12（2026-12-25）

- **派单 240-P / R108（目标版本 v0.2.12；仅提交推送 `fix/r108-pdf`，不打 tag、不发版、不重载线上插件）**
  - **M1 网页端 PDF 跨门限零预读**：先核实已安装真实 Paseo 0.22.4 源码——`app.asar` 顶层包为 `@getpaseo/desktop@0.22.4`，其中 `node_modules/@getpaseo/plugin/dist/client/file.js` 与仓库锁定的 SDK 产物 SHA-256 完全一致；渲染端 `app-dist/_expo/static/js/web/pane-*.js` 的 `FileHandle`（模块 6176）将 `file.size` 定义为读取 `this.stat?.size` 的 getter，`receive(next)` 先执行 `this.stat = next`，再 `setSnapshot`（通知 React 外部 store），最后 `notifyChange → emit({type:"changed"})`；SDK `useFileUrl`（模块 2188）的 watcher 在 `changed` 时同步调用 `load() → file.url() → readContents() → session.read`，早于父面板的 React 撤权/卸载，旧自动路径会整文件重读已超限文件。修复新增 `client/web-pdf-preview.ts` 的 `WebPdfController`，并改造 `client/file-panel.tsx`：所有网页端 PDF（≤20 MB 自动与 >20 MB 手动批准）统一由插件自控，只用公开 `file.size` / `file.watch` / `file.url()`，完全不挂宿主 `useFileUrl`。每次 `changed` 在自己的 watcher 内先读宿主已更新的最新 `file.size`：超限/未知/非法时零新增 `file.url()` 读取、立即收起旧 iframe 回确认界面，只有用户点击“加载 PDF 预览”才读一次；连续快速变化以 generation 只接受最新读取，旧成功/失败均丢弃；超限后又截断回 ≤20 MB 时恢复正常自动预览；读取在途变大、切换文件、关闭、卸载后的迟到结果全部丢弃；用户已批准加载后再次变化一律撤权回门限且不再读取。`shared/file-actions.ts` 的门限函数语义不变，仅补现行说明。
  - **M4 保真测试替身**：`tests/ui-e2e/host-dom.tsx` 的 `DocumentFrame` 改为真实异步 `fetch(blob)` 后按响应 `Content-Type` 决定 `sandbox`（`application/pdf` 无 sandbox 属性，其余为空 `sandbox=""`），读取完成前不渲染 iframe；`tests/ui-e2e/fixture.tsx` 的 `file.size`/`modifiedAt`/`mimeType` 改为实时 getter，`emitChanged(path,nextSize?)`/`changeFile(path,bytes?,nextSize?)` 在通知 watcher 之前更新宿主 stat 并推进 revision；`scripts/ui-structure/client-mock.tsx` 的 `useFileText/useFileBytes/useFileUrl` 改为真实的异步 effect 读取、`{file,read,state}` 渲染键控、`changed` 重读与 `deleted` 删除错误语义。新增 `tests/web-pdf-preview.test.mjs` 9 条确定性控制器回归、`tests/ui-structure/file-panel.structure.test.tsx` 卸载迟到结果回归及 `tests/ui-e2e/verify-ui.mjs` 7 条真实无头浏览器回归（桌面宽屏与 390 宽移动端跨门限断言新增 `file.url()` 次数为 0、确认后才读一次、批准后再变零读取、缩小恢复、连续超限/缩小快速变化、读取中途变大、切换迟到、文档框架沙箱）。红基线（旧实现+已保真替身）：R108 M1 浏览器 6 项中 5 红 1 绿（桌面/390 跨门限各多读 1 次、缩小路径跨门限读 1 次、连续变化读 3 次而非仅中间小版本 1 次、在途变大又发起第 2 次读取；切换迟到项旧宿主 hook 的卸载守卫原本已绿）；修后控制器单测 9/9、UI 结构 10/10、`verify:ui` 35/35 后补充沙箱项共 36/36 通过。
  - **M3 脱敏与版本文档纠偏（只改文档/测试标题与版本元数据，不放宽脱敏）**：`shared/private-text-redaction.ts` 零改动；`REQUIREMENTS.md` 顶栏、REQ-01、REQ-05、REQ-07、REQ-08 中被取代的旧脱敏结果/旧版本叙述逐处标明“历史原文已被取代”并补现行口径，新增 REQ-11；`OVERVIEW.md` 更新现行行为段与本版本说明。现行母版仍为 R76 终审版（SHA-256 `8d87cd8229261e8ac6f418ca1302c677956d0cc1e108b0af4896ad2806face6a`，140098 字节），共享向量 560 条（`dcb110af…`）；229-1 U1/U2 下资源倍率 `icon@2x.webp`/`sprite@3x.png`/`assets/icon@2x.png` 与 `clip@2x.mov` 整段遮为 `[邮箱已隐藏]`，`alice@example.网站优化` 整封遮蔽且不再保留“优化”尾缀，只有结构安全的 P2 精确 semver 包坐标（如 `left-pad@1.3.0-rc`、`mypkg@1.2.3-rc.1`）保持可读；旧断言零放宽，`tests/fix218a-redaction.test.mjs` 两条过时标题同步为现行为（断言本身前批已收紧，本次未改期望）。`package.json`/`package-lock.json` 版本 `0.2.12`，`paseo-plugin.json` 描述 `v0.2.12`；SDK 仍精确 `0.22.4`、清单底线仍 `>=0.22.4`。

### v0.2.11（2026-12-25）

> 【历史版本说明】以下 v0.2.11 各条是发布前的开发记录，原文保留；其中“版本保持 `0.2.10` / 仅推 `origin/dev` / 未发版”等时态已被发布提交 `a545cbf`（v0.2.11）及现时态 v0.2.12 取代，不再代表当前版本或现行验收；现行说明见上方 v0.2.12。

- **派单 258-B（R76 终审共享脱敏母版同步；仅推 `origin/dev`，版本保持 `0.2.10`）**：仅对 `paseo-mobile-file-open` 执行 `node scripts/sync-gates.mjs --apply --repos` 同步终审母版 `shared/private-text-redaction.ts`（SHA-256 `8d87cd8229261e8ac6f418ca1302c677956d0cc1e108b0af4896ad2806face6a`，140098 字节），向量夹具 `tests/path-redaction-vectors.json` 保持 560 条、SHA-256 `dcb110af…` 不变；终审母版修复 PIR JSON 转义 Windows 路径与 CCE `PGPASSWORD=` 截断两处回归。本仓仅共享模块变更（`+1429/-138`），生产代码与测试零改动，`typecheck`、`build:check`、定向脱敏/向量测试与三项静态门禁均通过。

- 派单 228-B 阶段二（提交并推送 `origin dev`，版本保持 `0.2.10`、SDK `0.22.4`，不改 main/tag/不发版/不重载插件）：仅对三仓执行 `node scripts/sync-gates.mjs --apply --repos archived-session-cleanup,ctrl-click-explorer,paseo-mobile-file-open` 同步 228-M 定稿母版 `shared/private-text-redaction.ts`（SHA-256 `13a1fb26…`，新增长度线性的 PEM 私钥整块脱敏与未闭合截断 fail-closed）与 `tests/path-redaction-vectors.json`（SHA-256 `a494b1f3…`，487 条 = 既有 475 保留 + 12 条 `d228m-*` 多行短末行/RSA CRLF/EC/DSA/OPENSSH/ENCRYPTED armor/PGP 私钥块、JSON 转义、未闭合截断及 CERTIFICATE/PUBLIC 负对照）；MFO 未携带 `local-daemon-connection.ts`，ASC-2 SDK 日志修复不涉及本仓。新增 `tests/fix228b-stage2-redaction.test.mjs`：合成假 PEM（解码仅说明 NOT a real private key）经 `sanitizeUiErrorMessage` 与 `playbackErrorMessage` 两生产漏斗连头/体/短末行/尾整体替换为单个 `[redacted]`、幂等且无残片；截断未闭合 OPENSSH 头 fail-closed；公开 CERTIFICATE/PUBLIC 材料保留可读。既有 475 计数断言按新契约更新为 487 并追加代表性 `d228m-*` ID；`tests/path-redaction-vectors.test.mjs` 对 `d228m-*` 适配本仓漏斗先折叠换行为单行空格的表示差异（`mustNotContain` 仍对生产原始输出逐字检查，未削弱），对 390 字保存型公钥负控在 300 字历史上限下断言两完整块可读、第三块以标准 `…` 截断且零凭据占位。全套门禁（含全量 `npm test`）与证据 `artifacts/self-check-204/fix-228b/stage2/` 见交付回报（不入 Git）。

- 派单 228-B 阶段一（仅改工作树，不提交/不推送/不发版/不改版本号/main/tag/母版与向量夹具，版本保持 `0.2.10`、SDK `0.22.4`）：**MFO-1** `shared/file-actions.ts` 补齐真实 libuv/POSIX 可读路径文件系统 errno 的显式白名单（保留 9 个专门中文映射与既有 27 个通用项，新增 `ESTALE` `EREMOTEIO` `ENOMEDIUM` `EMEDIUMTYPE` `ENXIO` `ENODATA` `ENOBUFS` `EWOULDBLOCK` `EMLINK` `ENOLCK` `ENOLINK` `EMULTIHOP` `EREMOTE` `ETXTBSY` `EBADMSG` `EUCLEAN` `ERANGE` `ENOTTY` `EILSEQ` `EPROTO` `EDEADLOCK`），不回退宽正则，`ERROR:`/`AUDIO_ERROR:`/`EVENT:`/`EXCEPTION:`/`EZZZ:` 等标签仍保留原因；新增从 `Error.code` 辅助识别同一白名单/`UNKNOWN` 成员，消息正文的 errno 前缀仍优先；`playbackErrorMessage` 保留 `EncodingError` 优先且把原始错误交给展示漏斗，因此无路径消息即使含 `decode` 词，只要带真实 fs errno/白名单 `Error.code` 仍归读取失败中文而不误报设备解码失败；同步 `tests/path-redaction-vectors.test.mjs` 本地镜像（不改母版/向量 JSON），新增 `tests/fix228b-mfo-errno.test.mjs` 5 条两漏斗全矩阵回归，旧代码 3 红/2 绿 → 修后全绿，既有 994 条相关断言保持通过。证据 `artifacts/self-check-204/fix-228b/mfo/`（不入 Git）。

- 派单 224-B 阶段二（仅推 `origin dev`，版本保持 `0.2.10`）：精准执行 `sync-gates.mjs --apply --repos archived-session-cleanup,ctrl-click-explorer,paseo-mobile-file-open` 同步 224-M 定稿母版 `shared/private-text-redaction.ts`（SHA-256 `615c3d…`）与 475 条共享向量 `tests/path-redaction-vectors.json`（SHA-256 `728c35…`，新增 31 条 `d224-*` 混合文字 IDN/punycode、版本前缀域名、com1 类末标签整封遮蔽与非邮箱预发布版本保留）；生产代码零改动，MFO 展示/试听漏斗逐条通过全部 475 条向量，确认收紧为整封遮蔽邮箱且正常预发布版本/资源文本未被误伤；唯一旧断言漂移为 `tests/fix218a-redaction.test.mjs` 夹具计数 444→475，已更新标题/计数并追加代表性 `d224-*` ID 断言，其余 220-M/218-B/215-B 回归零改动全绿。证据 `artifacts/self-check-204/fix-224b/paseo-mobile-file-open/stage2-*.log`（不入 Git）。
- 派单 224-B 阶段一（仅改工作树，不提交/不推送，版本保持 `0.2.10`）：**MFO-01** 网页端手动批准的大 PDF 改用 `ManualWebPdfPreview` 一次性 `file.url()` 获取，不再挂载宿主 `useFileUrl`（其 watcher 会在 `changed` 时先于 React 提交自动重读整文件）；父面板批准状态携带可同步撤销令牌，`changed`/删除/切换/关闭即置 revoked 并卸载，迟到 URL 结果丢弃，真实浏览器断言 changed 后零新增 `file.url()`、iframe 收起回门限；≤20 MB 自动路径继续由宿主 `useFileUrl` 原位刷新。**MFO-02** `shared/file-actions.ts` 文件系统分类改用显式 errno 白名单（9 项专门中文映射 + 其余真实 fs errno 通用读取失败）与字面 `UNKNOWN`，不再把 `ERROR:`/`AUDIO_ERROR:`/`EVENT:` 等全大写标签误判为 errno；`playbackErrorMessage` 优先 `EncodingError` 后再按真实 fs 码/路径判断，保留文件名含 decode 的 EACCES 回归。**MFO-03** `PanelState` 新增 `previewOwner`，原生预览 URL 只在 owner 等于当前文件句柄时渲染，宿主 retarget 首帧即不显示旧预览的关闭/分享控件或旧内容。**MFO-04** 浏览器夹具 `FileRecord` 增 revision/urlRevision/releasedUrls，`changed` 递增 revision，下一次 `file.url()` 释放旧 blob URL 并按新字节生成新 URL；真实浏览器新增小 PDF 自动预览原位刷新正向断言（新 iframe 内容含新版本标记、旧 URL 被 `revokeObjectURL`）。证据 `artifacts/self-check-204/fix-224b/paseo-mobile-file-open/`（不入 Git）。
- 派单 220-A 阶段二（仅推 `origin dev` 不发版，版本保持 `0.2.10`）：经 `sync-gates --apply --repos paseo-mobile-file-open` 同步 220-M 共享脱敏母版 `shared/private-text-redaction.ts`（SHA-256 `f165b1e5…`）与 444 条向量（`tests/path-redaction-vectors.json`，SHA-256 `a711ddcb…`）；`tests/fix218a-redaction.test.mjs` 既有脱敏测试补 220-M 回归，经真实显示漏斗 `sanitizeUiErrorMessage` 与试听未知兜底 `playbackErrorMessage` 覆盖 `"alice@example.com"@example.org`、`user@[192.168.1.1]`、`alice@example.网站优化`（保留“优化”）、`alice@example.mov`（整封）、`clip@2x.mov`（原样可读），逐项断言精确输出与幂等，旧 217-M 副本先红后同步转绿；当前向量夹具计数/标题更新 444（历史 218-A 的 353/215-A 的 292 记录保留）。证据 `artifacts/self-check-204/fix-220a/stage2/`（不入 Git）。


- 派单 207-D（MFO-01 必修缺陷根治 + MFO-02 SDK/底线对齐；仅推 dev，版本号保持 `0.2.10`，不发版、不改 tag）：
  - `MFO-01`：`shared/file-actions.ts` 的 `DISPLAY_REDACTION` 显式启用 `redactEmails: true`，邮箱占位 `[邮箱已隐藏]`。生产显示漏斗 `sanitizeUiErrorMessage`、试听未知错误兜底 `playbackErrorMessage`、以及面板 preview/share/audio 真实出口现统一遮蔽普通邮箱（含带 `+` 标签本地部如 `alice+tag@example.com`、URL 路径内嵌地址、`AudioContext unavailable: …` 前缀未知兜底）；保留既有路径 `[路径已隐藏]`、凭据 `[redacted]`、先脱敏后 300 字上限截断与幂等，正常 URL/MIME/插件中文不误伤。`REQUIREMENTS.md` REQ-01 纠正「邮箱默认关」旧口径为 SELF-CHECK 规则 4「普通邮箱一律遮蔽」并新增验收 4 与测试绑定；新增生产漏斗单测、真实面板出口单测、`verify:ui` 真实浏览器试听与 web PDF 未知错误像素/零泄漏回归；共享向量夹具保持与母版逐字节一致，向量测试仅对 `email-default-kept` 按本仓显示漏斗口径覆盖期望。
  - `MFO-02`：`package.json` 的 `@getpaseo/plugin` 由精确 `0.22.3` 升 `0.22.4`，`package-lock.json` 重生成、`node_modules` 对齐 0.22.4；`paseo-plugin.json` 的 `requirements.paseo` 由 `>=0.22.2` 抬至 `>=0.22.4`；`sync-gates --apply --repos paseo-mobile-file-open` 同步门禁母版（`scripts/check-host-compile.mjs`、`scripts/check-docs.mjs`）。OVERVIEW/REQUIREMENTS 现时态 SDK 与底线、`index.client.tsx`/`shared/file-actions.ts` 及 UI 测试夹具的过期版本注释同步到 0.22.4；版本号保持 `0.2.10`，历史条目保留。

- 派单 215-A（阶段二收敛根治，仅推 dev 不发版、版本号保持 `0.2.10`）：同步 213-M 共享母版与 292 条向量；显示漏斗对句末 `.`/`-`/省略点、Markdown/反引号/中文紧邻/长本地部/长域名标签/数字域邮箱整句整封遮为 `[邮箱已隐藏]`（保留外部标点、幂等、先遮后 300 截断零残片），`icon@2x.webp`/`left-pad@1.3.0-rc` 等资产倍率与版本坐标不误伤。
- 派单 218-A（阶段二终轮收敛根治，仅推 dev 不发版、版本号保持 `0.2.10`，证据 `artifacts/self-check-204/fix-218a/` 不入 Git）：
  - 同步 217-M 共享脱敏母版 `shared/private-text-redaction.ts` 与 353 条向量（`tests/path-redaction-vectors.json`）；显示漏斗与 `playbackErrorMessage` 未知兜底对连字符后缀（`alice@example.com-please`/`-oncall`/`-2fa`/`--retry`）、ASCII 二级域+IDN TLD（`alice@example.中国`、`alice@sub.例子.公司`）、CJK 紧邻、RFC 5322 atext 标点（`alice&bob@example.com` 等）与引号本地部（`"alice ops"@example.com`）整封遮蔽并保留外部标点/后缀、幂等、300 字截断零残片，`icon@2x.webp`/`left-pad@1.3.0-rc` 不误伤；新增 `tests/fix218a-redaction.test.mjs` 3 条。
  - **MFO-Z2-01**：`client/panel-operations.ts` 维护与 `view.set` 同步更新的权威内存快照，`handleChanged` 能识别已排队/已显示预览并同步递增 `serials.preview`、显式写入 `previewUrl:null`；磁盘变更与刚完成的预览同批竞态下旧帧不再残留，新增 `tests/panel-operations.test.mjs` 两条延迟 React 提交最坏时序回归（旧代码红 → 修复后绿）。
  - **MFO-Z2-03**：`tests/ui-e2e/host-dom.tsx` 的 `useFileUrl` 对齐已安装 `@getpaseo/plugin@0.22.4/dist/client/file.js` 的 `{file,read,state}` 渲染期键控与删除 `generation += 1` 守卫；真实浏览器 `verify:ui` 新增切换文件同帧 loading（面板级 + URL 探针首个渲染帧）与删除 vs 在途 URL 迟到成功不覆盖 `PluginFileDeletedError` 回归（旧替身红 → 修复后 24/24 绿）。
  - **MFO-Z2-02**：本 OVERVIEW 将 215-A 从已发布 v0.2.10 历史移回 Unreleased、恢复 v0.2.10 原文；`REQUIREMENTS.md` 合并 207-D 条目断行并新增 REQ-06 与测试绑定。
## v0.2.10（2026-12-23）

- 派单 152-A（SDK 精确对齐 Paseo 0.22.3，仅推 dev 不发版、不改版本号/tag）：`@getpaseo/plugin` 由精确 `0.22.2` 升精确 `0.22.3` 并同步 `package-lock.json`；`requirements.paseo` 保持 `>=0.22.2`（无新接口依赖，0.22.2→0.22.3 的 plugin/client/protocol/relay 包除各自 package.json 外逐字节相同）。OVERVIEW 现时态 SDK 叙述同步 0.22.3，历史条目保留；未改业务代码/版本号/母版。
- 派单 149（共享脱敏母版定稿同步，仅推 dev 不发版）：经 `sync-gates --apply --repos paseo-mobile-file-open` 同步 `shared/private-text-redaction.ts`，定稿母版 SHA-256 `58e29410020bb707c3520ad3de4133b705f53e6b9eb8b01a5d458bf0d485d653`；新增导出 `isSensitiveKeyName`、中文凭据标签（密码/口令/密钥/令牌）与 `credential`/`credentials` 敏感词尾规则；只同步共享产物，无本仓业务代码改动。 文件面板提示与错误映射不变，全量门禁通过（typecheck/build:check/npm test/check-requirements/check-docs/check-log-sanitize/sync-gates --check）。
- 派单 144（MFO-Z2-01/02 根治＋接入共享私有文本脱敏，仅推 dev 不发版、不改版本号、不打 tag）：
  - 新增 `shared/private-text-redaction.ts`（sync-gates 母版同步，唯一路径/凭据/邮箱规则来源）。`shared/file-actions.ts` 删除自带路径与凭据正则：`sanitizeUiErrorMessage` 保留宿主文案表、模板锚定、fs 码中文映射、单行/空白压缩、`操作失败：` 前缀、300 上限与历史占位 `[路径已隐藏]`/`[redacted]`，路径/凭据/URL 查询串脱敏与先脱敏后截断委托共享 `redactPrivateText`；`playbackErrorMessage` 的 `/decode/i` 防误判改用共享 `redactPaths` 在原始错误上先行判定。修复撇号/空格/括号路径残片与单双引号/JSON 凭据明文，`PGPASSWORD=…` 等无分隔符前缀键名同样遮罩。
  - 同步 237 条统一向量夹具；向量测试普通项仍走真实显示漏斗（fs 映射项断言精确中文、占位归一），显式 `options` 项直测共享可选模式，长前缀用中性重复词真实跨过 300 字符边界。新增 D144-N 真实出口单测与真实无头浏览器桌面宽屏像素/零泄漏回归（混合 `Program Files (x86)`、`O'Brien` 路径与 `PGPASSWORD=…` 诊断，原因与占位符保留）。先红后绿，证据见 `artifacts/self-check-133/fix-144/`。
- 派单 139 补充（三仓统一路径脱敏验收，仅推 dev 不发版）：20 条合成验收样例入仓作夹具，逐条断言不得含私有路径片段、保留指引正文、幂等，并加长前缀使路径跨越截断边界验证先脱敏后截断。按规则把全角标点（，。；：！？、）设为路径硬边界——路径后的中文指引（如「，请检查权限后重试」）不再被吞。
- 派单 139 返工 R1（仅推 dev 不发版、不改版本号、不打 tag）：
  - `MFO-R47-01 R1`（先红后绿）：修复无引号含空格绝对路径漏遮——主控实测 `C:\Users\bob smith\My Docs\a.txt`、`/home/bob/x y.txt` 等含空格路径在旧扫描器下残留尾段。错误漏斗的无引号路径脱敏改为跨空格延伸：绝对路径起点后，后续段仍像路径（含分隔符/文件名/中文目录名）即一并遮掉，遇普通词/明确分隔符/URL 协议头/行尾停止，宁多遮不漏；Windows 正反斜杠、UNC、file://、POSIX 全覆盖，正常 URL、`and/or`、`audio/mpeg`、插件中文提示不误伤，幂等与先脱敏后截断不变。红 2 用例 → 单测 57/57、真实浏览器 18/18（新增主控原文形状桌面像素断言）。
- 派单 139（R46 终审立项根治，仅推 dev 不发版、不改版本号、不打 tag）：
  - `MFO-R47-01`（必修，先红后绿）：读取失败时面板不再直出英文原文与私有绝对路径。真实 0.22.2 宿主源码核实 daemon 原样透传 Node fs 错误（`getErrorMessage` 返回 `error.message`、`openFileForRead` 为裸 `fs.open`），137-D「EACCES/EBUSY 均归一为 File unavailable.」的声称为失真，已在源码注释与 REQUIREMENTS 纠正。唯一错误漏斗 `sanitizeUiErrorMessage` 根治：① 按 Node fs 错误码分类映射中文（EACCES/EPERM/EBUSY/ENOENT/EMFILE/ENFILE/EIO/EISDIR/ENOTDIR，其余 E*/UNKNOWN 通用中文）；② 宿主固定文案映射补全至 10 串（新增 `File changed during transfer`、`Requested path is not a file`、`File is too large to display`（防御性，当前链路不传 maxBytes）、`Access outside of workspace is not allowed`、`Access to Paseo daemon state is not allowed`、`Transport not connected`，均附宿主源码位置）；③ 传输不完整/请求超时模板串锚定映射；④ 未知错误先去绝对路径（Windows/UNC/file:///POSIX，引号内含空格/中文路径整体脱敏，先脱敏后截断）再加“操作失败：”中文前缀，插件自身中文提示、含 `/` 普通文字、`audio/mpeg`、正常 URL 不误伤；漏斗二次调用幂等，删除路径单一中文提示语义不变，`/decode/i` 宽匹配不再抢先命中文件名含 decode 的 fs 错误。红基线：单测 11 红 + 结构 1 红 + 真实浏览器 1 红 → 修后单测 55/55、结构 9/9、真实浏览器 17/17（新增桌面 EACCES 与 390 宽 EBUSY 两条像素断言，零路径泄漏）。
- 派单 137-D（R46 集中根治，仅推 dev 不发版、不改版本号、不打 tag）：
  - `MFO-R46-01`（先红后绿）：非删除读取失败的已知宿主英文错误串补友好中文映射，杜绝英文原文直出中文 UI。`shared/file-actions.ts` 新增单一权威映射表 `HOST_ERROR_MESSAGES`，由 `sanitizeUiErrorMessage` 在通用清理前先行翻译，因此预览（`file.url()`）、分享（`file.url()` 与系统分享入口）、试听（`readBytes()` 与 `playAudio`）以及 `file-panel.tsx` 的二次收口全部覆盖，且中文结果幂等。映射串经真实 0.22.2 宿主 web bundle 第一手核实：`File unavailable.`（readFile/readFileConditional 非 modified 态）、`AudioContext unavailable`、`Audio output is unavailable`、`Share is not supported in this browser`。删除路径仍由 `handleDeleted()` 的单一中文提示独占，未被抢占；不可达的宿主串（daemon uploadFile、expo 附件选择器、宿主 pane）刻意不映射。先红后绿：旧代码单测 5 红 + 真实浏览器 1 红（等待中文超时）→ 修后单测 46/46、真实浏览器 15/15 全绿。
  - `MFO-R46-02`（文档纠偏）：修正两处与实际行为不符的措辞——超过 10 MB 上限的音频是**读取前直接拒绝**并提示用其他应用打开，不是“点击后按需加载”；≤20 MB 自动加载的网页端 PDF 在磁盘变更时由宿主 `useFileUrl` **原位替换 URL、预览不收起**，只有已批准的大 PDF 与原生预览才收起。
  - 测试替身保真度修正：`tests/ui-e2e/fixture.tsx` 的删除错误改为抛真实 `PluginFileDeletedError` **实例**（此前是带 `name` 的普通 Error），与生产 `WebPdfPreview` 的 `instanceof` 判据一致；新增 `failNextRead` 注入真实宿主读取失败串。
  - `C1`：清单底线 `>=0.22.0` → `>=0.22.2`。母版对齐：`sync-gates --apply` 同步门禁脚本与 `paseoGates.sanitizers`，运行时无其他业务改动。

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
