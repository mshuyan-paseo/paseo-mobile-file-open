# 文件打开与试听 — 原始需求档案

- 插件 ID：`paseo-mobile-file-open`
- 229-1 接入记录（2026-12-24，派单 229-1 第一批）：经 `scripts/sync-gates.mjs --apply --repos` 精确同步新母版 `shared/private-text-redaction.ts`（SHA-256 `70c3f6ab…`）与 560 条共享向量（原 487 条 + 73 条 d229-*，SHA-256 `dcb110af…`）：U1 固定闭集分隔符保 `, ; : < > ( ) [ ] "`、中文标点与空白，ASCII `. - *` 等非分隔符及右侧紧贴无标点中文随跨度整段遮（隐私 `mustNotContain` 零减、仅按 U2 反转 32 条资源/非法字面量旧反断言）；U2 仅放行结构安全 P2 包坐标；U3/U5 由 AG/AE 后续批次接入，本仓不声明 network；cap 由母版 `maxLength` 完成，marker 计入且不切占位符/P2/键值语法（预算边界可回退使行长略短）；`redactEmails:false` 忽略、邮箱默认遮、回调不调用。已知边界（新旧两版均漏，不属本次引入、本轮不扩改）：`alice%40example.com`、全角 `＠`、`alice(comment)@example.com`、`alice@10.0.0`。 本仓 `shared/file-actions.ts` 修复本地化前缀被粘连遮罩吞掉后的二遍重复加 `操作失败：`（输出幂等）；`tests/path-redaction-vectors.test.mjs` 对两条 d229 物理换行向量先验母版原文再验本仓单行漏斗；`tests/file-actions.test.mjs`、`tests/fix218a-redaction.test.mjs` 更新 U1/U2 期望、560 条夹具计数与绑定标题。版本保持 0.2.10、SDK 0.22.4，不改版本号/不发版/不重载。
- 最后更新：`2026-12-24`（派单 228-B 阶段二（同步 228-M 定稿母版并普通提交推送 `origin dev`，版本保持 `0.2.10`、SDK `0.22.4`，不改 main/tag/不发版/不重载插件）：仅三仓 `sync-gates --apply` 同步 `shared/private-text-redaction.ts`（SHA-256 `13a1fb26…`，PEM 私钥整块/未闭合 fail-closed）与 487 条向量（SHA-256 `a494b1f3…`，保留 475 + 12 条 `d228m-*`）；新增 `tests/fix228b-stage2-redaction.test.mjs` 两漏斗 PEM 整块遮蔽/幂等/零残片、截断 fail-closed 与公开证书保留回归；`fix218a-redaction` 计数/标题按契约更新为 487 并追加 `d228m-*` ID；`path-redaction-vectors.test.mjs` 仅为 `d228m-*` 适配本仓单行折叠与 300 字历史上限下保存型公钥截断的表示差异，`mustNotContain` 原始输出断言零削弱；MFO 不含 `local-daemon-connection.ts`，ASC-2 不涉及本仓）；前次 派单 228-B 阶段一（仅改工作树，不提交/不推送/不改版本号/main/tag/母版与向量夹具，版本保持 `0.2.10`、SDK `0.22.4`）：MFO-1 补齐 `shared/file-actions.ts` 显式 libuv/POSIX 可读路径 fs errno 白名单（新增 ESTALE/EREMOTEIO/ENOMEDIUM/ENXIO/ENODATA/ENOBUFS/EWOULDBLOCK/EMLINK/ENOLCK/ETXTBSY/EBADMSG/EUCLEAN 等），支持从 `Error.code` 辅助识别同一白名单内 errno，保持 `ERROR:`/`AUDIO_ERROR:`/`EVENT:` 等非 fs 标签原样保留原因；同步 `tests/path-redaction-vectors.test.mjs` 本地镜像；新增 `tests/fix228b-mfo-errno.test.mjs` 两漏斗全矩阵回归，旧代码 3 失败/2 通过 → 修后全绿）；前次 派单 224-B 阶段一+阶段二（阶段二仅推 `origin dev`，版本保持 `0.2.10`）：阶段二精准同步 224-M 定稿母版（SHA-256 `615c3d…`）与 475 条共享向量，MFO 展示/试听漏斗逐条通过，夹具计数断言 444→475 并追加代表性 d224 向量，全套门禁与全量测试通过；阶段一：MFO-01 手动批准大 PDF 改用一次 URL 获取，不挂自动重读 `useFileUrl`，`changed` 同步撤销批准令牌并全程零新增 `file.url()`，迟到结果丢弃；MFO-02 文件系统错误只认显式 errno 白名单与 `UNKNOWN`，`EncodingError` 优先解码判断并保留路径含 decode 的 EACCES 回归；MFO-03 原生预览 URL 绑定所属文件句柄，切换文件首帧不显示旧控件/内容；MFO-04 浏览器夹具 changed 按新 revision 生成新 URL 并释放旧 URL，补小 PDF 原位刷新正向断言。脚本/UI 结构与真实浏览器回归先红后绿。前次 220-A 阶段二：经 `sync-gates --apply --repos paseo-mobile-file-open` 同步 220-M 共享脱敏母版（SHA-256 `f165b1e5…`，444 条向量）；既有脱敏测试 `tests/fix218a-redaction.test.mjs` 补 220-M 回归经显示漏斗 `sanitizeUiErrorMessage` 与试听兜底 `playbackErrorMessage` 覆盖引号内含 @、域字面量、`alice@example.网站优化` 保留“优化”、`alice@example.mov` 整封、`clip@2x.mov` 原样，断言精确输出与幂等；旧 217-M 副本先红后同步转绿；当前向量计数与标题更新 444；全套门禁通过并推 `origin dev`；版本保持 `0.2.10`。前次 218-A：217-M 同步与 MFO-Z2-01/02/03 收敛根治；215-A：213-M 同步）
- 维护规范：遵循 `paseo-island/requirements-spec.md`；凡需求新增、修改、纠偏或退役，须在同一次改动提交中同步更新本文件及对应自动化测试绑定。

## 需求条目

