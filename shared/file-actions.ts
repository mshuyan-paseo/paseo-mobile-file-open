import { redactPaths, redactPrivateText } from "./private-text-redaction.ts";

/** Audio formats with a “listen” button on every client that provides `playAudio`. */
const AUDIO_MIME_TYPES: Readonly<Record<string, string>> = {
  wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac',
  flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff', ogg: 'audio/ogg', opus: 'audio/ogg',
};
export const AUDIO_EXTENSIONS: readonly string[] = Object.keys(AUDIO_MIME_TYPES);
const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', 'wmv', '3gp'];
const DOCUMENT_EXTENSIONS = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key'];
const IMAGE_EXTENSIONS = ['heic', 'heif', 'tif', 'tiff', 'psd'];

/**
 * Extensions the file panel takes over on `platform`: only formats that get a preview or a listen
 * button there (see `canPreview`), so the panel never opens just to show a file name. The web
 * client previews PDF only; native clients also preview video, office documents and images.
 * `canPlayAudio` tells whether the client provides `playAudio`; without it the panel could offer
 * nothing for an audio file, so no audio format is taken over.
 */
export function handledExtensions(platform: string, canPlayAudio: boolean): string[] {
  const audio = canPlayAudio ? AUDIO_EXTENSIONS : [];
  return platform === 'web'
    ? [...audio, 'pdf']
    : [...audio, ...VIDEO_EXTENSIONS, 'pdf', ...DOCUMENT_EXTENSIONS, ...IMAGE_EXTENSIONS];
}

export function audioMime(extension: string): string | null {
  const ext = extension.toLowerCase().replace(/^\./, '');
  return Object.hasOwn(AUDIO_MIME_TYPES, ext) ? AUDIO_MIME_TYPES[ext]! : null;
}

export const MAX_UI_ERROR_CHARS = 300;

/**
 * Fixed English prose the current 0.22.4 host throws on a NON-delete read / play / share
 * failure, mapped to friendly Chinese (MFO-R46-01 dispatch 137-D; extended by
 * MFO-R47-01 dispatch 139). Verified first-hand in the real host (asar daemon +
 * `app-dist/_expo/static/js/web`); original anchors: `artifacts/self-check-133/fix-139/host-probe*.log`
 * (0.22.2), re-verified against the real 0.22.4 host by audit-205-c §1.3.
 * - `readFile` / `readFileConditional`: the defensive no-error-no-file branch throws
 *   `File unavailable.`. A daemon error is rethrown VERBATIM (`if(n.error)throw new
 *   Error(n.error)`), and the daemon's `getErrorMessage` returns `error.message`
 *   unchanged while `openFileForRead` is a bare `fs.open` — so Node fs errors
 *   (EACCES/EBUSY/…) reach the panel as raw English WITH the absolute path. They are
 *   classified by `FS_ERROR_MESSAGES` below, NOT normalized to `File unavailable.`
 *   (the 137-D claim to the contrary was false; corrected by dispatch 139).
 * - web audio engine without an AudioContext constructor → `AudioContext unavailable`
 * - `createPluginAudioOutput().play` with no attached output → `Audio output is unavailable`
 * - expo Share without `navigator.share` → `Share is not supported in this browser`
 * - daemon `file-explorer/service.js`: `File changed during transfer` (chunk short-read
 *   or revision drift in readFileHandleChunks/sniff), `Requested path is not a file`
 *   (readExplorerFileBytes / streamExplorerFile / getExplorerFileVersion)
 * - `File is too large to display`: daemon handleFileExplorerRequest + web binary
 *   transfer, only when `maxBytes` is set. The current plugin chain never passes
 *   maxBytes (pane `session.read` → `readFileConditional(cwd, path)`); mapped per
 *   dispatch 139 §3.2 as defensive coverage for a future host/SDK that does.
 * - `Access outside of workspace is not allowed` (service.js resolveScopedPath),
 *   `Access to Paseo daemon state is not allowed` (daemon-state-guard.js, checked by
 *   assertOutsideDaemonState inside handleFileExplorerRequest),
 *   `Transport not connected` (web DaemonConnectionError, DAEMON_CONNECTION_LOST).
 *
 * The delete path is deliberately absent: `PluginFileDeletedError` is handled by
 * `panel-operations.handleDeleted()` with its single Chinese notice. Host strings
 * this plugin can never reach are absent too (daemon `uploadFile` "File bytes are
 * required.", the expo attachment-picker prose, the pane "The file tab was closed."
 * — operations are invalidated on unmount before it could render; edit/rename/list
 * prose — the plugin never writes or lists; "Pass an audio file…raw PCM is not
 * supported" — `audioMime` never returns audio/pcm; expo Share invariant prose —
 * the plugin always passes a valid url/title/options object).
 *
 * This is the single authoritative map for every UI error exit: `playbackErrorMessage`
 * falls back to `sanitizeUiErrorMessage`, and `file-panel.tsx` renders `state.error`
 * through the same funnel, so the mapping is idempotent (Chinese passes through).
 */
