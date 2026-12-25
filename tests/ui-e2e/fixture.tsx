/**
 * Real-browser fixture for paseo-mobile-file-open (dispatch 82-B2, G7).
 *
 * Renders the production FilePanel inside the faithful 0.22.4 PluginFilePanelHost
 * bounded shell ({flex:1,minHeight:0}, testID plugin-file-panel-safe-area) at
 * desktop width AND a 420px narrow split. File handles implement the SDK
 * PluginFile contract (url/readBytes/watch); url() mints real blob: URLs so the
 * faithful web DocumentFrame renders a real iframe. `size` is host stat metadata
 * (the 20MB+1B gate fixture serves a minimal real PDF payload as the cached bytes).
 *
 * playAudio is the client capability double: it records {base64,mimeType}, plays
 * for a configurable window (observable in-flight state) and can inject the real
 * SDK playback errors. Share is the iOS system-sheet double. Native decoding and
 * the real iOS share sheet remain device-only (REQ-03 hybrid).
 */
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { FilePanel } from "../../client/file-panel.tsx";
import { PluginFileDeletedError, PluginFilePanelHost, fixture, useFileUrl, type FileRecord } from "./host-dom.tsx";

// Minimal but real PDF payload for the cached blob (layout/gate fixture).
const PDF_BYTES = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
  "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Size 4/Root 1 0 R>>\n%%EOF",
);
const AUDIO_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45]);

// 218-A / MFO-Z2-03: deterministic in-flight URL gates for the real-browser host-double regressions.
const heldUrlPaths = new Set<string>();
const urlWaiters = new Map<string, Array<() => void>>();

function makeFile(init: { path: string; name: string; extension: string; size: number; mimeType: string; bytes?: Uint8Array }) {
  const record: FileRecord = {
    ...init,
    bytes: init.bytes ?? (init.extension === "pdf" ? PDF_BYTES : AUDIO_BYTES),
    modifiedAt: "2026-12-20T00:00:00Z",
    deleted: false,
    urlCalls: 0,
    watchers: new Set(),
    blobUrl: null,
    revision: 0,
    urlRevision: null,
    releasedUrls: [],
    nextReadError: null,
  };
  fixture.files.set(record.path, record);
  const file = {
    path: record.path,
    name: record.name,
    extension: record.extension,
    // R108 / M4: faithful 0.22.4 FileHandle getters. The host replaces its latest
    // stat before notifying watchers, so reading `file.size` inside a `changed`
    // callback (or during the following render) yields the new on-disk size.
    get size() { return record.size; },
    get modifiedAt() { return record.modifiedAt; },
    get mimeType() { return record.mimeType; },
    readText: async () => new TextDecoder().decode(record.bytes),
    readBytes: async () => {
      // Faithful to the SDK: a real PluginFileDeletedError INSTANCE, not a plain Error with the
      // name assigned — production WebPdfPreview discriminates with `instanceof`.
      if (record.deleted) throw new PluginFileDeletedError("The file was deleted on disk.");
      if (record.nextReadError) { const error = record.nextReadError; record.nextReadError = null; throw error; }
      return record.bytes;
    },
    url: async () => {
      record.urlCalls += 1;
      // 224-B / MFO-04: fileUrlCalls records every real file.url() invocation (manual
      // one-shot fetches and the host useFileUrl hook alike).
      fixture.fileUrlCalls.push(record.path);
      if (record.deleted) throw new PluginFileDeletedError("The file was deleted on disk.");
      if (record.nextReadError) { const error = record.nextReadError; record.nextReadError = null; throw error; }
      if (heldUrlPaths.has(record.path)) {
        await new Promise<void>((resolve) => {
          const waiters = urlWaiters.get(record.path) ?? [];
          waiters.push(resolve);
          urlWaiters.set(record.path, waiters);
        });
      }
      // Web Paseo serves blob: cache URLs (DocumentFrame renders them); native
      // clients serve file:// cache URLs (the iOS share sheet requires them).
      if (fixture.platform !== "web") return `file:///cache/${record.name}`;
      // 224-B / MFO-04: faithful FileHandle.url() revision semantics — a URL cached for
      // an older revision is released and replaced by a fresh blob minted from the new bytes.
      if (record.blobUrl && record.urlRevision !== record.revision) {
        const stale = record.blobUrl;
        record.blobUrl = null;
        record.urlRevision = null;
        URL.revokeObjectURL(stale);
        record.releasedUrls.push(stale);
      }
      if (!record.blobUrl) record.blobUrl = URL.createObjectURL(new Blob([record.bytes as BlobPart], { type: record.mimeType }));
      record.urlRevision = record.revision;
      return record.blobUrl;
    },
    writeText: async () => {},
    writeBytes: async () => {},
    watch(listener: (event: any) => void) {
      record.watchers.add(listener);
      return () => { record.watchers.delete(listener); };
    },
  };
  return { file, record };
}