### REQ-01：常见音频应用内试听（10MB 上限与播放错误中文映射）
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）—— `OVERVIEW.md`、`shared/file-actions.ts`、`client/panel-operations.ts`。
- 原始需求：用户为 wav/mp3/m4a 等常见音频点「在 Paseo 内试听」即应用内直听；超过 10MB 提示改用其他应用打开，避免大文件经中继搬运并以 base64 驻留内存；浏览器需用户点击触发播放，设备无法解码时提示改用其他应用。
- 验收场景与真实宿主契约：
  1. 恰好 10MB 仍可试听，超限及非有限/负 `file.size` 在读取前即拒绝（不 readBytes），`readBytes()` 返回后立即复核 `bytes.byteLength` 防 `file.size` 滞后/增大绕过；播放错误串与真实宿主 playAudio 文案一致并映射中文，未知前端错误经 `sanitizeUiErrorMessage` 单行压缩、脱敏与限长 300 字符。
  2. base64 编码（原生/btoa/纯 JS 三通道）与 Node 逐字节等价。
  3. **非删除读取失败一律中文（MFO-R46-01 派单 137-D；MFO-R47-01 派单 139 根治）**：单一权威漏斗 `sanitizeUiErrorMessage`（`playbackErrorMessage` 回退同漏斗，`file-panel.tsx:39` 二次收口同漏斗，结果幂等）按以下顺序处置：① **Node fs 错误码分类**——真实 0.22.4 daemon 的 `getErrorMessage` 原样返回 `error.message`、`openFileForRead` 是裸 `fs.open`，EACCES/EBUSY 等**不会**归一为 `File unavailable.`（137-D 的该声称为失真，已按宿主源码纠正）；漏斗按错误码前缀（兼容宿主前置文字）映射中文：EACCES/EPERM 权限不足、EBUSY 被占用、ENOENT 不存在或已移动、EMFILE/ENFILE 打开过多、EIO 输入输出错误、EISDIR/ENOTDIR 目录误用，其余 `E*` 与 UNKNOWN 给通用读取失败中文。② **宿主固定文案映射表 `HOST_ERROR_MESSAGES`（10 串，均附宿主源码位置，见 fix-139/host-probe*.log）**：`File unavailable.`（web `readFile`/`readFileConditional` 无 error 无 file 的防御分支）、`AudioContext unavailable`、`Audio output is unavailable`、`Share is not supported in this browser`、`File changed during transfer`（daemon service.js 分块短读/修订漂移）、`Requested path is not a file`（readBytes/stream/version）、`File is too large to display`（仅 maxBytes 生效时触发；本插件链路不传 maxBytes，按派单 139 §3.2 防御性映射）、`Access outside of workspace is not allowed`（resolveScopedPath）、`Access to Paseo daemon state is not allowed`（读取请求的 daemon-state 守卫）、`Transport not connected`（连接断开）。③ **模板串锚定模式**：`File transfer incomplete: expected … bytes, received …` 与请求超时族（`Timeout waiting for message (…ms)`/`No response to … after …ms`/`… timed out (…ms)`）。④ **未知错误兜底（派单 144 起接入共享私有文本漏斗）**：先单行化（`\r\n\t`→空格），宿主文案/模板/fs 码/`/decode/i` 防误判等分类判断仍用原始错误；路径、凭据、URL 查询串、邮箱的规则唯一来自 `shared/private-text-redaction.ts`，本仓不再自带路径、凭据或邮箱正则。兜底委托 `redactPrivateText`（mode `all`、占位 `[路径已隐藏]`（含主目录整段）、凭据占位保留 `[redacted]`、显式启用邮箱遮蔽 `redactEmails: true` 且邮箱占位 `[邮箱已隐藏]`（派单 207-D MFO-01 起；SELF-CHECK v2.2 规则 4 要求普通邮箱一律遮蔽，旧「邮箱默认关」口径作废）、先脱敏后截断、300 上限且 `…` 计入上限）：覆盖带空格/撇号/`Program Files (x86)`/中文路径、引号与无引号、UNC/`file://`/POSIX、URL userinfo/查询串、Bearer/Basic/令牌前缀、单双引号与 JSON 键值、`PGPASSWORD` 等无分隔符前缀键名，以及普通邮箱与带 `+` 标签本地部（`alice@example.com`、`alice+support@example.co.uk`）、URL 路径内嵌邮箱（`alice+tag@example.org`）与 `AudioContext unavailable: …` 未知试听兜底中的 `bob@example.org`（URL userinfo 仍先按凭据替换为 `[redacted]@…`，保留既有凭据占位且不泄露完整邮箱），修复 MFO-Z2-01（撇号与括号/纯词尾残片）与 MFO-Z2-02（引号/JSON 凭据明文）并由 MFO-01 根治普通邮箱明文漏出；全角标点（，。；：！？、）为路径硬边界，路径后指引正文如「，请检查权限后重试」保留；邮箱与路径一样先脱敏后截断，跨 300 字符边界不留下本地部、域名或 `@` 残片且二次调用幂等；正常 URL、`and/or`、`audio/mpeg`、`audio/mp4`、插件中文提示不误伤。结果压缩多空白并 trim；清理后为空给「操作失败，请稍后重试。」，非中文开头加 `操作失败：` 前缀；插件自身中文提示（含 10MB 上限文案）幂等通过。删除路径仍由 `handleDeleted()` 单一中文提示独占；`playbackErrorMessage` 的 `/decode/i` 宽匹配不得抢先命中 fs 错误或带路径错误（文件名含 decode 反例锁定）。不可达宿主串刻意不映射（uploadFile/附件选择器/pane 关闭串/编辑改名列表串/raw PCM/expo Share invariant，依据见源码注释）。真实无头浏览器断言：桌面宽屏 EACCES、无引号含空格私有路径、D144-N 混合路径/凭据与 390 宽 EBUSY 出口中文像素可见且零路径/零错误码/零凭据泄漏；MFO-01 未知试听错误与 web PDF 未知预览错误中的普通邮箱真实渲染为 `[邮箱已隐藏]`、原因保留、像素可见且零邮箱明文泄漏。
  4. **普通邮箱一律遮蔽（MFO-01 派单 207-D；SELF-CHECK v2.2 维度 4 / 规则 4）**：`shared/file-actions.ts` 的 `DISPLAY_REDACTION` 显式启用 `redactEmails: true` 与 `emailPlaceholder: '[邮箱已隐藏]'`。`sanitizeUiErrorMessage`（预览/分享等未知前端错误）、`playbackErrorMessage`（试听未知错误兜底，如 `AudioContext unavailable: user bob@example.org denied` 未命中固定串时）以及面板真实出口 `client/panel-operations.ts` 的 preview/share/audio 最终显示文本，均须将普通邮箱整体替换为 `[邮箱已隐藏]`：覆盖 `alice@example.com`、带 `+` 标签本地部（如 `alice+support@example.co.uk`）、URL 路径内嵌邮箱（如 `https://tracker.example.com/click/alice+tag@example.org`，URL 主机/路径保留）与 URL userinfo 邮箱（凭据规则先行，保留 `[redacted]` 占位且完整地址不落屏）。先脱敏后 300 字符上限（`…` 计入）：邮箱跨边界时无本地部/域名/`@` 残片；中文开头的错误文案不重复加 `操作失败：`，经 `sanitizeUiErrorMessage`/`playbackErrorMessage` 二次处理幂等；既有路径/凭据/URL 查询串/令牌占位与 300 上限不弱化，正常 URL、`audio/mpeg`/`audio/mp4` 等 MIME 与插件中文提示不被误遮。生产回归测试只能调用导出的 `sanitizeUiErrorMessage`/`playbackErrorMessage` 与真实 panel-operations 出口，不得手传脱敏选项直测共享函数充数；真实浏览器在桌面宽屏下用生产 `FilePanel` 像素与文本断言验证试听未知错误与 web PDF 未知错误两条出口。
  5. **SDK/宿主底线与文档现时态（MFO-02 派单 207-D）**：`@getpaseo/plugin` 精确固定 `0.22.4`（lock 与 node_modules 对齐），清单 `requirements.paseo` 为 `>=0.22.4`；`OVERVIEW.md` 首段/平台底线段、REQ-05 与当前状态源码注释均为 0.22.4，历史版本条目保留原文。
  6. **EMAIL-01 句末标点与长邮箱整封遮蔽（派单 215-A，先红后绿）**：`shared/private-text-redaction.ts`（213-M 母版）与 `tests/path-redaction-vectors.json`（213-M 母版 292 条，218-A 起升级为 217-M 母版 353 条，220-A 阶段二升级为 220-M 母版 444 条见 REQ-07）经 `sync-gates --apply --repos paseo-mobile-file-open` 同步。唯一显示漏斗 `sanitizeUiErrorMessage`（`playbackErrorMessage` 未知兜底与 `FilePanel` 二次收口同源）对 `alice@example.com.`、`alice@example.com-`、`alice@example.com...`、`**alice@example.com.**`、反引号、中文紧邻、弯引号、`alice@example.com.— next`、`o'brien@example.com.`、`alice!@example.com.`、36/64 字本地部、40 字域名标签与数字域 `user@163.com.` 整封替换为 `[邮箱已隐藏]` 且句末标点/包装原样保留、消息幂等，绝不残留本地部/域名片段或 `[redacted]@` 半遮；`playbackErrorMessage(new Error('AudioContext unavailable: user bob@example.org.'))` 同样整封遮蔽。先脱敏后 300 字严格上限：对 0..360 字所有前缀扫描 `alice@example.com.` 零完整地址与零 local/domain/`@` 残片，带 `**` 包装跨边界同样零残片。资产倍率 `icon@2x.webp`/`sprite@3x.png`/`assets/icon@2x.png`、semver 坐标 `left-pad@1.3.0-rc`/`mypkg@1.2.3-rc.1` 保持原文可读不被误遮；正常 URL、MIME、插件中文既有行为不变。旧共享件上新增 3 条 `file-actions.test.mjs` 回归 3/3 红（`artifacts/self-check-204/fix-215a/40-mfo-red-old-shared.log`），同步后 3/3 绿（`42-mfo-green-new-shared.log`）；全量 node 定向 652/652 通过。