const HOST_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  'File unavailable.': '暂时无法读取此文件，可能被占用或权限不足，请稍后重试或使用其他应用打开。',
  'AudioContext unavailable': '当前浏览器无法初始化音频播放，请使用其他应用打开试听。',
  'Audio output is unavailable': '当前客户端未提供音频输出，请使用其他应用打开试听。',
  'Share is not supported in this browser': '当前浏览器不支持系统分享，请使用其他应用打开。',
  'File changed during transfer': '文件在传输过程中被修改，请重新打开后重试。',
  'Requested path is not a file': '该路径不是文件（可能是文件夹），无法预览或试听。',
  'File is too large to display': '文件过大，无法在应用内显示，请使用其他应用打开。',
  'Access outside of workspace is not allowed': '该文件不在当前工作区范围内，无法读取。',
  'Access to Paseo daemon state is not allowed': '该文件属于 Paseo 内部状态，不允许读取。',
  'Transport not connected': '与主机的连接已断开，请检查连接后重试。',
};

/**
 * Template-shaped host errors (dynamic byte counts / request types / timeouts).
 * Anchored patterns so a Chinese result can never re-match (idempotent funnel).
 * Anchors: web index bundle `File transfer incomplete: expected … bytes, received …`
 * (rejectWaitersForRequestId) and the DAEMON_REQUEST_TIMEOUT family
 * (`Timeout waiting for message (…ms)` / `No response to … after …ms` /
 * `<responseType> timed out (…ms)` from waitForWithCancel + the ping-timeout wrapper).
 */
const HOST_ERROR_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/^File transfer incomplete: expected \d+ bytes, received \d+\.$/, '文件传输不完整，请重新打开后重试。'],
  [/^Timeout waiting for message \(\d+ms\)$/, '读取超时，请稍后重试。'],
  [/^No response to \S+ after \d+ms$/, '读取超时，请稍后重试。'],
  [/^\S+ timed out \(\d+ms\)$/, '读取超时，请稍后重试。'],
];

/**
 * Node fs error codes → friendly Chinese (MFO-R47-01). The daemon passes the raw
 * Node message through (`EACCES: permission denied, open 'E:\私有目录\文件'`), so the
 * code prefix — not a fixed-string match — is the reliable classifier. A host may
 * prepend prose before the code; the boundary tolerates that.
 */