const bigPdf = makeFile({ path: "/w/big.pdf", name: "big.pdf", extension: "pdf", size: 20 * 1024 * 1024 + 1, mimeType: "application/pdf" });
const bigPdf2 = makeFile({ path: "/w/big2.pdf", name: "big2.pdf", extension: "pdf", size: 20 * 1024 * 1024 + 2, mimeType: "application/pdf" });
const smallPdf = makeFile({ path: "/w/small.pdf", name: "small.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const smallPdf2 = makeFile({ path: "/w/small2.pdf", name: "small2.pdf", extension: "pdf", size: 2048, mimeType: "application/pdf" });
const probePdf = makeFile({ path: "/w/probe.pdf", name: "probe.pdf", extension: "pdf", size: 2048, mimeType: "application/pdf" });
const probePdf2 = makeFile({ path: "/w/probe2.pdf", name: "probe2.pdf", extension: "pdf", size: 2048, mimeType: "application/pdf" });
// R108 / M1: dedicated under-limit PDFs for threshold-crossing and refresh races.
const growPdf = makeFile({ path: "/w/grow.pdf", name: "grow.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const growMobilePdf = makeFile({ path: "/w/grow390.pdf", name: "grow390.pdf", extension: "pdf", size: 2048, mimeType: "application/pdf" });
const shrinkPdf = makeFile({ path: "/w/shrink.pdf", name: "shrink.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const inflightPdf = makeFile({ path: "/w/inflight.pdf", name: "inflight.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const switchPdf = makeFile({ path: "/w/switch-a.pdf", name: "switch-a.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const switchPdfB = makeFile({ path: "/w/switch-b.pdf", name: "switch-b.pdf", extension: "pdf", size: 2048, mimeType: "application/pdf" });
const rapidPdf = makeFile({ path: "/w/rapid.pdf", name: "rapid.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
// R108 / M4: a blob whose response Content-Type is not application/pdf must use sandbox="".
const sandboxMismatchPdf = makeFile({ path: "/w/sandbox-mismatch.pdf", name: "sandbox-mismatch.pdf", extension: "pdf", size: 1024, mimeType: "text/plain" });
const song = makeFile({ path: "/w/song.mp3", name: "song.mp3", extension: "mp3", size: 1024, mimeType: "audio/mpeg" });

fixture.currentPath = bigPdf.file.path;
const fileHandles = new Map<string, any>([
  [bigPdf.file.path, bigPdf.file],
  [bigPdf2.file.path, bigPdf2.file],
  [smallPdf.file.path, smallPdf.file],
  [smallPdf2.file.path, smallPdf2.file],
  [probePdf.file.path, probePdf.file],
  [probePdf2.file.path, probePdf2.file],
  [growPdf.file.path, growPdf.file],
  [growMobilePdf.file.path, growMobilePdf.file],
  [shrinkPdf.file.path, shrinkPdf.file],
  [inflightPdf.file.path, inflightPdf.file],
  [switchPdf.file.path, switchPdf.file],
  [switchPdfB.file.path, switchPdfB.file],
  [rapidPdf.file.path, rapidPdf.file],
  [sandboxMismatchPdf.file.path, sandboxMismatchPdf.file],
  [song.file.path, song.file],
]);
function fileByPath(path: string) { return fileHandles.get(path); }

// ---- client capability doubles ----
const playAudio = async (audio: { base64: string; mimeType: string }) => {
  fixture.playCalls.push(audio);
  await new Promise((resolve) => setTimeout(resolve, fixture.playbackDelayMs));
  if (fixture.nextPlaybackError) {
    const error = fixture.nextPlaybackError;
    fixture.nextPlaybackError = null;
    throw error;
  }
};

// ---- fixture controls ----
let version = 0;
const bump = () => { version += 1; fixture.uiEmitter.emit(); };
fixture.switchFile = (path: string) => { fixture.currentPath = path; bump(); };
fixture.setPlatform = (os: "web" | "ios" | "android") => { fixture.platform = os; fixture.platformEmitter.emit(); bump(); };
fixture.setCompact = (compact: boolean) => { fixture.compact = compact; bump(); };
fixture.setPaneWidth = (px: number | null) => { fixture.paneWidth = px; bump(); };
/**
 * R108 / M4: an external write changes the host stat BEFORE the change is announced
 * (FileHandle.receive: this.stat = next -> setSnapshot -> notifyVersion -> emit).
 * `nextSize` updates the cached metadata first; omitting it keeps the old size.
 */
fixture.emitChanged = (path: string, nextSize?: number) => {
  const record = fixture.files.get(path)!;
  if (nextSize !== undefined) record.size = nextSize;
  record.modifiedAt = new Date(Date.UTC(2026, 11, 25, 0, 0, record.revision + 1)).toISOString();
  record.revision += 1;
  for (const watcher of [...record.watchers]) watcher({ type: "changed" });
};
/** 224-B / MFO-04 + R108 / M4: replace bytes and/or live size, then announce a new revision. */
fixture.changeFile = (path: string, newBytes?: Uint8Array, nextSize?: number) => {
  const record = fixture.files.get(path)!;
  if (newBytes) record.bytes = newBytes;
  fixture.emitChanged(path, nextSize);
};
fixture.deleteFile = (path: string) => {
  const record = fixture.files.get(path)!;
  record.deleted = true;
  for (const watcher of [...record.watchers]) watcher({ type: "deleted" });
};
fixture.failNextPlayback = (message: string, name = "Error") => {
  fixture.nextPlaybackError = Object.assign(new Error(message), { name });
};
/**
 * MFO-R46-01 (dispatch 137-D) / MFO-R47-01 (dispatch 139): inject a non-delete read
 * failure. The current 0.22.4 web bundle throws `new Error("File unavailable.")` only in the
 * defensive no-error-no-file branch; a daemon error is rethrown VERBATIM
 * (`if(n.error)throw new Error(n.error)`), and the daemon's getErrorMessage returns
 * error.message unchanged — so a real unreadable file surfaces the raw Node fs text
 * (e.g. `EACCES: permission denied, open 'E:\私有目录\文件'`). Callers pass either the
 * fixed host string or the real fs shape; both must end up Chinese in the panel.
 */
fixture.failNextRead = (path: string, message = "File unavailable.") => {
  fixture.files.get(path)!.nextReadError = new Error(message);
};
fixture.resetPlayCalls = () => { fixture.playCalls.length = 0; };
fixture.resetShareCalls = () => { fixture.shareCalls.length = 0; };
fixture.resetUrlCalls = () => { fixture.fileUrlCalls.length = 0; fixture.useFileUrlHookCalls.length = 0; };
fixture.holdNextUrl = (path: string) => { heldUrlPaths.add(path); };
fixture.releaseHeldUrl = (path: string) => {
  heldUrlPaths.delete(path);
  for (const resolve of urlWaiters.get(path) ?? []) resolve();
  urlWaiters.delete(path);
};
fixture.urlProbe = null as any;
fixture.urlProbePath = null as string | null;
fixture.urlProbeRenderLog = [] as Array<{ filePath: string; status: string; url: string | null }>;
fixture.resetUrlProbeLog = () => { fixture.urlProbeRenderLog.length = 0; };
fixture.setUrlProbe = (path: string | null) => { fixture.urlProbePath = path; fixture.urlProbe = null; bump(); };

/** Hidden probe rendering the real host-double useFileUrl for isolated SDK-contract assertions. */
function UrlProbe({ file }: { file: any }) {
  const state = useFileUrl(file);
  fixture.urlProbe = state;
  fixture.urlProbeRenderLog.push({ filePath: file.path, status: state.status, url: state.url ?? null });
  return <div data-url-probe={state.status} style={{ display: "none" }} />;
}

const theme = {
  colors: {
    surface0: "#ffffff", surface1: "#f5f5f5", surface2: "#eeeeee",
    foreground: "#111111", foregroundMuted: "#666666", border: "#cccccc",
    statusDanger: "#c62828", accent: "#20744a", accentForeground: "#ffffff",
  },
  fontSize: { sm: 13, base: 14, lg: 18 },
};

function App() {
  useSyncExternalStore(fixture.uiEmitter.subscribe, () => version);
  useSyncExternalStore(fixture.platformEmitter.subscribe, () => fixture.platform);
  const file = fileByPath(fixture.currentPath);
  const probeFile = fixture.urlProbePath ? fileByPath(fixture.urlProbePath) : null;
  return (
    <div data-host-app style={{ height: "100vh", display: "flex", flexDirection: "column", alignItems: "center", backgroundColor: "#ececec" }}>
      {probeFile ? <UrlProbe file={probeFile} /> : null}
      <div data-pane-bounds style={{ boxSizing: "border-box", width: fixture.paneWidth ?? (fixture.compact ? 420 : 900), height: 800, display: "flex", flexDirection: "column", backgroundColor: "#fff", border: "1px solid #bbb" }}>
        <PluginFilePanelHost>
          <FilePanel
            file={file}
            theme={theme as any}
            layout={{ compact: fixture.compact, platform: fixture.platform } as any}
            playAudio={playAudio}
          />
        </PluginFilePanelHost>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
fixture.mounted = true;