- 验证级别：`hybrid`
- 自动化验证：
  - `tests/file-actions.test.mjs` :: `file sizes are formatted in B, KB and MB`
  - `tests/file-actions.test.mjs` :: `playbackErrorMessage explains the SDK playback errors`
  - `tests/file-actions.test.mjs` :: `toBase64 matches Node for every padding length`
  - `tests/file-actions.test.mjs` :: `G3-MFO-04: sanitizeUiErrorMessage collapses lines, redacts URL creds/query/tokens and caps length`
  - `tests/panel-operations.test.mjs` :: `G3-MFO-03: audio limit is re-checked after readBytes() when cached file.size is stale or grew`
  - `tests/panel-operations.test.mjs` :: `G3-MFO-03: non-finite or negative file.size is rejected before readBytes()`
  - `tests/panel-operations.test.mjs` :: `G3-MFO-04: non-audio errors from preview/share are single-line, redacted and capped`
  - `tests/ui-e2e/verify-ui.mjs` :: `音频真实点击试听`
  - `tests/ui-e2e/verify-ui.mjs` :: `播放错误中文映射真实渲染可见`
  - `tests/file-actions.test.mjs` :: `MFO-R46-01: known host read-failure strings map to Chinese in the UI error funnel`
  - `tests/file-actions.test.mjs` :: `MFO-R46-01: the audio path maps the same host strings via playbackErrorMessage`
  - `tests/panel-operations.test.mjs` :: `MFO-R46-01: preview and share read failures surface Chinese, not "File unavailable."`
  - `tests/panel-operations.test.mjs` :: `MFO-R46-01: audio readBytes and playAudio failures surface Chinese`
  - `tests/panel-operations.test.mjs` :: `MFO-R46-01: an unsupported browser share sheet surfaces Chinese`
  - `tests/panel-operations.test.mjs` :: `MFO-R46-01 anchor: a deletion still wins with the single Chinese notice`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-R46-01 试听读取失败中文映射真实渲染可见`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-R46-01 web PDF 自动预览读取失败同样中文可见`
  - `tests/file-actions.test.mjs` :: `MFO-R47-01: real Node fs errors (live ENOENT/EISDIR/ENOTDIR with private paths) map to Chinese`
  - `tests/file-actions.test.mjs` :: `MFO-R47-01: every fs code family maps to Chinese, including host-prefixed and unknown E* codes`
  - `tests/file-actions.test.mjs` :: `MFO-R47-01: newly reachable host fixed strings map to Chinese (transfer/not-a-file/too-large/scope/daemon-state/transport)`
  - `tests/file-actions.test.mjs` :: `MFO-R47-01: host template errors (transfer incomplete / request timeout family) map to Chinese`
  - `tests/file-actions.test.mjs` :: `MFO-R47-01: unknown errors lose absolute paths (Windows/UNC/file:///POSIX, spaces+CJK) and gain a Chinese prefix`
  - `tests/file-actions.test.mjs` :: `MFO-R47-01: paths crossing the 300-char truncation boundary never leak fragments (redact before cap)`
  - `tests/file-actions.test.mjs` :: `MFO-R47-01: playbackErrorMessage never lets /decode/i preempt an fs error whose filename contains "decode"`
  - `tests/panel-operations.test.mjs` :: `MFO-R47-01: preview, share and audio exits surface Chinese for real fs error shapes, never paths`
  - `tests/panel-operations.test.mjs` :: `MFO-R47-01: an fs error whose filename contains "decode" is never misreported as a decode failure`
  - `tests/ui-structure/file-panel.structure.test.tsx` :: `MFO-R47-01 web PDF preview error exit renders Chinese without the private path`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-R47-01 桌面宽屏：真实 EACCES fs 错误（含私有路径）试听出口中文可见且零路径泄漏`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-R47-01 390 宽移动端：web PDF 自动预览出口真实 EBUSY fs 错误中文可见且零路径泄漏`
  - `tests/file-actions.test.mjs` :: `MFO-R47-01 R1: unquoted absolute paths with spaces are fully redacted (Windows/UNC/file:///POSIX, CJK, multi-path)`
  - `tests/file-actions.test.mjs` :: `MFO-R47-01 R1: over-redaction never eats normal URLs, slash prose, MIME types or plugin Chinese`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-R47-01 R1 桌面宽屏：无引号含空格私有路径试听出口整体脱敏（主控实测原文形状）`
  - `tests/path-redaction-vectors.test.mjs` :: `path-redaction anchor: full-width punctuation hard boundary keeps guidance (win-cjk-guidance)`
  - `tests/path-redaction-vectors.test.mjs` :: `path-redaction anchor: long prefix crosses the cap boundary with no fragment (win-unquoted-space)`
  - `tests/file-actions.test.mjs` :: `MFO-01: sanitizeUiErrorMessage masks ordinary emails in unknown errors (plain, plus-tag, URL-embedded, URL userinfo credential order)`
  - `tests/file-actions.test.mjs` :: `MFO-01: playbackErrorMessage masks bob@example.org in an AudioContext unavailable prefixed fallback`
  - `tests/file-actions.test.mjs` :: `MFO-01: emails crossing the 300-char truncation boundary are redacted before cap with no fragments and idempotent`
  - `tests/file-actions.test.mjs` :: `MFO-01: email masking keeps existing normal URLs, MIME types and plugin Chinese intact`
  - `tests/panel-operations.test.mjs` :: `MFO-01: preview, share and audio exits mask ordinary emails from unknown frontend errors`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-01 桌面宽屏：未知试听错误中的普通邮箱真实渲染为 [邮箱已隐藏]，像素可见且零泄漏`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-01 桌面宽屏：web PDF 未知错误中的普通邮箱真实渲染为 [邮箱已隐藏]，原因保留且零泄漏`
  - `tests/file-actions.test.mjs` :: `EMAIL-01 (215-A): sanitizeUiErrorMessage masks sentence-final/dash/ellipsis/Markdown/CJK-adjacent and long-label emails completely`
  - `tests/file-actions.test.mjs` :: `EMAIL-01 (215-A): sanitizeUiErrorMessage redacts before the 300-char cap at every straddling boundary (trailing period included)`
  - `tests/file-actions.test.mjs` :: `EMAIL-01 (215-A) updated by 229-1 U2: asset multipliers are masked; exact P2 semver package coordinates remain readable`
- `tests/panel-operations.test.mjs` :: `D144-N: audio and preview exits hide spaced/apostrophe paths and a PGPASSWORD value, keeping the reason`
- `tests/ui-e2e/verify-ui.mjs` :: `D144-N 桌面宽屏：试听失败含空格/撇号路径与前缀凭据——界面中文可见、原因保留、零泄漏`
- 手动/真机验证范围与最近实测：播放错误文案四串已于 0.22.0 web bundle 实测存在（2026-12-20 探针），0.22.1 web bundle 复核三条宿主错误文案与 createPlayAudio 实现锚点均在位（2026-12-20 派单 76-C 探针）；0.22.2 复核（2026-12-22，派单 137-D）核到四串原文与触发上下文。**派单 139 复核（2026-12-22）**：纯内存只读探针第一手核实 daemon `getErrorMessage` 原样透传、`openFileForRead` 裸 `fs.open`、`File unavailable.` 仅为防御分支，枚举读取/预览/分享/试听链路全部可达固定串与模板串并附源码位置（fix-139/host-probe*.log）；先红后绿——旧代码单测 11 红 + 结构 1 红 + 真实浏览器 1 红（等待中文超时），修后单测 55/55、结构 9/9、真实浏览器 17/17 全绿（新增桌面 EACCES 与 390 宽 EBUSY 两条像素断言，零路径泄漏）。**R1 返工复核（2026-12-22）**：主控实测无引号含空格路径漏遮（`C:\Users\bob smith\My Docs\a.txt`、`/home/bob/x y.txt`）→ 跨空格延伸扫描器修复，先红 2 用例（泄漏逐字复现）→ 修后单测 57/57、真实浏览器 18/18（新增主控原文形状桌面像素断言）。**派单 207-D MFO-01 复核（2026-12-24）**：旧代码先红——新增 MFO-01 生产漏斗/真实出口回归 5 项中 4 红 1 绿（`sanitizeUiErrorMessage` 原样显示 `alice@example.com`；`playbackErrorMessage` 原样显示 `AudioContext unavailable: user bob@example.org denied`；邮箱跨 300 字符边界漏出 `alice@…` 残片；panel preview 出口原样泄露；仅正常 URL/MIME 保留项绿）。修复后 MFO-01 用例 5/5、全量 node 单测 549/549、脱敏向量 476/476、UI 结构 9/9、真实无头浏览器 verify:ui 21/21 全绿（新增桌面宽屏未知试听错误与 web PDF 未知预览错误两条 MFO-01 像素可见、占位 `[邮箱已隐藏]`、零邮箱明文泄漏断言）；SDK 0.22.4/底线 `>=0.22.4` 门禁与证据见 `artifacts/self-check-204/fix-207d/paseo-mobile-file-open/`。真机解码能力依设备而异，OVERVIEW 自述部分格式尚未逐项实机验证；新增中文文案在 iOS/Android 真机的呈现属真机专属项，待用户确认。

### REQ-02：网页端 PDF 20MB 自动预览门限
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）—— OVERVIEW v0.2.6、`shared/file-actions.ts` shouldAutoLoadWebPdf、`client/file-panel.tsx`。
- 原始需求：用户在网页/桌面端打开 ≤20MB 的 PDF 直接应用内预览；>20MB 首屏绝不自动加载（不消耗中继流量），显示名/大小并点击「加载 PDF 预览」后才加载，可关闭退回；切换文件/磁盘变更/删除重置手动批准。
- 验收场景与真实宿主契约：
  1. 恰好 20MB 自动加载，超 1 字节需手动批准；未知/非法大小不自动加载。
  2. 手动批准按文件句柄键控，retarget 不继承；大 PDF 未批准前不解析 useFileUrl。
  3. 真实浏览器忠实 0.22.4 PluginFilePanelHost（flex:1,minHeight:0 有界壳体，自 0.22.1 起契约不变）中，桌面宽屏与 420px 窄分屏下：20MB+1B 首屏零 useFileUrl，真实点击「加载 PDF 预览」后 iframe 像素高度 ≥ 220，真实点击「关闭预览」回门限；换文件/磁盘变更重置批准。
- 验证级别：`auto`
- 自动化验证：
  - `tests/file-actions.test.mjs` :: `the web PDF auto-preview limit is 20 MB`
  - `tests/ui-structure/file-panel.structure.test.tsx` :: `web large PDF (>20 MB) never mounts the auto-reloading useFileUrl hook; manual approval is one-shot and closes back to the gate`
  - `tests/ui-structure/file-panel.structure.test.tsx` :: `switching to another large file resets the manual approval`
  - `tests/ui-e2e/verify-ui.mjs` :: `桌面宽屏：20MB+1B PDF 首屏零 useFileUrl`
  - `tests/ui-e2e/verify-ui.mjs` :: `真实点击「加载 PDF 预览」`
  - `tests/ui-e2e/verify-ui.mjs` :: `真实点击「关闭预览」回到门限态`
  - `tests/ui-e2e/verify-ui.mjs` :: `换文件重置批准`
  - `tests/ui-e2e/verify-ui.mjs` :: `420px 窄分屏`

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
  - `tests/ui-e2e/verify-ui.mjs` :: `iOS 模拟：试听中真实点击分享不被锁`
- 手动/真机验证范围与最近实测：最近实测日期：2026-12-20（派单 82-B2 桌面与逻辑回归实测：真实无头浏览器中有界面板壳体、PDF 门限/批准重置/删除提示、试听 base64 与错误中文映射、试听中分享不被锁均为真实点击与像素断言）。iOS 真机 MP4/HEIC/PDF 逐项走查待用户真机确认：OVERVIEW 仅自述 iOS 0.14.0 MP4 预览已由用户实机确认画面/播放控件/播放正常，未载明具体历史日期，本档案不编造历史日期；原生 WebView 解码与 iOS 系统分享 sheet 的真实画面属真机专属（hybrid），电脑端无法自动化。

### REQ-04：磁盘变更/删除与操作互斥不留失效画面
- 状态：`active`
- 来源：历史提交与文档还原（待用户核对）—— OVERVIEW v0.2.0/v0.2.4、`client/panel-operations.ts` 序列号/全局 busy。
- 原始需求：用户文件在磁盘变化时只收起已打开/加载中的预览，不打断无关试听/分享；文件删除/移动时收起旧预览并内联提示「文件已被删除或移动」，不留失效画面；被取代的旧操作结束不误解锁新操作。
- 验收场景与真实宿主契约：
  1. 删除经 handleDeleted  supersede 全部操作并写单一中文提示，SDK 英文错误不外露。
  2. 被取代的旧 audio 操作 settle 不解锁新文件 audio 锁；磁盘变更不解锁运行中 audio。
  3. 真实浏览器中面板打开时删除夹具文件：单条中文内联提示像素可见、旧预览 iframe 收起、无英文 SDK 错误；磁盘变更收起已批准预览回门限。
  4. **磁盘变更的预览处置分两种（MFO-R46-02 文档纠偏，派单 137-D）**：≤20MB 自动加载的网页端 PDF 由宿主 `useFileUrl` **原位替换 URL**（SDK `dist/client/file.js` 契约原文 “A local URL of the file, replaced when it changes on disk”），预览**不收起**；只有已手动批准的大 PDF 与原生客户端预览才收起回待加载态（`handleChanged()` 仅在 `previewUrl !== null || activeOps.has('preview')` 时退役预览）。超过 10MB 上限的音频**在读取前直接拒绝**并提示用其他应用打开，从不按需加载。运行中试听/分享不被无关保存打断的契约不变。
- 验证级别：`auto`
- 自动化验证：
  - `tests/panel-operations.test.mjs` :: `a deletion while an operation runs leaves one Chinese notice`
  - `tests/panel-operations.test.mjs` :: `a superseded audio operation settling never unlocks the new file audio lock`
  - `tests/ui-structure/file-panel.structure.test.tsx` :: `deletion shows FILE_DELETED_MESSAGE inline`
  - `tests/ui-e2e/verify-ui.mjs` :: `磁盘变更重置手动批准`
  - `tests/ui-e2e/verify-ui.mjs` :: `面板打开时删除夹具文件`
  - `tests/ui-e2e/verify-ui.mjs` :: `G3-MFO-02 大 PDF 删除后收起「加载 PDF 预览」按钮与 220px 占位框`
  - `tests/ui-structure/file-panel.structure.test.tsx` :: `G3-MFO-02 deleting a large web PDF hides the load button and the 220px preview container`
  - `tests/ui-e2e/verify-ui.mjs` :: `≤20MB 小 PDF 自动预览：首屏即 iframe，无门按钮`
  - `tests/panel-operations.test.mjs` :: `G3-MFO-03: audio limit is re-checked after readBytes() when cached file.size is stale or grew`

### REQ-05：文档现时态 SDK 版本与代码一致
- 状态：`active`
- 来源：用户原始指令（2026-12-20 派单 51-D G4-03，依据 r1-audit-G4.md）。
- 原始需求：维护者按 OVERVIEW 核对升级时，现时态 SDK 叙述应与 package.json 实际 pin 一致（0.22.4），清单运行底线与实际一致（`>=0.22.4`），历史 changelog 原文保留。
- 验收场景与真实宿主契约：
  1. OVERVIEW 首段现时态为需要 Paseo 0.22.4 及以上、清单要求 `>=0.22.4`、SDK 对齐 `0.22.4`；OVERVIEW.md 平台底线段为清单底线 `>=0.22.4`；package.json devDependency 精确 `0.22.4`、package-lock.json（含传递 @getpaseo/client/protocol/relay）与 node_modules 对齐 0.22.4；paseo-plugin.json `requirements.paseo` 为 `>=0.22.4`；v0.2.8/v0.2.4/v0.2.0 等历史条目与历史变更记录不改。当前状态源码/夹具注释不再以 0.22.0/0.22.2 为现时态（`index.client.tsx` 写 Paseo >=0.22.4、`shared/file-actions.ts` 写 current 0.22.4 host 并保留 0.22.2 历史锚点说明）；版本号保持 `0.2.10`，`### Unreleased` 概括本轮未发版变更。
  2. `sync-gates --check --repos paseo-mobile-file-open` 通过（模板脚本无漂移、SDK 全仓一致 0.22.4、清单底线 `>=0.22.4`）；`check-docs.mjs` 与 `check-host-compile.mjs --managed-install` 在真实 0.22.4 宿主环境通过。