const FS_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  EACCES: '权限不足，无法读取此文件，请检查文件权限后重试。',
  EPERM: '权限不足，无法读取此文件，请检查文件权限后重试。',
  EBUSY: '文件正被其他程序占用，请关闭占用程序后重试。',
  ENOENT: '文件不存在或已被移动，请刷新文件列表后重试。',
  EMFILE: '系统打开的文件过多，暂时无法读取此文件，请稍后重试。',
  ENFILE: '系统打开的文件过多，暂时无法读取此文件，请稍后重试。',
  EIO: '读取文件时发生输入/输出错误，请检查磁盘或文件状态后重试。',
  EISDIR: '该路径是文件夹，无法作为文件预览或试听。',
  ENOTDIR: '路径中的某一段不是文件夹，无法读取此文件。',
};
const FS_GENERIC_MESSAGE = '读取文件失败，请稍后重试或使用其他应用打开。';
/**
 * 224-B / MFO-02 + 228-B / MFO-1: only explicit real filesystem errno names (plus the
 * literal `UNKNOWN` sentinel) classify as filesystem failures. Generic uppercase labels
 * that merely look like a code (`ERROR:`, `AUDIO_ERROR:`, `EVENT:`, `EXCEPTION:`, ...)
 * are ordinary unknown errors and keep their reason; the explicit whitelist is used,
 * never a broad `E[A-Z]+:` regex. The nine codes with dedicated friendly guidance are
 * the keys of FS_ERROR_MESSAGES; the remaining real libuv/POSIX filesystem errno names
 * keep the generic Chinese read-failure guidance.
 *
 * 228-B / MFO-1 completion: the generic set now covers every libuv/POSIX errno that a
 * real READ path (open/read/stat/readdir/realpath/close/fsync, local, removable, NFS/
 * network or special-file) can surface: ESTALE/EREMOTEIO/EREMOTE/EUCLEAN/EBADMSG
 * (stale or corrupted remote filesystems), ENOMEDIUM/EMEDIUMTYPE (no/wrong medium),
 * ENXIO (Unix socket/special device), ENODATA/ENOATTR (no xattr), ENOBUFS/EWOULDBLOCK
 * (resource pressure/non-blocking), EMLINK/ENOLCK/ENOLINK/EMULTIHOP (link/lock/remote),
 * ETXTBSY (busy executable), ERANGE/ENOTTY/EILSEQ/EPROTO/EDEADLOCK (alias of EDEADLK).
 * Socket-only, IPC-only, DNS/EAI, process-control and math errno are intentionally NOT
 * included: they are not filesystem read failures and must stay ordinary reasons.
 * A thrown `Error` whose typed `.code` is one of these known errno names (or UNKNOWN) is
 * recognised as the auxiliary classification signal when the message has no code prefix.
 */
const FS_GENERIC_ERRNO_CODES = new Set<string>([
  ...Object.keys(FS_ERROR_MESSAGES),
  'EAGAIN', 'EBADF', 'EEXIST', 'EFAULT', 'EFBIG', 'EINTR', 'EINVAL', 'ELOOP',
  'ENAMETOOLONG', 'ENOMEM', 'ENOSPC', 'ENOTEMPTY', 'ENOSYS', 'EOVERFLOW', 'EPIPE',
  'ESPIPE', 'EROFS', 'EXDEV', 'EDEADLK', 'ENODEV', 'ENOTSUP', 'EOPNOTSUPP',
  'ETIMEDOUT', 'ECANCELED', 'EDQUOT', 'ENOATTR',
  // 228-B MFO-1 additions: libuv/POSIX read-path storage/remote/device/special-file errno.
  'ESTALE', 'EREMOTEIO', 'ENOMEDIUM', 'EMEDIUMTYPE', 'ENXIO', 'ENODATA', 'ENOBUFS',
  'EWOULDBLOCK', 'EMLINK', 'ENOLCK', 'ENOLINK', 'EMULTIHOP', 'EREMOTE', 'ETXTBSY',
  'EBADMSG', 'EUCLEAN', 'ERANGE', 'ENOTTY', 'EILSEQ', 'EPROTO', 'EDEADLOCK',
]);
const FS_CODE_CANDIDATE_RE = /(?:^|[^A-Za-z0-9_])([A-Z][A-Z0-9_]*):/g;

/** First token in `raw` that is an explicit filesystem errno or the literal UNKNOWN sentinel. */
function fsErrorCode(raw: string): string | null {
  FS_CODE_CANDIDATE_RE.lastIndex = 0;
  for (;;) {
    const match = FS_CODE_CANDIDATE_RE.exec(raw);
    if (!match) return null;
    const code = match[1]!;
    if (code === 'UNKNOWN' || FS_GENERIC_ERRNO_CODES.has(code)) return code;
  }
}

/**
 * Auxiliary signal from a thrown Error's typed `.code`: only names on the SAME explicit
 * whitelist (or the UNKNOWN sentinel) count. Arbitrary non-fs codes such as ERROR,
 * AUDIO_ERROR, EVENT, ERR_INVALID_ARG_TYPE or EZZZ are ignored.
 */
function fsErrorCodeFromError(error: unknown): string | null {
  if (error === null || (typeof error !== 'object' && typeof error !== 'function')) return null;
  const rawCode = (error as { code?: unknown }).code;
  if (typeof rawCode !== 'string') return null;
  const code = rawCode.trim();
  if (code === 'UNKNOWN' || FS_GENERIC_ERRNO_CODES.has(code)) return code;
  return null;
}

