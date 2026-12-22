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
 * Fixed English prose the 0.22.2 host throws on a NON-delete read / play / share
 * failure, mapped to friendly Chinese (MFO-R46-01, dispatch 137-D). Verified
 * first-hand in the real host web bundle (`app-dist/_expo/static/js/web`):
 * - `readFile` / `readFileConditional`: any status other than "modified" (daemon
 *   EACCES / EBUSY / RPC error all normalize here) → `File unavailable.`
 * - web audio engine without an AudioContext constructor → `AudioContext unavailable`
 * - `createPluginAudioOutput().play` with no attached output → `Audio output is unavailable`
 * - expo Share without `navigator.share` → `Share is not supported in this browser`
 *
 * The delete path is deliberately absent: `PluginFileDeletedError` is handled by
 * `panel-operations.handleDeleted()` with its single Chinese notice. Host strings
 * this plugin can never reach are absent too (daemon `uploadFile` "File bytes are
 * required.", the expo attachment-picker prose, the pane "The file tab was closed.").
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
};

/**
 * Compact and redact an unknown frontend error before rendering it inside a
 * narrow file panel: single-line, strips URL credentials and query strings,
 * masks common bearer/token prefixes and key=value secrets, and caps length.
 * Known host prose (HOST_ERROR_MESSAGES) is translated to Chinese first, so the
 * English original never reaches the Chinese UI; the mapped text still honours
 * the same length cap.
 */
export function sanitizeUiErrorMessage(error: unknown, maxChars: number = MAX_UI_ERROR_CHARS): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  // Object.hasOwn guards against inherited keys ("constructor", "__proto__", …).
  const known = Object.hasOwn(HOST_ERROR_MESSAGES, raw) ? HOST_ERROR_MESSAGES[raw]! : null;
  const singleLine = known ?? raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]*@/gi, '$1[redacted]@')
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[redacted]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]')
    .replace(/\b(?:github_pat_|gh[pousr]_|glpat-|xox[a-z]-|xapp-|sk-|AIza)[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\b(api[_-]?key|access[_-]?token|token|secret|password)\s*[:=]\s*[^\s,;'"&]+/gi, '$1=[redacted]')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const text = singleLine || '操作失败，请稍后重试。';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1))}…`;
}

/**
 * A Chinese message for an error thrown by `client.playAudio`. The SDK binds the audio output when
 * playback starts: a browser that has not seen a user interaction refuses it, and a format the
 * device cannot decode fails while decoding. Unknown errors are compacted, redacted and capped.
 */
export function playbackErrorMessage(error:unknown):string{
  const raw=error instanceof Error?error.message:String(error);
  const name=error instanceof Error?error.name:'';
  if(raw==='Audio playback requires a user interaction')return '浏览器要求播放由用户操作触发，请再点一次“在 Paseo 内试听”。';
  if(raw==='Playback stopped')return '播放已停止。';
  if(raw==='Audio engine destroyed')return '播放器已关闭，请重新打开文件后重试。';
  if(name==='EncodingError'||/decode/i.test(raw))return '当前设备无法解码此音频，请使用其他应用打开。';
  if(raw.startsWith('Audio must'))return '音频数据无效，无法试听。';
  return sanitizeUiErrorMessage(raw);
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
 * Largest PDF the web/desktop panel auto-loads on mount. Above it the whole
 * file would cross the relay into the browser iframe unasked, so the panel
 * shows the name/size and a click-to-load button instead.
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

export async function previewLocalFile(file:{url():Promise<string>}):Promise<string>{
  const url=await file.url();
  if(!url.startsWith('file://')&&!url.startsWith('blob:')){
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
  if(!url.startsWith('file://')){
    throw new Error('没有取得此设备上的文件，请重新打开后重试。');
  }
  return share({url,title:file.name},{subject:file.name});
}