- 验证级别：`manual-only`
- 自动化验证：无（文档一致性核对；最近实测 2026-12-24 派单 207-D 人工核对 OVERVIEW.md:3/15 与 package.json devDependency 一致（0.22.4），清单底线 `>=0.22.4` 并与 OVERVIEW 现时态叙述一致，check-docs/check-requirements/check-log-sanitize/sync-gates --check 机器门禁同步 PASS；SDK `dist/client/file.js` 的 `useFileUrl` “replaced when it changes on disk” 契约与宿主读取失败错误串原文沿用 2026-12-22 复核结论并由 audit-205-c §1.3 在真实 0.22.4 产物复核，历史 changelog 保留）。
- 无法自动化的具体原因：文档现时态叙述与历史条目区分属语义核对，非运行时单测可覆盖。

### REQ-06：派单 218-A 217-M 母版同步与 MFO-Z2-01/02/03 收敛根治
- 状态：`active`
- 来源：用户原始指令（2026-12-24 派单 218-A，依据 `artifacts/self-check-204/final-zero-216-z2.md` Z2-SHARED-01/02/03、MFO-Z2-01/02/03）。**未发版**：仅推 `origin dev`，不改 `main`、不打 tag、不改版本号（保持 `0.2.10`）。
- 原始需求：同步 217-M 共享脱敏母版与 353 条向量并补新邮箱形态回归；原生预览 URL 完成队列与磁盘 `changed` 事件竞态时，即使 React 尚未提交 `previewUrl:url`，磁盘变更也必须退役该预览并显式写 `previewUrl:null`；真实浏览器宿主替身 `useFileUrl` 必须忠实于 SDK `{file,read,state}` 键控与删除 generation 守卫；文档把 215-A/218-A 归入 Unreleased、恢复 v0.2.10 历史原文并修复 207-D 条目断行。
- 验收场景与真实宿主契约：
  1. **217-M 脱敏同步**：`shared/private-text-redaction.ts` 与 `tests/path-redaction-vectors.json`（353 条）经 `sync-gates --apply --repos paseo-mobile-file-open` 同步；`sanitizeUiErrorMessage`/`playbackErrorMessage` 对连字符后缀（`alice@example.com-please`/`-oncall`/`-2fa`/`--retry`）、ASCII 二级域+IDN TLD（`alice@example.中国`、`alice@sub.例子.公司`）、CJK 紧邻、atext（`alice&bob@example.com` 等，含 `/` 导致的整段路径安全过遮）与引号本地部整封遮为 `[邮箱已隐藏]`、幂等、300 字截断零残片，`icon@2x.webp`/`left-pad@1.3.0-rc` 可读；旧 `MFO-01` URL 路径内嵌邮箱期望按 217-M atext 过遮口径更新为 `操作失败：GET https://[邮箱已隐藏] failed`（零地址残片）。
  2. **MFO-Z2-01**：`client/panel-operations.ts` 以 `snapshot` 保存权威同步内存状态，所有写入先更新 `snapshot` 再 `view.set`；`handleChanged` 读取 `snapshot.previewUrl` 或 `activeOps.has('preview')`，退役时同步递增 `serials.preview`、移除 active 并显式写 `previewUrl:null`。延迟 React 提交测试：`run('preview')` 完成但补丁仅排队未提交时 `view.current.previewUrl` 仍 null，`handleChanged` 后按序 flush 所有补丁最终 `previewUrl` 必为 null 且 busy 空闲；随后新预览仍能正常打开。已显示/在途预览遇到磁盘变更同样被退役。
  3. **MFO-Z2-03**：`tests/ui-e2e/host-dom.tsx` `useFileUrl` 复制已安装 `@getpaseo/plugin@0.22.4/dist/client/file.js:40-75` 的 `useFileRead` 语义：state 为 `{file,read,state}`，render 时 `state.file !== file || state.read !== read` 立即返回 `{status:'loading'}`；effect 内 `generation`+`active` 守卫每次 load，删除事件先 `generation += 1` 再置 `PluginFileDeletedError`，迟到 URL 成功/失败都被丢弃。`tests/ui-e2e/fixture.tsx` 增加 `holdNextUrl`/`releaseHeldUrl`、`UrlProbe` 渲染日志与 `/w/probe*.pdf` 夹具；真实浏览器 `verify:ui` 新增：面板切到 URL 挂起的新文件首帧无旧 iframe、显示官方 Loading，URL 到达后 iframe 换成新 blob；URL 探针切文件的首个渲染帧必为 loading；删除后在途 URL 迟到成功仍保持 `PluginFileDeletedError`。
  4. **MFO-Z2-02（文档）**：`OVERVIEW.md` 把 215-A 条目从 v0.2.10/派单144 下移回 `### Unreleased` 顶层并补 218-A；`REQUIREMENTS.md` 合并 207-D 条目断行并同步本 REQ-06 与绑定。