/**
 * Display-side configuration of the shared private-text authority (dispatch 144-N,
 * email masking enabled by MFO-01 dispatch 207-D). The repo keeps its historical
 * placeholder wording (`[路径已隐藏]` for every absolute path, `[redacted]` for
 * credentials) and its 300-char cap (`…`); ordinary emails are ALWAYS masked as
 * `[邮箱已隐藏]` (SELF-CHECK rule 4). All path, credential, URL and email rules
 * live in `shared/private-text-redaction.ts`.
 */
const PATH_PLACEHOLDER = '[路径已隐藏]';
const CREDENTIAL_PLACEHOLDER = '[redacted]';
const EMAIL_PLACEHOLDER = '[邮箱已隐藏]';
const DISPLAY_REDACTION = {
  mode: 'all',
  placeholder: PATH_PLACEHOLDER,
  homePlaceholder: PATH_PLACEHOLDER,
  credentialPlaceholder: CREDENTIAL_PLACEHOLDER,
  redactEmails: true,
  emailPlaceholder: EMAIL_PLACEHOLDER,
} as const;

/**
 * Whether raw text carries an absolute path. Used ONLY before redaction, to stop
 * the broad `/decode/i` playback-error match from preempting a path-bearing error
 * whose filename happens to contain "decode". Delegates the path grammar to the
 * shared module (an empty placeholder makes any detected span change the text).
 */
function hasAbsolutePath(text: string): boolean {
  return redactPaths(text, { mode: 'all', placeholder: '', homePlaceholder: '' }) !== text;
}

function fsErrorMessage(raw: string, errorCode: string | null = null): string | null {
  // A specific errno named in the message wins; the typed Error.code is the fallback.
  const code = fsErrorCode(raw) ?? errorCode;
  if (code === null) return null;
  return Object.hasOwn(FS_ERROR_MESSAGES, code) ? FS_ERROR_MESSAGES[code]! : FS_GENERIC_MESSAGE;
}

/**
 * Compact and redact an unknown frontend error before rendering it inside a
 * narrow file panel. Order (MFO-R47-01, rewired by dispatch 144-N): fixed host
 * prose → template patterns → Node fs code classification → unknown-text cleanup.
 * Those classification reads run on the RAW error before any redaction. Cleanup
 * is single-line, then delegates ALL path / credential / email / URL-query
 * redaction and the final strict cap to the shared private-text authority
 * (redaction always precedes truncation, so a path or email crossing the
 * 300-char boundary cannot leak a fragment). Unknown non-Chinese text gains the
 * `操作失败：` prefix; already-
 * localized text (the plugin's own Chinese notices, or a previous funnel pass)
 * passes through unchanged, which makes the double funnel call in file-panel.tsx
 * idempotent. Normal URLs, `audio/mpeg` and slash prose are never treated as paths.
 */
export function sanitizeUiErrorMessage(error: unknown, maxChars: number = MAX_UI_ERROR_CHARS): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  // Object.hasOwn guards against inherited keys ("constructor", "__proto__", …).
  let mapped = Object.hasOwn(HOST_ERROR_MESSAGES, raw) ? HOST_ERROR_MESSAGES[raw]! : null;
  if (mapped === null) {
    for (const [pattern, chinese] of HOST_ERROR_PATTERNS) {
      if (pattern.test(raw)) { mapped = chinese; break; }
    }
  }
  if (mapped === null) mapped = fsErrorMessage(raw, fsErrorCodeFromError(error));
  let text: string;
  if (mapped !== null) {
    text = mapped;
  } else {
    const singleLine = raw.replace(/[\r\n\t]+/g, ' ');
    const localized = /^[\u4e00-\u9fff]/.test(singleLine.trimStart());
    let cleaned = redactPrivateText(singleLine, DISPLAY_REDACTION)
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (!cleaned) cleaned = '操作失败，请稍后重试。';
    // 229-1: a leading Chinese word glued to a masked span may disappear, leaving a
    // placeholder at the start. In that case add the generic Chinese explanation; the
    // prefixed result starts Chinese on the next pass and is a fixed point.
    else if (!localized || !/^[\u4e00-\u9fff]/.test(cleaned)) cleaned = `操作失败：${cleaned}`;
    text = cleaned;
  }
  // Final pass applies the shared strict cap (marker counted INSIDE maxChars).
  // Running the funnel on already-redacted text is idempotent.
  return redactPrivateText(text, { ...DISPLAY_REDACTION, maxLength: maxChars, truncationMarker: '…' });
}