- 验证级别：`auto`（`verify:ui` 为真实无头 Edge 浏览器像素/交互门禁；iOS 原生解码/分享仍属既有 hybrid/device-only）
- 自动化验证：
  - `tests/fix218a-redaction.test.mjs` :: `218-A (217-M master): MFO display funnel masks hyphen/IDN/atext/quoted emails whole`
  - `tests/fix218a-redaction.test.mjs` :: `218-A (217-M master): MFO playback unknown-error fallback uses the same master and keeps assets/semver readable`
  - `tests/fix218a-redaction.test.mjs` :: `218-A/228-M/229-1: MFO vector fixture carries 560 entries (487 baseline + 73 d229-* including U1, P2 and U5)`
  - `tests/panel-operations.test.mjs` :: `MFO-Z2-01 (218-A): a disk change arriving before React commits a just-finished preview still retires it (queued previewUrl is never left on screen)`
  - `tests/panel-operations.test.mjs` :: `MFO-Z2-01 (218-A): a disk change that races an in-flight preview before its URL resolves still cancels the queued frame`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-Z2-03 218-A：切换文件首帧即官方 loading，不残留上一文件预览；URL 到达后显示新文件`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-Z2-03 218-A：useFileUrl 切换文件的首个渲染帧即返回 loading（键控 {file,read,state}），绝不沿用上一文件 ready URL`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-Z2-03 218-A：删除事件使在途 URL 失效，迟到成功结果不得把 PluginFileDeletedError 覆盖回 ready`

### REQ-07：派单 220-A 阶段二 220-M 共享脱敏母版同步、444 向量与真实出口回归
- 状态：`active`
- 来源：用户原始指令（2026-12-24 派单 220-A 阶段二；母版 `private-text-redaction.ts` SHA-256 `f165b1e5…`、`path-redaction-vectors.json` SHA-256 `a711ddcb…` 共 444 条）。**未发版**：仅推 `origin dev`，不改 main/tag/版本号（保持 `0.2.10`）。
- 原始需求：同步 220-M 共享脱敏母版与 444 条向量；真实文本脱敏出口 `sanitizeUiErrorMessage` 与音频播放未知错误兜底 `playbackErrorMessage` 对引号内含 @、域字面量、中文后缀保留“优化”、`.mov` 真 TLD 遮蔽、`clip@2x.mov` 资源名保留给出精确且幂等输出；旧 217-M 副本先红后同步转绿。
- 验收场景与真实宿主契约：
  1. `shared/private-text-redaction.ts` 与 `tests/path-redaction-vectors.json`（444 条）经 `sync-gates --apply --repos paseo-mobile-file-open` 同步；既有向量夹具计数断言与标题更新 444；历史 218-A/215-A 的 353/292 记录保留。
  2. 既有脱敏测试 `tests/fix218a-redaction.test.mjs` 补 220-M 组：`sanitizeUiErrorMessage` 与 `playbackErrorMessage` 对 `"alice@example.com"@example.org`、`user@[192.168.1.1]`、`alice@example.mov` 输出 `操作失败：[邮箱已隐藏]`，`alice@example.网站优化` 输出 `操作失败：[邮箱已隐藏]优化`（保留“优化”），`clip@2x.mov` 输出 `操作失败：clip@2x.mov` 原样可读；精确输出与幂等、长度 ≤300、无地址片段泄漏。
  3. 旧 217-M `shared/private-text-redaction.ts` 副本上 220-M 新用例红（如 `user@[192.168.1.1]` 原文泄漏），同步后绿；全套门禁通过并推 `origin dev`。证据 `artifacts/self-check-204/fix-220a/stage2/`（不入 Git）。
- 验证级别：`auto`
- 自动化验证：
  - `tests/fix218a-redaction.test.mjs` :: `220-M (444 vectors): MFO display and playback funnels mask quoted-@, domain-literal, Chinese-suffix and .mov exactly, keep clip@2x.mov readable`
  - `tests/fix218a-redaction.test.mjs` :: `218-A/228-M/229-1: MFO vector fixture carries 560 entries (487 baseline + 73 d229-* including U1, P2 and U5)`

### REQ-08：派单 224-B 阶段一+阶段二 大 PDF 手动预览一次性 URL、文件系统错误白名单、原生预览归属、夹具保真与 224-M 母版同步
- 状态：`active`
- 来源：用户原始指令（2026-12-24 派单 224-B 阶段一/阶段二，依据 `artifacts/self-check-204/final-zero-224-z2.md` MFO-01/02/03/04、224-M 定稿母版与 `fix-224b` 红绿证据）。**未发版**：阶段二仅提交并推送 `origin dev`，不改 main/tag/版本号（保持 `0.2.10`），不安装或重载插件。
- 原始需求：网页端手动批准的大 PDF（>20 MB）只应在批准时读取一次，不能挂载会在磁盘 `changed` 时自动重读的宿主 `useFileUrl`；`changed` 必须撤销批准并全程零次新增 `file.url()`，迟到的 URL 成功/失败结果一律丢弃，≤20 MB 自动刷新行为不变。文件系统错误分类只能识别明确 errno 白名单与 `UNKNOWN`，普通全大写标签（`ERROR:`/`AUDIO_ERROR:`/`EVENT:` 等）保留原因；解码错误优先按 `EncodingError` 判断，同时保留路径名含 decode 的 EACCES 仍映射为读取失败。原生预览 URL 必须绑定产生它的文件句柄，宿主 retarget 到另一文件的首帧不得显示旧预览控件或旧内容。浏览器夹具在 `changed` 后按新 revision 生成新 URL 并释放旧 URL，补小 PDF 自动预览原位刷新的正向断言。
- 验收场景与真实宿主契约：
  1. **MFO-01**：`client/file-panel.tsx` 将网页 PDF 分为两条路径：`autoLoad`（≤20 MB）继续使用宿主 `useFileUrl` 自动刷新；`!autoLoad` 手动批准渲染新增 `ManualWebPdfPreview`，只在挂载 effect 中调用一次 `file.url()`，不调用 `useFileUrl`、不注册 `file.watch`。父 `FilePanel` 的 `pdfApproval` 携带 `{revoked:boolean}` 令牌；磁盘 `changed`/`deleted`、切换文件、点击「关闭预览」与卸载时 `revokePdfApproval()` 同步置令牌 `revoked=true` 并清状态，手动子组件卸载后 `active=false`；迟到 URL 成功/失败在 `setState` 前检查 `active && !approval.revoked` 丢弃。真实浏览器：批准后 `record.urlCalls===1`、`useFileUrlHookCalls===0`、`fileUrlCalls===['/w/big.pdf']`；重置计数后 `emitChanged('/w/big.pdf')` → 预览收起回门限、`record.urlCalls===0`、`fileUrlCalls===[]`、iframe 0；在途 URL 被 `holdNextUrl` 挂起时 `changed` 撤权后释放，仍无 iframe/无关闭控件、`urlCalls` 保持 1、面板停在门限。
  2. **MFO-02**：`shared/file-actions.ts` 删除宽泛 `E[A-Z]{2,}` 正则，改为 `fsErrorCode(raw)` 在文本中寻找显式文档化的真实文件系统 errno 白名单（`FS_ERROR_MESSAGES` 9 项有专门中文映射：EACCES/EPERM/EBUSY/ENOENT/EMFILE/ENFILE/EIO/EISDIR/ENOTDIR；其余真实 libuv/POSIX fs errno 如 ELOOP/ENOSPC 等保留通用读取失败中文）或字面 `UNKNOWN`，`AUDIO_ERROR:` 等下划线后的子串不再被当 code；`ERROR:`/`AUDIO_ERROR:`/`EVENT:`/`EXCEPTION:`/非真实 `EZZZ:` 经 `sanitizeUiErrorMessage` 归为 `操作失败：…` 保留原因、路径仍脱敏，`UNKNOWN:` 仍通用中文。`playbackErrorMessage` 先 `if (name==='EncodingError')` 返回解码提示，再以 `fsErrorCode(raw)!==null || hasAbsolutePath(raw)` 防 `/decode/i` 抢占；`EACCES … open '…\\decode playlist.mp3'`/`EBUSY … decode.mp3` 仍映射读取失败；普通 Error 的 `ERROR: Failed to decode audio stream`/`AUDIO_ERROR: …`/`EVENT: unable to decode frame` 走解码提示，非解码标签保留原因。
  3. **MFO-03**：`client/panel-operations.ts` `PanelState` 新增 `previewOwner: PluginFile | null`（`EMPTY_PANEL_STATE` 为 null），`run('preview')` 成功写 `{previewUrl, previewOwner:file}`，`dropPreview`/`handleChanged` 退役/`handleDeleted`/`reset` 同步清空 `previewOwner`；`client/file-panel.tsx` 计算 `ownedPreviewUrl = previewOwner === file ? previewUrl : null` 仅据此进入原生预览分支并传 `DocumentFrame url={ownedPreviewUrl}`，retarget 首帧不会使用旧文件句柄产生的 URL/控件。真实浏览器 iOS 模拟：先打开 `big.pdf` 原生预览出现「关闭预览」/「使用其他应用打开」，`switchFile('/w/song.mp3')` 后首个 rAF 与第二帧都只显示 `song.mp3` 的原生操作（「在 Paseo 内试听」/「使用其他应用打开」），不含旧「关闭预览」且无旧预览 iframe。
  4. **MFO-04**：`tests/ui-e2e/host-dom.tsx` `FileRecord` 增 `revision/urlRevision/releasedUrls`；`fixture.tsx` 所有真实 `file.url()` 入口计数入 `fixture.fileUrlCalls`（`host-dom` 的 `useFileUrl` 不再重复 push），`emitChanged` 递增 `record.revision`，`changeFile(path,newBytes?)` 可替换字节再发变更；`file.url()` 在 web 下发现缓存 `blobUrl` 的 `urlRevision !== revision` 时先 `URL.revokeObjectURL(old)` 并记录 `releasedUrls`，再用新字节新建 `Blob`/对象 URL（修订一致时复用缓存，行为兼容既有断言）。真实浏览器：小 PDF 自动预览后 `changeFile` 新版本，iframe `src` 改为新 blob，新 blob 文本含刷新标记，`URL.revokeObjectURL` 间谍与 `releasedUrls` 都记录旧 URL，`urlCalls` 增长；现有 `verify:ui` 24 项与 UI 结构契约按新手工路径更新并保留全部安全断言。
  5. **阶段二 224-M 精准同步**：仅经 `node scripts/sync-gates.mjs --apply --repos archived-session-cleanup,ctrl-click-explorer,paseo-mobile-file-open` 精准同步 224-M 定稿母版 `shared/private-text-redaction.ts`（SHA-256 `615c3d…`）与 475 条共享向量（`tests/path-redaction-vectors.json`，SHA-256 `728c35…`，较 220-M 新增 31 条 `d224-*` 混合文字 IDN/punycode、版本前缀域名、com1 类末标签整封遮蔽与非邮箱预发布版本保留向量）；生产代码零改动。既有 `tests/path-redaction-vectors.test.mjs` 展示/试听漏斗覆盖 `redactEmails:true` 与 `[邮箱已隐藏]` 占位、`email-default-kept` 按本仓始终遮蔽口径覆盖，475 条（新旧全部）逐条透明通过，未出现正常业务文本被误遮蔽；唯一旧断言漂移为 `tests/fix218a-redaction.test.mjs` 夹具计数硬编码 444（旧断言红：475 !== 444），核实为 224-M 向量从 444 增至 475 的明示契约更新，标题改为 `218-A/224-M: MFO vector fixture carries 475 entries including the 217-M and 224-M regressions` 并断言 475 且包含代表性 `d224-*` 向量；`220-M (444 vectors)` 行为用例标题保持且全部保持绿，历史文档记录保留。
- 验证级别：`auto`
- 自动化验证：
  - `tests/fix224b-mfo.test.mjs` :: `MFO-02 224-B: generic ALL-CAPS labels (ERROR:, AUDIO_ERROR:, EVENT:) are not filesystem errno and keep their reason`
  - `tests/fix224b-mfo.test.mjs` :: `MFO-02 224-B: EncodingError wins for decode failures even when the message starts with a label that looks like a code`
  - `tests/fix224b-mfo.test.mjs` :: `MFO-03 224-B: the native preview URL is owned by the exact file handle that produced it`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-04 224-B：小 PDF changed 后按新版本生成新 URL、释放旧 URL，自动预览原位刷新`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-03 224-B：原生预览 retarget 到新文件首帧不显示旧关闭/分享控件或旧预览`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-01 224-B：手动批准大 PDF 不用自动重读 hook，changed 撤销批准且全程零新增 file.url()`
  - `tests/ui-e2e/verify-ui.mjs` :: `MFO-01 224-B：手动批准大 PDF 的 URL 迟到结果在 changed 撤权后被丢弃，不重新显示旧内容`
  - `tests/ui-structure/file-panel.structure.test.tsx` :: `web large PDF (>20 MB) never mounts the auto-reloading useFileUrl hook; manual approval is one-shot and closes back to the gate`
  - `tests/fix218a-redaction.test.mjs` :: `218-A/228-M/229-1: MFO vector fixture carries 560 entries (487 baseline + 73 d229-* including U1, P2 and U5)`

### REQ-09：派单 228-B 阶段一 MFO-1 完整真实 libuv/POSIX 可读路径 fs errno 显式白名单与 Error.code 辅助识别
- 状态：`active`
- 来源：用户原始指令（2026-12-24 派单 228-B 阶段一，依据 `artifacts/self-check-204/final-zero-227-z2.md` MFO-1 终审立项）。**阶段一仅改工作树**：不提交、不推送、不发版、不改版本号/main/tag、不安装或重载插件、不改 `scripts/` 与共享脱敏母版/真实向量夹具（保持 `0.2.10` / `0.22.4`）。
- 原始需求：`shared/file-actions.ts` 补齐完整真实 libuv/POSIX 可读路径文件系统 errno 白名单，至少加入 `ESTALE`、`EREMOTEIO`、`ENOMEDIUM`、`ENXIO`、`ENODATA`、`ENOBUFS`、`EWOULDBLOCK`、`EMLINK`、`ENOLCK`、`ETXTBSY`、`EBADMSG`、`EUCLEAN`，并核对 Node `os.constants.errno` 补全其余真实 fs errno；同时支持从 `Error.code` 辅助识别已知 fs errno；保持显式白名单不回退宽正则，`ERROR:`/`AUDIO_ERROR:`/`EVENT:` 等非 fs 标签仍保留原因；同步 `tests/path-redaction-vectors.test.mjs` 本地镜像；两漏斗全矩阵回归，含无路径消息中出现 `decode` 词时不误报设备解码失败。
- 验收场景与真实宿主契约：
  1. **显式白名单完整且克制**：`FS_GENERIC_ERRNO_CODES` 保留 9 个专门中文映射 errno（EACCES/EPERM/EBUSY/ENOENT/EMFILE/ENFILE/EIO/EISDIR/ENOTDIR）与既有 27 个通用 errno，新增 `ESTALE/EREMOTEIO/ENOMEDIUM/EMEDIUMTYPE/ENXIO/ENODATA/ENOBUFS/EWOULDBLOCK/EMLINK/ENOLCK/ENOLINK/EMULTIHOP/EREMOTE/ETXTBSY/EBADMSG/EUCLEAN/ERANGE/ENOTTY/EILSEQ/EPROTO/EDEADLOCK`；集合是静态显式名字，不使用宽泛 `E[A-Z]+:` 正则；仅 socket/IPC/DNS/进程控制/数学类 errno 不纳入，避免把非文件系统失败误报为读取失败。核对 Node `os.constants.errno`（Windows Node v24 报告 134 项含 POSIX 与 WSA 网络码）：本白名单覆盖其中 fs 可读路径相关项及跨平台 libuv/POSIX 补充项（Windows 常量表缺失的 Linux/NFS/远程 fs errno 由显式名字补齐）。
  2. **两漏斗全矩阵**：`sanitizeUiErrorMessage`（展示）与 `playbackErrorMessage`（试听）对 `Error` 与纯字符串两种输入、全部专门/通用白名单 errno 都输出固定中文指引（专门映射优先，其余为通用「读取文件失败，请稍后重试或使用其他应用打开。」），`操作失败：` 英文回退不出现、路径/邮箱/凭据仍按共享漏斗脱敏、输出 ≤300 且再次进入漏斗幂等。
  3. **Error.code 辅助**：抛出对象为 `Error` 且 `.code` 是同一显式白名单成员（或字面 `UNKNOWN` 哨兵）时，即使 `message` 没有 `CODE:` 前缀、也没有绝对路径，仍按该 errno 分类（专门映射优先，否则通用中文）；消息文本里更具体的 errno 前缀优先于 `.code`。非白名单 `.code`（`ERROR`/`AUDIO_ERROR`/`EVENT`/`EXCEPTION`/`EZZZ`/`ERR_INVALID_ARG_TYPE` 等）不被识别，仍保留普通原因；`EncodingError` 仍优先返回设备解码提示。
  4. **decode 词不误报**：含真实 fs errno（文本前缀或 `Error.code`）但无绝对路径的消息即使包含 `decode`/`decode playlist.mp3`/`failed to decode audio frame`，两漏斗仍归读取失败中文，不落入 `/decode/i` 的设备解码提示；普通非 fs 的 `ERROR: Failed to decode audio stream`/`AUDIO_ERROR: …`/`EVENT: unable to decode frame` 仍按既有契约给解码提示。
  5. **本地镜像同步**：`tests/path-redaction-vectors.test.mjs` 的 `FS_GENERIC_ERRNO_CODES` 镜像逐项同步生产集合（不改共享母版/`tests/path-redaction-vectors.json` 夹具）；既有 475 条向量与 `file-actions`/`fix224b-mfo` 回归全部保持通过。