/**
 * A Chinese message for an error thrown by `client.playAudio`. The SDK binds the audio output when
 * playback starts: a browser that has not seen a user interaction refuses it, and a format the
 * device cannot decode fails while decoding. Unknown errors are compacted, redacted and capped.
 */
export function playbackErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : '';
  if (raw === 'Audio playback requires a user interaction') return '浏览器要求播放由用户操作触发，请再点一次“在 Paseo 内试听”。';
  if (raw === 'Playback stopped') return '播放已停止。';
  if (raw === 'Audio engine destroyed') return '播放器已关闭，请重新打开文件后重试。';
  // MFO-R47-01: an fs error (or any path-bearing error) must reach the funnel's code
  // classification — the broad /decode/i match would otherwise misreport a file whose
  // NAME contains "decode" (e.g. `EACCES … open 'E:\music\decode playlist.mp3'`) as a
  // device decode failure.
  // 224-B / MFO-02: the engine's explicit EncodingError wins first; otherwise a real
  // filesystem errno (or any path-bearing error) must reach the funnel's code
  // classification, so an EACCES whose FILE NAME contains "decode" is never misreported
  // as a decode failure. Generic ALL-CAPS labels are not filesystem errors.
  if (name === 'EncodingError') return '当前设备无法解码此音频，请使用其他应用打开。';
  const fsLike = fsErrorCode(raw) !== null || fsErrorCodeFromError(error) !== null || hasAbsolutePath(raw);
  if (!fsLike && /decode/i.test(raw)) return '当前设备无法解码此音频，请使用其他应用打开。';
  if (raw.startsWith('Audio must')) return '音频数据无效，无法试听。';
  return sanitizeUiErrorMessage(error);
}

export type PreviewKind='video'|'pdf'|'image'|'document';

export function previewKind(extension:string):PreviewKind|null{
  const ext=extension.toLowerCase().replace(/^\./,'');
  if(VIDEO_EXTENSIONS.includes(ext))return 'video';
  if(ext==='pdf')return 'pdf';
  if(IMAGE_EXTENSIONS.includes(ext))return 'image';
  if(DOCUMENT_EXTENSIONS.includes(ext))return 'document';
  return null;
}

/** The client platforms Paseo runs on; the first value is the browser build. */
export type ClientPlatform='web'|'ios'|'android';

/**
 * Largest file the in-app listen button will decode. Above it the bytes would
 * have to cross the relay and sit in memory as base64, so the panel points the
 * user at “其他应用打开” instead.
 */
export const AUDIO_PREVIEW_LIMIT_BYTES = 10 * 1024 * 1024;

/**
 * Largest PDF the web/desktop panel auto-loads. Above it the whole file would
 * cross the relay into the browser iframe unasked, so the panel shows the
 * name/size and a click-to-load button instead. R108 / M1: the plugin-owned PDF
 * controller re-evaluates this same limit against the fresh public `file.size`
 * on every `changed` notification BEFORE calling `file.url()`; a file that grew
 * past it is never re-read automatically and falls back to the confirmation gate.
 */
export const WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES = 20 * 1024 * 1024;

/** Whether a web PDF of `size` bytes may auto-load; unknown/invalid sizes never auto-load. */
export function shouldAutoLoadWebPdf(size: number): boolean {
  return Number.isFinite(size) && size >= 0 && size <= WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES;
}

/**
 * Whether a client can show `kind` in Paseo's DocumentFrame.
 * The web DocumentFrame loads the file into a sandboxed iframe, and only a PDF document initializes
 * there; video, images and office documents need the native client's WebView. Native clients show
 * every kind, with no guarantee that each format decodes on the device.
 */
export function canPreview(kind:PreviewKind|null,platform:ClientPlatform):boolean{
  if(!kind)return false;
  return platform==='web'?kind==='pdf':true;
}