- 验证级别：`auto`
- 自动化验证：
  - `tests/fix228b-mfo-errno.test.mjs` :: `MFO-1 228-B: the whitelist is explicit and complete for the real fs errno matrix (no duplicate entries)`
  - `tests/fix228b-mfo-errno.test.mjs` :: `MFO-1 228-B: every whitelisted fs errno maps both funnels to its fixed Chinese guidance and hides paths, for Error and plain-string inputs`
  - `tests/fix228b-mfo-errno.test.mjs` :: `MFO-1 228-B: pathless messages containing "decode" still classify by fs errno in both funnels (no false decode verdict)`
  - `tests/fix228b-mfo-errno.test.mjs` :: `MFO-1 228-B: Error.code carrying a known fs errno is recognized even when the message has no errno prefix and no absolute path`
  - `tests/fix228b-mfo-errno.test.mjs` :: `MFO-1 228-B: non-fs labels / non-whitelisted codes are NOT captured by Error.code or a broad regex`

  - `tests/ui-e2e/verify-ui.mjs` :: `228-B MFO-1 桌面宽屏：真实 ESTALE/EWOULDBLOCK 等新 errno 读取错误（无路径、消息含 decode）渲染通用读取失败中文而非解码失败`

### REQ-10：派单 228-B 阶段二 同步 228-M 母版（PEM 私钥整块遮蔽与 487 向量）及 MFO 回归
- 状态：`active`
- 来源：用户原始指令（2026-12-24 派单 228-B 阶段二；228-M 定稿母版与 `fix-228m/report-228m.md`，在本仓 228-B 阶段一已审核通过的工作树上提交推送 `origin dev`）。**不发版**：不改版本号/main/tag，不安装或重载插件，保持 `0.2.10` / `0.22.4`。
- 原始需求：只对 `archived-session-cleanup,ctrl-click-explorer,paseo-mobile-file-open` 执行 `node scripts/sync-gates.mjs --apply --repos ...` 同步 228-M 母版，不改其他仓；更新受影响的向量计数与文档；各仓补 PEM 私钥整块遮蔽回归（ASC 另补 SDK 诊断日志隐藏非主目录绝对路径）；不削弱旧断言；MFO 全套门禁含全量 `npm test`。
- 验收场景与真实宿主契约：
  1. **母版与夹具精准同步**：`shared/private-text-redaction.ts` 与模板 SHA-256 `13a1fb2628dffe8560e439c0331f41fac309b2d61801c3f612d5d7a80b76587e` 一致；`tests/path-redaction-vectors.json` 与模板 SHA-256 `a494b1f3b19b2a2e1f578bc606237b9482c13d98a497c1cb6b6255358661255a` 一致，487 条（既有 475 条逐字保留 + 12 条 `d228m-*`）；`sync-gates.mjs --check --repos <三仓>` 全绿。本仓无 `server/local-daemon-connection.ts`，SDK 诊断日志白名单同步由 ASC 承载。
  2. **PEM 私钥整块回归（两生产漏斗）**：新增 `tests/fix228b-stage2-redaction.test.mjs`，全合成假密钥（解码为 NOT a real private key）含 `BEGIN RSA PRIVATE KEY`、多行体、仅 12 字符短末行 `YXRlcmlhbC4=` 与 `END`。`sanitizeUiErrorMessage` 与 `playbackErrorMessage`（本仓展示漏斗会把换行/制表符折叠为单行空格后交共享权威）均把整块替换为**单个** `[redacted]` 占位，前缀/后缀说明保留、恰好一个占位、≤300、幂等，`BEGIN/END`/各体行/短末行零残片；未闭合截断 `BEGIN OPENSSH PRIVATE KEY` 头及后续 PEM 形状负载 fail-closed 不外泄；公开 `CERTIFICATE`/`PUBLIC KEY` 材料保持可读不被误遮。
  3. **向量全量回归与表示差异契约**：`tests/fix218a-redaction.test.mjs` 旧计数断言按新契约更新为 487 并追加代表性 `d228m-*` ID；`tests/path-redaction-vectors.test.mjs` 对 `d228m-*` 仅将 `mustContain` 与生产输出同时折叠空白以匹配本仓既有单行化；`mustNotContain`（PEM 敏感片段/路径/邮箱/凭据占位不得出现）仍对生产原始输出逐字检查。390 字保存型公钥负控 `d228m-pem-public-keys-preserved` 因本仓 300 字历史上限只容下前两完整公钥块与第三块头部，断言输出恰为 300 且以标准 `…` 结束、前三块头/前两完整块保留、绝不出现 `[redacted]`/`[REDACTED]` 凭据占位；其余 486 条 mustContain 原样逐条通过。
- 验证级别：`auto`
- 自动化验证：
  - `tests/fix228b-stage2-redaction.test.mjs` :: `228-B stage2 MFO: PEM private-key block including its short final line is replaced whole by both production funnels`
  - `tests/fix228b-stage2-redaction.test.mjs` :: `228-B stage2 MFO: unclosed/truncated PEM header is fail-closed and non-private CERTIFICATE/PUBLIC blocks stay readable`
  - `tests/fix218a-redaction.test.mjs` :: `218-A/228-M/229-1: MFO vector fixture carries 560 entries (487 baseline + 73 d229-* including U1, P2 and U5)`

## 非目标与显式取舍

- 纯客户端插件，无服务端进程；提供文件的主机无需额外设置（OVERVIEW 明示）。
- 压缩包/电子书/WMA/3D 模型等无可用操作的格式不接管，交还 Paseo 默认处理。
- 真机独有解码/预览体验依设备而异，部分格式尚未逐项实机验证（REQ-01/03 hybrid）。
- 本次 51-D 仅推 dev，不发版、不改版本号、不动 main、不打 tag、不安装/重载插件或重启 Paseo。

## 需求变更记录

- `2026-12-24`（派单 228-B 阶段二，基线 dev `b488c71` / v0.2.10，普通提交并推送 `origin dev`，不改版本号/main/tag、不发版/不重载插件）：经 `node scripts/sync-gates.mjs --apply --repos archived-session-cleanup,ctrl-click-explorer,paseo-mobile-file-open` 精准同步 228-M 定稿母版 `shared/private-text-redaction.ts`（`13a1fb26…`）与 `tests/path-redaction-vectors.json`（`a494b1f3…`，487 条，新增 12 条 `d228m-*`）。新增 `tests/fix228b-stage2-redaction.test.mjs` 两条回归：合成假 RSA PEM（含 12 字符短末行）经 `sanitizeUiErrorMessage`/`playbackErrorMessage` 整块为单个 `[redacted]`、保留前后文、≤300、幂等、零头尾/体行/短尾残片；未闭合截断 OPENSSH 头 fail-closed；公开证书/公钥保留可读。旧计数断言 `fix218a-redaction.test.mjs::218-A/224-M...475...` 按新契约改名为 `218-A/228-M/229-1: MFO vector fixture carries 560 entries (487 baseline + 73 d229-* including U1, P2 and U5)` 并断言 487 + 代表性 `d228m-*` ID；同步本文件三处绑定名。`path-redaction-vectors.test.mjs` 仅为 `d228m-*` 适配 MFO 先折叠换行的表示差异与 `d228m-pem-public-keys-preserved` 在 300 字上限下第三块被标准 `…` 截断的可见性断言，原始输出 `mustNotContain` 零削弱，其余旧向量断言零改动。同步 OVERVIEW Unreleased 与本文件 REQ-10/最后更新；证据 `artifacts/self-check-204/fix-228b/stage2/`（不入 Git）。

- `2026-12-24`（派单 228-B 阶段一，基线 dev `b488c71` / v0.2.10，仅改工作树，不提交/不推送/不发版/不改版本号/main/tag/母版与向量夹具）：**MFO-1（先红后绿）** `shared/file-actions.ts` 补全显式 libuv/POSIX 可读路径 fs errno 白名单（原 27 通用项之外新增 21 项，含派单点名的 ESTALE/EREMOTEIO/ENOMEDIUM/ENXIO/ENODATA/ENOBUFS/EWOULDBLOCK/EMLINK/ENOLCK/ETXTBSY/EBADMSG/EUCLEAN 及 EDEADLOCK/EMEDIUMTYPE/ENOLINK/EMULTIHOP/EREMOTE/ERANGE/ENOTTY/EILSEQ/EPROTO），新增 `fsErrorCodeFromError` 仅认同一白名单/UNKNOWN 的 `Error.code` 作为辅助分类，展示与试听两漏斗共用且 `playbackErrorMessage` 把原始错误交给展示漏斗以保留 `.code`；`ERROR:`/`AUDIO_ERROR:`/`EVENT:` 等仍保留原因。同步 `tests/path-redaction-vectors.test.mjs` 本地镜像。新增 `tests/fix228b-mfo-errno.test.mjs` 5 条确定性回归（全矩阵两漏斗×Error/字符串、无路径 decode 误报、Error.code 辅助、非 fs 标签反例与 EncodingError 优先）：旧代码 3 失败/2 通过（ESTALE 等展示英文回退、无路径 decode 被误报、Error.code 未识别）→ 修后全绿；既有 file-actions/fix224b/475 向量合计 994 条保持通过。同步 OVERVIEW Unreleased 与本档案 REQ-09/最后更新；证据 `artifacts/self-check-204/fix-228b/mfo/`（不入 Git）。

- `2026-12-24`（派单 224-B 阶段二，基线 dev `a9d2a0b` + 阶段一未提交改动 / v0.2.10，仅推 `origin dev`，不发版、不改版本号/main/tag）：经精准 `sync-gates.mjs --apply --repos archived-session-cleanup,ctrl-click-explorer,paseo-mobile-file-open` 同步 224-M 定稿母版 `shared/private-text-redaction.ts`（SHA-256 `615c3d…`）与 `tests/path-redaction-vectors.json`（SHA-256 `728c35…`，475 条，新增 31 条 `d224-*`）；生产代码零改动，MFO 展示/试听漏斗对 475 条共享向量逐条通过，确认混合文字 IDN/punycode/版本前缀/com1 类末标签整封遮蔽收紧符合母版契约且非邮箱预发布版本等正常业务文本未被误伤；唯一旧测试漂移 `fix218a-redaction.test.mjs` 夹具计数 444→475，更新标题/计数并追加代表性 `d224-*` ID 断言，其他 220-M/218-B/215-B 断言零修改全绿；同步更新本文件 REQ-08/绑定/变更记录、顶栏摘要与 `OVERVIEW.md` Unreleased；证据 `artifacts/self-check-204/fix-224b/paseo-mobile-file-open/stage2-*.log`（不入 Git）。
- `2026-12-24`（派单 224-B 阶段一，基线 dev `a9d2a0b` / v0.2.10，仅改工作树，不提交/不推送/不发版/不改版本号）：**MFO-01（先红后绿）** `client/file-panel.tsx` 手动批准大 PDF 改 `ManualWebPdfPreview` 一次性 `file.url()` 并引入可同步撤销的批准令牌，`changed` 撤权丢弃迟到结果；旧代码真实浏览器红（changed 后 `urlCalls:1` 新增整文件读取，批准挂载 useFileUrl hook）→ 修后两条新浏览器用例绿、`verify:ui` 28/28。**MFO-02（先红后绿）** `shared/file-actions.ts` `FS_CODE_RE` 替换为显式 errno 白名单 + `UNKNOWN` 扫描，`playbackErrorMessage` 先判 `EncodingError`；旧代码 2 条单测红（ERROR:/AUDIO_ERROR: 被误归通用读取失败、EncodingError 被覆盖）→ 修后绿，既有 ELOOP/ENOSPC/UNKNOWN 与 decode 路径 EACCES 回归保留。**MFO-03（先红后绿）** `PanelState` 增 `previewOwner`，`run('preview')` 绑定产生 URL 的句柄，`file-panel.tsx` 仅当 owner===当前 file 才渲染原生预览；旧代码面板单测红（owner undefined）、真实浏览器 iOS 模拟首帧 raf1 红（`["关闭预览","使用其他应用打开"]` 配新文件名）→ 修后绿。**MFO-04（先红后夹具改动转绿）** 浏览器夹具增 revision/urlRevision/releasedUrls 与 `changeFile`，`changed` 后新 revision `file.url()` 释放旧对象 URL 并生成新 blob；旧夹具红（`changeFile is not a function`）→ 修后小 PDF 正向刷新用例绿。既有 node 单测 975/975、UI 结构 9/9、真实浏览器 28/28；UI 结构原“批准触发 useFileUrl”断言按新契约改为“批准触发一次 file.url() 且从不挂 useFileUrl hook”，安全断言保留。证据 `artifacts/self-check-204/fix-224b/paseo-mobile-file-open/`（不入 Git）。
- `2026-12-24`（派单 220-A 阶段二，基线 dev `cff7793` / v0.2.10，仅推 `origin dev`、不发版、不改版本号）：经 `sync-gates --apply --repos paseo-mobile-file-open` 同步 220-M 共享母版 `shared/private-text-redaction.ts`（SHA-256 `f165b1e5…`）与 `tests/path-redaction-vectors.json`（SHA-256 `a711ddcb…`，444 条）；`tests/fix218a-redaction.test.mjs` 补 220-M 组经 `sanitizeUiErrorMessage`/`playbackErrorMessage` 精确断言五类输入并幂等，旧 217-M 副本先红后同步转绿；当前夹具计数/标题更新 444（历史 218-A 的 353 与 215-A 的 292 记录保留）。新增 REQ-07 与绑定、`OVERVIEW.md` Unreleased 同步；证据 `artifacts/self-check-204/fix-220a/stage2/`（不入 Git）。


- `2026-12-24`（派单 218-A / 阶段二终轮收敛根治，基线 dev `26fe940` / v0.2.10，只推 dev、不发版、不改版本号、不打 tag、不安装/重载线上插件）：① **217-M 母版同步** `sync-gates --apply --repos paseo-mobile-file-open` 同步 `shared/private-text-redaction.ts` 与 353 条向量；新增 `tests/fix218a-redaction.test.mjs` 3 条覆盖连字符后缀、ASCII+IDN 域、CJK 紧邻、atext（含 `/` 过遮）与引号本地部经显示漏斗/试听未知兜底整封遮蔽并保留资产/版本号；既有 `tests/file-actions.test.mjs` MFO-01 URL 路径内嵌邮箱断言按 217-M atext 过遮口径更新。② **MFO-Z2-01** `client/panel-operations.ts` 维护权威同步 `snapshot`，所有 `write` 先更新快照再 `view.set`；`handleChanged` 据快照/activeOps 退役并显式写 `previewUrl:null`；`tests/panel-operations.test.mjs` 新增延迟提交最坏时序回归（旧代码最终保留旧 URL 红 → 修复后 null 绿）。③ **MFO-Z2-03** `tests/ui-e2e/host-dom.tsx` `useFileUrl` 按真实 SDK 0.22.4 复制 `{file,read,state}` 键控与 generation 守卫；`tests/ui-e2e/fixture.tsx` 添加挂起 URL 控制与 `UrlProbe`；`verify-ui.mjs` 新增三条真实浏览器回归（旧替身下切换同帧首帧 ready 旧 URL / 迟到 URL 覆盖删除错误均红 → 修复后 24/24 绿）。④ **MFO-Z2-02** `OVERVIEW.md` 215-A/218-A 归入 Unreleased 并恢复 v0.2.10 历史原文；`REQUIREMENTS.md` 合并 207-D 断行、补 REQ-06 与绑定。证据见 `artifacts/self-check-204/fix-218a/`（不入 Git）。

- `2026-12-24`（派单 215-A / 阶段二收敛根治，基线 dev `4d388f1` / v0.2.10，只推 dev、不发版、不改版本号、不打 tag、不安装/重载线上插件）：**EMAIL-01** `sync-gates --apply --repos paseo-mobile-file-open` 同步 213-M 共享母版 `shared/private-text-redaction.ts` 与 292 条向量；`DISPLAY_REDACTION` 已显式 `redactEmails: true`/占位 `[邮箱已隐藏]`，本仓不改共享规则字符串、不加局部后置补丁。`tests/file-actions.test.mjs` 新增 3 条生产出口回归：① `sanitizeUiErrorMessage` 对句末 `.`/`-`/省略点、`**...**`、反引号、中文紧邻、弯引号、`o'brien@`、`alice!@`、36/64 字本地部、40 字域名标签、数字域 `user@163.com.`、多地址混排全部整封遮为 `[邮箱已隐藏]` 并保留外部标点、幂等零残片，`playbackErrorMessage` 对 `AudioContext unavailable: user bob@example.org.` 正确保留句点；② 0..360 字全部前缀扫描 + `**` 包装跨 300 字上限，先遮后截零完整地址/零 local/domain/`@` 残片且普通长度占位完整；③ `icon@2x.webp`、`sprite@3x.png`、`assets/icon@2x.png`、`left-pad@1.3.0-rc`、`mypkg@1.2.3-rc.1` 保持可读、不误遮。旧共享件上 3/3 红（`artifacts/self-check-204/fix-215a/40-mfo-red-old-shared.log`），重新同步后 3/3 绿（`42-mfo-green-new-shared.log`）；`tests/path-redaction-vectors.test.mjs` 292 条向量与 `file-actions`/`panel-operations` 全量定向 652/652 绿；REQ-01 验收 6 与测试绑定、向量夹具注释同步 292；证据日志在 `artifacts/self-check-204/fix-215a/`（不入 Git）。
- `2026-12-24`（派单 207-D，MFO-01 必修 + MFO-02 环境对齐；基线 dev `2497f47` / v0.2.10，仅推 dev，不改版本号、不发版、不打 tag、不安装/重载插件）：**MFO-01 普通邮箱遮蔽先红后绿**——`shared/file-actions.ts` 的 `DISPLAY_REDACTION` 新增 `redactEmails: true` 与 `emailPlaceholder: '[邮箱已隐藏]'`，一处配置覆盖 `sanitizeUiErrorMessage`、`playbackErrorMessage` 未知兜底、`WebPdfPreview` 与 `panel-operations` preview/share/audio 真实出口；保留 `[路径已隐藏]`/`[redacted]`/URL userinfo 先按凭据处理、先脱敏后 300 上限与 `…` 截断、幂等、正常 URL/MIME/插件中文不误伤。REQ-01 验收 3④ 删除「邮箱默认关」旧口径、新增验收 4（SELF-CHECK v2.2 规则 4）与验收 5/REQ-05 同步；新增 4 条 `file-actions` 生产漏斗单测、1 条 `panel-operations` 真实出口单测、2 条 `verify:ui` 真实浏览器 MFO-01 像素/零泄漏断言，全部列入 REQ-01 绑定。共享夹具 `tests/path-redaction-vectors.json` 与母版保持逐字节一致；`tests/path-redaction-vectors.test.mjs` 仅对 plain vector `email-default-kept` 按本仓显示漏斗覆盖期望（禁明文邮箱、必须 `[邮箱已隐藏]`、幂等），显式 `options` 向量仍直测共享模块默认语义。红基线：旧代码 MFO-01 回归 5 项 4 红 1 绿（alice/bob 明文、跨 300 截断残片、preview 出口泄露）；修后 MFO-01 5/5、全量 node 549/549、向量 476/476、UI 结构 9/9、真实浏览器 verify:ui 21/21。**MFO-02 SDK/底线/文档对齐**——`package.json` `@getpaseo/plugin` `0.22.3`→`0.22.4`（npm install 重生成 `package-lock.json` 并补齐传递 client/protocol/relay 0.22.4，`node_modules` 对齐）；`paseo-plugin.json` `requirements.paseo` `>=0.22.2`→`>=0.22.4`；`sync-gates --apply --repos paseo-mobile-file-open` 同步 `scripts/check-host-compile.mjs`、`scripts/check-docs.mjs`；OVERVIEW 现时态/Unreleased、REQ-05 与 `index.client.tsx`/`shared/file-actions.ts`/`tests/ui-e2e/*` 现时态注释同步 0.22.4，历史条目与旧复核锚点保留。证据（红/绿/门禁日志）见 `artifacts/self-check-204/fix-207d/paseo-mobile-file-open/`。

- `2026-12-23`（派单 152-A 前置分批对齐，基线 dev `6768fbc` / v0.2.9，仅推 dev 不发版）：`package.json` 的 `@getpaseo/plugin` 由精确 `0.22.2` 升 `0.22.3`，`package-lock.json` 同步；`paseo-plugin.json` 的 `requirements.paseo` 保持 `>=0.22.2`；OVERVIEW 现时态 SDK 叙述与 REQ-05 同步到 0.22.3，历史条目保留。未改业务代码/版本号/母版；本阶段只跑 typecheck/build:check(本机 0.22.3)/check-docs/check-requirements，完整套件待主控安排。