/** Whitespace/control characters are never valid inside a serialized origin or blob id. */
const URL_CONTROL_OR_SPACE_RE = /[\u0000-\u0020\u007f-\u009f]/;

/**
 * R135 MFO-4 + REV-04: canonicalize a page/blob origin. `paseo://app` is the real
 * Paseo 0.22.4 desktop production origin (a custom scheme whose WHATWG `.origin` is
 * "null", so it must be canonicalized explicitly). http(s) origins use the parser's
 * normalized origin. Opaque ("null"), malformed, credentialed or path-bearing values
 * are rejected.
 */
function canonicalizeTrustedOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw === '' || raw !== raw.trim() || URL_CONTROL_OR_SPACE_RE.test(raw)) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return null;
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    if (!url.hostname || url.origin === 'null') return null;
    if (url.pathname !== '' && url.pathname !== '/') return null;
    return url.origin;
  }
  if (url.protocol === 'paseo:') {
    if (url.hostname !== 'app' || url.port !== '') return null;
    if (url.pathname !== '' && url.pathname !== '/') return null;
    return 'paseo://app';
  }
  return null;
}

/** The page origin when one exists (custom paseo://app falls back to protocol + host). */
function currentPageOrigin(): string | undefined {
  const location = (globalThis as { location?: { origin?: unknown; protocol?: unknown; host?: unknown } }).location;
  if (!location) return undefined;
  if (typeof location.origin === 'string' && location.origin !== '' && location.origin !== 'null') return location.origin;
  // Chromium may serialize the custom paseo scheme's origin as "null" even though the desktop
  // production page is the standard paseo://app origin; reconstruct only that exact origin.
  if (location.protocol === 'paseo:' && location.host === 'app') return 'paseo://app';
  if (typeof location.origin === 'string' && location.origin !== '') return location.origin;
  // A page exists but exposes no usable origin (opaque "null"/empty): fail closed.
  return 'null';
}

/**
 * R135 MFO-4 + REV-06: strict URL grammar instead of string prefixes.
 *
 * `file:` is accepted only for an empty or `localhost` authority carrying an absolute
 * path with a single leading slash (WHATWG `new URL` normalizes `file://localhost/...`
 * to an empty hostname). Remote authorities such as `file://evil.example/share/a.pdf`
 * or `file://server/...` are remote URIs, not this device's files. Four-or-more-slash
 * UNC-style paths such as `file:////evil.example/share/a.pdf` parse to an empty host
 * but a `//...` pathname; they are network paths and are rejected as well. Legal
 * `file:///C:/...`, `file:///var/...` and `file://localhost/...` keep working.
 */
export function isOnDeviceFileUrl(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== 'file:') return false;
  if (url.hostname !== '' && url.hostname !== 'localhost') return false;
  if (url.username !== '' || url.password !== '') return false;
  if (!url.pathname.startsWith('/') || url.pathname.startsWith('//')) return false;
  return true;
}

/**
 * R135 MFO-4 + REV-04: explicit `blob:<innerOrigin>/<id>` grammar.
 *
 * Accepted inner origins are `paseo://app` (desktop Paseo), `http:` and `https:` with a
 * syntactically valid authority and non-empty, non-malformed path id. Rejects opaque
 * `blob:null/...`, `blob:abc`, other schemes (javascript/data/file/ftp), empty ids,
 * extra path segments, credentials, queries/hashes, whitespace, control characters,
 * backslashes and malformed `https:///...`. WHATWG cannot compute `.origin` for
 * `blob:paseo://app/...` (it reports "null"), so the inner serialization is parsed and
 * canonicalized explicitly instead of trusting the outer `.origin`.
 */