- `2026-12-23`（派单 144，基线 dev `2827abb`，仅推 dev 不发版、不改版本号、不打 tag）：**MFO-Z2-01/02 根治＋接入共享私有文本脱敏**——新增 `shared/private-text-redaction.ts`（sync-gates 母版同步）作为路径/凭据/邮箱唯一规则来源；`shared/file-actions.ts` 删除本仓 `ABS_PATH_SOURCE`/`QUOTED_ABS_PATH_RE`/`redactUnquotedAbsolutePaths` 及 URL/令牌/键值正则，仅在共享模块之上保留 HOST 文案表、模板锚定、fs 码中文映射、`/decode/i` 先行判断（路径探测改由共享 `redactPaths` 完成）、单行/空白压缩、`操作失败：` 前缀、300 上限与历史占位 `[路径已隐藏]`/`[redacted]`；先脱敏后截断由共享保证。`playbackErrorMessage` 与 `sanitizeUiErrorMessage` 回退链、`panel-operations.ts` 两条真实出口、`file-panel.tsx` 二次收口语义不变。同步 237 条统一向量夹具：向量测试对普通向量仍跑真实 `sanitizeUiErrorMessage`（fs 映射向量断言精确中文、凭据占位 `[redacted]` 归一后比对），带 `options` 的共享模块可选模式向量按显式选项直测共享函数；长前缀改为中性重复词以真实跨过截断边界。先红后绿：旧实现 `panel-operations` D144-N 回归红 + 真实无头浏览器 14 项后 D144-N 红（实测界面原样残留 `Files (x86)\Secret App\bin\run.exe`、`O'Brien` 路径片段与 `PGPASSWORD=syntheticPGPASS123`）→ 修后 `panel-operations`/`file-actions`/向量单测 534/534、真实浏览器 19/19 全绿（新增 D144-N 像素与零泄漏断言）。证据见 `artifacts/self-check-133/fix-144/`。
- `2026-12-22`（派单 139 补充，基线 dev `c815f0e`，仅推 dev 不发版）：**三仓统一路径脱敏验收样例**——20 条合成样例复制入仓 `tests/path-redaction-vectors.json` 作夹具（运行时不引用仓外文件），`tests/path-redaction-vectors.test.mjs` 逐条断言 mustNotContain/mustContain/幂等，并为每条加自适应长前缀使路径跨越本仓 300 字符截断边界（先脱敏后截断、零残片）。按规则修复全角标点硬边界：无引号路径起点字符类与续段分隔符纳入 ，。；：！？、，路径止于全角标点，指引正文「，请检查权限后重试」保留（不写样例特判）。先红后绿：win-cjk-guidance base 1 红（39/40，guidance 被吞）→ 修后样例 40/40、单测 57/57 全绿。REQ-01 验收 3④ 补全角硬边界口径并补绑 3 条。证据见 `fix-139/mfo-vectors-*.log`。
- `2026-12-22`（派单 139 返工 R1，基线 dev `db15a7d`，仅推 dev 不发版）：**无引号含空格绝对路径漏遮根治**——主控实测 `failed reading C:\Users\bob smith\My Docs\a.txt now` 残留 `smith\My Docs\a.txt`、`bad /home/bob/x y.txt` 残留 `y.txt`（旧扫描器遇空格即停）。`shared/file-actions.ts` 新增 `redactUnquotedAbsolutePaths` 跨空格延伸扫描：绝对路径起点后，后续段含路径分隔符/带扩展名文件名/中文目录名即连同空格一并遮掉，遇普通词（now/failed 等散文）、明确分隔符、URL 协议头或行尾停止；宁多遮不漏。Windows 正反斜杠/UNC/file:///POSIX 全覆盖；正常 URL（含路径后紧跟的 URL）、`and/or`、`audio/mpeg`、插件中文提示不误伤；幂等、先脱敏后截断不变。先红 2 用例（泄漏逐字复现）→ 修后单测 57/57、结构 9/9、真实浏览器 18/18（新增主控原文形状桌面像素断言）。REQ-01 验收 3④ 口径更新并补绑 3 条。证据见 `fix-139/mfo-r1-*.log`。
- `2026-12-22`（派单 139，基线 dev `4da97c3`，仅推 dev 不发版、不改版本号、不打 tag）：**MFO-R47-01 先红后绿根治**——`shared/file-actions.ts` 唯一错误漏斗新增 fs 错误码分类（EACCES/EPERM/EBUSY/ENOENT/EMFILE/ENFILE/EIO/EISDIR/ENOTDIR + 通用 E*/UNKNOWN）、宿主固定文案补全（新增 6 串，共 10 串，均附真实 0.22.2 宿主源码位置）、模板串锚定模式（传输不完整/请求超时族）、未知错误绝对路径脱敏（引号内含空格/中文路径整体替换为 `[路径已隐藏]`，先脱敏后截断）与 `操作失败：` 中文前缀；`playbackErrorMessage` 的 `/decode/i` 宽匹配让位于 fs 分类（文件名含 decode 反例锁定）；中文结果幂等、删除路径语义不变。纠正 137-D 失真声称（源码注释、REQ-01 验收 3、fixture 注释；OVERVIEW 未发布条目经 grep 核实无该声称，补 139 条目）。测试夹具新增 390 宽 paneWidth 控制。红基线：单测 11 红 + 结构 1 红 + 浏览器 1 红；绿：单测 55/55、结构 9/9、浏览器 17/17。REQ-01 验收 3 重写并补绑 12 条。证据见 `artifacts/self-check-133/fix-139/`（不入 Git）。
- `2026-12-22`（派单 137-D，基线 dev `53cf0c0` / v0.2.9，仅推 dev 不发版、不改版本号、不打 tag）：① **MFO-R46-01 先红后绿根治**——`shared/file-actions.ts` 新增单一权威 `HOST_ERROR_MESSAGES` 映射表，由 `sanitizeUiErrorMessage` 在通用清理前先行翻译（`Object.hasOwn` 防继承键），因此 `client/panel-operations.ts:173` 的音频/非音频两个出口与 `client/file-panel.tsx:39` 的二次收口全部覆盖，无需在各出口重复硬编码；映射 4 串均经真实 0.22.2 宿主 web bundle 第一手核实，删除路径与不可达串刻意排除。旧代码单测 5 红（英文原文直出）+ 真实浏览器 1 红（等待中文超时）→ 修后单测 46/46、真实浏览器 15/15 全绿（新增 2 项像素可见检查）。② **MFO-R46-02 文档纠偏**——OVERVIEW:7 改为「超 10MB 音频读取前直接拒绝、从不加载」，OVERVIEW:9 改为「≤20MB 自动加载 web PDF 变更时宿主 `useFileUrl` 原位替换 URL、预览不收起；仅已批准大 PDF 与原生预览收起」，REQ-04 新增验收 4 锁定该口径。③ **测试替身保真度修正**——`tests/ui-e2e/fixture.tsx` 删除错误改抛真实 `PluginFileDeletedError` 实例（此前为带 name 的普通 Error，与生产 `instanceof` 判据不一致，会在「面板挂载到已删除文件」时漏出英文删除文案），并新增 `failNextRead` 注入真实宿主读取失败串。④ **C1 底线抬升**——`paseo-plugin.json` `requirements.paseo` `>=0.22.0` → `>=0.22.2`（手改），OVERVIEW 现时态底线同步。⑤ **母版对齐**——`sync-gates --apply` 同步 5 个门禁脚本 + release/release-selftest + `package.json paseoGates.sanitizers`。REQ-01 新增验收 3 并补绑 8 条、最近实测补 0.22.2 复核；REQ-04 新增验收 4 并补绑 2 条；REQ-05 最近实测更新为 2026-12-22。证据见 `artifacts/self-check-133/fix-137d/`（不入 Git）。
- `2026-12-21`（派单 120-D）：仅推 dev 不发版，根治 `audit-117-g3.md` §2.4 五项并定向同步共享门禁母版（`check-docs.mjs`、`check-log-sanitize.mjs`）。`G3-MFO-01`：SDK 精确对齐 `@getpaseo/plugin` `0.22.2` 并同步 lockfile，`requirements.paseo` 保持 `>=0.22.0`，同步 OVERVIEW/REQ-05 及 `tests/ui-e2e/*` 注释。`G3-MFO-02`：维护绑定 `file` 的删除态标志，Web PDF 删除后小/大分支均彻底收起 220px 边框占位框及「加载 PDF 预览」「关闭预览」按钮。`G3-MFO-03`：音频试听预检查补 `Number.isFinite`/非负，并在 `readBytes()` 返回后立即复核 `bytes.byteLength` 防滞后/增长绕过。`G3-MFO-04`：`shared/file-actions.ts` 新增 `sanitizeUiErrorMessage` 统一压缩单行、脱敏 URL 凭据/查询串与常见令牌、限长 300 字符。`G3-MFO-05`：`index.client.tsx` 移除过时 `>=0.21.5`/`>=0.21.2` 注释。先红后绿（红基线 `artifacts/self-check-0222/fix-120-d/red-baseline.log`）。

- `2026-12-20`：派单 82-B2（R26 G7+G9）：新增真实浏览器 UI E2E 门禁 `verify:ui`（`tests/ui-e2e/`，playwright-core + react-dom 仅 devDependencies，PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1，回退系统 Edge 无头）并串入 `npm test`。忠实 0.22.1 PluginFilePanelHost 有界壳体（flex:1,minHeight:0）与 web DocumentFrame blob-only iframe 契约经真实宿主 web bundle 核验；桌面宽屏 + 420px 窄分屏下 12 项真实点击与像素断言检查连跑 5 次 0 失败。REQ-01/02/03/04 补齐真实浏览器绑定；G9：REQ-03 以诚实字面日期 2026-12-20 补齐最近实测（OVERVIEW 未载明 iOS 实机历史日期，不编造；iOS 真机逐项走查待用户确认）。
- `2026-12-20`：派单 76-C（四机升级 Paseo 0.22.1 后 SDK 对齐，仅推 dev 不发版）：devDependency `@getpaseo/plugin` 0.22.0 → 0.22.1，lock 同步（未引入 zod-aot）；OVERVIEW.md:3 现时态 SDK 叙述同步 0.22.1，OVERVIEW Unreleased 追加 76-C 条目；REQ-05 现时态口径同步 0.22.1，REQ-01 最近实测加注 0.22.1 复核（历史 changelog 原文保留）。真实 0.22.1 宿主只读核验：21/21 锚点 PASS（含三条 playAudio 错误文案、createPlayAudio、PluginFileDeletedError）；SDK client/contracts.d.ts 与 server/lifecycle.d.ts 与 0.22.0 字节级一致。运行时零改动，测试绑定不变。
- `2026-12-20`：派单 51-D 根治 r1-audit-G4 一项 —— REQ-05（G4-03 OVERVIEW.md:3 现时态 SDK 叙述对齐 0.22.0，保留历史 changelog）。同步建立本需求档案（Dimension 0）。
- `2026-12-20`：首次建立 REQUIREMENTS.md，依据 OVERVIEW.md 与 r1-audit-G4.md 忠实还原 REQ-01–04 原始需求并绑定既有通过测试（历史还原条目显式标注待用户核对）。