function parseTrustedBlobUrl(rawUrl: string): { innerOrigin: string } | null {
  if (typeof rawUrl !== 'string' || !/^blob:/i.test(rawUrl)) return null;
  if (URL_CONTROL_OR_SPACE_RE.test(rawUrl) || rawUrl.includes('\\')) return null;
  const innerRaw = rawUrl.slice('blob:'.length);
  let innerOriginRaw: string;
  const httpMatch = /^(https?):\/\/([^/?#@\\\s]+)\/([A-Za-z0-9._~-]+)$/i.exec(innerRaw);
  if (httpMatch) {
    innerOriginRaw = `${httpMatch[1]}://${httpMatch[2]}`;
  } else {
    const paseoMatch = /^paseo:\/\/app\/([A-Za-z0-9._~-]+)$/i.exec(innerRaw);
    if (!paseoMatch) return null;
    innerOriginRaw = 'paseo://app';
  }
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { return null; }
  if (parsed.protocol !== 'blob:' || parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') return null;
  const innerOrigin = canonicalizeTrustedOrigin(innerOriginRaw);
  if (innerOrigin === null) return null;
  return { innerOrigin };
}

/**
 * R135 MFO-4 + REV-04: trust a `blob:` URL only when its explicit inner origin is one
 * of the trusted protocols and, when the caller supplies a valid `pageOrigin` (for
 * example "paseo://app", "https://app.example" or "http://127.0.0.1:3000"), it is
 * STRICTLY same-origin. Cross-origin blobs on a paseo://app page such as
 * `blob:https://evil.com/uuid` are rejected (no fail-open); an opaque/invalid supplied
 * origin fails closed. With no page origin only the trusted protocols with a valid
 * non-empty path id are allowed.
 */
export function isTrustedBlobUrl(rawUrl: string, pageOrigin?: string | null): boolean {
  const parsed = parseTrustedBlobUrl(rawUrl);
  if (parsed === null) return false;
  // No page origin context (e.g. non-browser callers): trusted protocols + grammar only.
  if (pageOrigin === undefined || pageOrigin === null) return true;
  const canonicalPage = canonicalizeTrustedOrigin(pageOrigin);
  if (canonicalPage === null) return false;
  return parsed.innerOrigin === canonicalPage;
}

export async function previewLocalFile(file:{url():Promise<string>}):Promise<string>{
  const url=await file.url();
  if(typeof url!=='string'||!(isOnDeviceFileUrl(url)||isTrustedBlobUrl(url,currentPageOrigin()))){
    throw new Error('没有取得此设备上的预览文件，请重新打开后重试。');
  }
  return url;
}

/**
 * Base64 of `bytes`, preferring the runtime's native encoder.
 *
 * `Uint8Array.prototype.toBase64` (Node 22+/modern browsers) is the fastest;
 * browsers without it still have `btoa`, which only accepts a binary string, so
 * the bytes are converted in bounded chunks to keep the argument list small.
 * `toBase64Portable` is the pure-JS table fallback for neither.
 */
export function toBase64(bytes: Uint8Array): string {
  const native = (bytes as { toBase64?: () => string }).toBase64;
  if (typeof native === 'function') return native.call(bytes);
  const btoa = (globalThis as { btoa?: (data: string) => string }).btoa;
  if (typeof btoa === 'function') {
    const CHUNK = 0x8000;
    const parts: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      parts.push(String.fromCharCode(...bytes.subarray(offset, offset + CHUNK)));
    }
    return btoa(parts.join(''));
  }
  return toBase64Portable(bytes);
}

/** Pure-JS base64 fallback with an explicit alphabet; no dependency on the host. */
export function toBase64Portable(bytes: Uint8Array): string {
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const chunks: string[]=[];
  let chunk='';
  for(let i=0;i<bytes.length;i+=3){
    const a=bytes[i]!, b=bytes[i+1]??0, c=bytes[i+2]??0;
    chunk+=alphabet[a>>2]!+alphabet[((a&3)<<4)|(b>>4)]!+
      (i+1<bytes.length?alphabet[((b&15)<<2)|(c>>6)]!:'=')+
      (i+2<bytes.length?alphabet[c&63]!:'=');
    if(chunk.length>=16384){chunks.push(chunk);chunk='';}
  }
  chunks.push(chunk);
  return chunks.join('');
}

/** Human file size in B / KB / MB, the unit the panel and toasts show. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '未知大小';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

type LocalFile = { name:string; url():Promise<string> };
type Share = (content:{url:string;title:string},options:{subject:string})=>Promise<unknown>;

export async function shareOnIOS(file:LocalFile,share:Share):Promise<unknown>{
  const url=await file.url();
  if(typeof url!=='string'||!isOnDeviceFileUrl(url)){
    throw new Error('没有取得此设备上的文件，请重新打开后重试。');
  }
  return share({url,title:file.name},{subject:file.name});
}
