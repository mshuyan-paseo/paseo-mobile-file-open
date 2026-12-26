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

// 218-A / MFO-Z2-03 + R108 R2: deterministic in-flight URL gates. `holdNextUrl` is
// one-shot per call, so a first (slow) host URL call can be held while a later call
// completes first — reproducing FileHandle.createUrl()'s single-slot, out-of-order release.
const pendingUrlHolds = new Map<string, number>();
const urlWaiters = new Map<string, Array<{ callId: number; resolve: () => void }>>();
// R135-R3: real FileHandle.createUrl() adopts its snapshot as soon as readContents() returns,
// then awaits the asynchronous Blob mint before installing currentUrl. These one-shot holds keep
// that post-adopt mint window open for the r3 over-limit remount regression.
const pendingMintHolds = new Map<string, number>();
const mintWaiters = new Map<string, Array<{ callId: number; resolve: () => void }>>();

function makeFile(init: { path: string; name: string; extension: string; size: number; mimeType: string; bytes?: Uint8Array }) {
  const initialModifiedAt = "2026-12-20T00:00:00Z";
  const record: FileRecord = {
    ...init,
    bytes: init.bytes ?? (init.extension === "pdf" ? PDF_BYTES : AUDIO_BYTES),
    modifiedAt: initialModifiedAt,
    deleted: false,
    urlCalls: 0,
    watchers: new Set(),
    revision: 0,
    latest: { size: init.size, modifiedAt: initialModifiedAt, revision: 0 },
    currentUrl: null,
    releasedUrls: [],
    urlInFlight: 0,
    maxUrlInFlight: 0,
    urlCallLog: [],
    nextReadError: null,
    readBytesCalls: 0,
    bytesTransferred: 0,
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
      record.readBytesCalls += 1;
      record.bytesTransferred += record.bytes.byteLength;
      // R135 MFO-1: real FileHandle.readBytes() -> readContents() -> session.read(latest) ->
      // adopt(t). The public read therefore adopts the newest disk snapshot, advancing the
      // public stat (and giving url() a key that no longer matches the stale cache slot).
      const snapshot = { ...record.latest };
      record.size = snapshot.size;
      record.modifiedAt = snapshot.modifiedAt;
      record.revision = snapshot.revision;
      return record.bytes;
    },
    url: async () => {
      record.urlCalls += 1;
      const callId = record.urlCalls;
      // 224-B / MFO-04: fileUrlCalls records every real file.url() invocation (manual
      // one-shot fetches and the host useFileUrl hook alike).
      fixture.fileUrlCalls.push(record.path);
      const revision = record.revision;
      const size = record.size;
      record.urlCallLog.push({ callId, revision, size, cached: false });
      if (record.deleted) throw new PluginFileDeletedError("The file was deleted on disk.");
      if (record.nextReadError) { const error = record.nextReadError; record.nextReadError = null; throw error; }
      // Faithful FileHandle.url(): reuse the single currentUrl slot only when it is for
      // this exact revision. The fixture can hot-switch Platform.OS on one record (web
      // blob vs native file URL); a slot minted for the other client is not reusable.
      const cachedUrl = record.currentUrl?.url;
      const slotMatchesClient = fixture.platform === "web"
        ? !!cachedUrl?.startsWith("blob:")
        : !!cachedUrl?.startsWith("file://");
      if (record.currentUrl && record.currentUrl.key === record.revision && slotMatchesClient) {
        record.urlCallLog[record.urlCallLog.length - 1].cached = true;
        return record.currentUrl.url;
      }
      // R135 MFO-1: snapshot the disk bytes AND stat this host read is minting from at the
      // start of the read: a slow B read stays B even after C has been saved and announced.
      const snapshot = { bytes: record.bytes, mimeType: record.mimeType, ...record.latest };
      record.urlInFlight += 1;
      if (record.urlInFlight > record.maxUrlInFlight) record.maxUrlInFlight = record.urlInFlight;
      try {
        const holds = pendingUrlHolds.get(record.path) ?? 0;
        if (holds > 0) {
          if (holds === 1) pendingUrlHolds.delete(record.path);
          else pendingUrlHolds.set(record.path, holds - 1);
          await new Promise<void>((resolve) => {
            const waiters = urlWaiters.get(record.path) ?? [];
            waiters.push({ callId, resolve });
            urlWaiters.set(record.path, waiters);
          });
        }
        // Real FileHandle.readContents(): `await session.read(target)` then UNCONDITIONAL
        // `adopt(t)`. adopt() replaces base and rolls the PUBLIC stat back to the snapshot
        // this read started with — even when newer C already set it. This is the host
        // revision-attribution defect the plugin controller must defend against.
        record.size = snapshot.size;
        record.modifiedAt = snapshot.modifiedAt;
        record.revision = snapshot.revision;
        // The fixture hot-switches Platform.OS; a native file:// slot cannot serve a web blob.
        const snapshotSlot = record.currentUrl;
        const snapshotSlotUsable = snapshotSlot && fixture.platform === "web"
          ? snapshotSlot.url.startsWith("blob:")
          : !!snapshotSlot?.url.startsWith("file://");
        // createUrl(): `const n=s(t); if (this.currentUrl?.key===n) return this.currentUrl.url;`
        if (snapshotSlot && snapshotSlot.key === snapshot.revision && snapshotSlotUsable) {
          record.urlCallLog[record.urlCallLog.length - 1].cached = true;
          return snapshotSlot.url;
        }
        // R135-R3: adopt() already rolled the public stat to this snapshot; hold the async Blob
        // mint (and therefore the url() promise / controller lease) before installing the slot.
        const mintHolds = pendingMintHolds.get(record.path) ?? 0;
        if (mintHolds > 0) {
          if (mintHolds === 1) pendingMintHolds.delete(record.path);
          else pendingMintHolds.set(record.path, mintHolds - 1);
          await new Promise<void>((resolve) => {
            const waiters = mintWaiters.get(record.path) ?? [];
            waiters.push({ callId, resolve });
            mintWaiters.set(record.path, waiters);
          });
        }
        // Web Paseo serves blob: cache URLs (DocumentFrame renders them); native
        // clients serve file:// cache URLs (the iOS share sheet requires them).
        const url = fixture.platform !== "web"
          ? `file:///cache/${record.name}`
          : URL.createObjectURL(new Blob([snapshot.bytes as BlobPart], { type: snapshot.mimeType }));
        // Real FileHandle.createUrl(): after the await it unconditionally releases whichever
        // URL currently occupies the single slot, then installs its own with key = s(t).
        const previous = record.currentUrl;
        if (previous) {
          previous.live = false;
          if (previous.url.startsWith("blob:")) URL.revokeObjectURL(previous.url);
          record.releasedUrls.push(previous.url);
        }
        record.currentUrl = { key: snapshot.revision, url, callId, live: true };
        return url;
      } finally {
        record.urlInFlight -= 1;
      }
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
// R108 R2: dedicated single-slot currentUrl release races (T1 small B→C, T2 manual re-entry, T3 in-flight grow/shrink).
const t1RacePdf = makeFile({ path: "/w/t1-race.pdf", name: "t1-race.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const t2ManualPdf = makeFile({ path: "/w/t2-manual.pdf", name: "t2-manual.pdf", extension: "pdf", size: 20 * 1024 * 1024 + 1, mimeType: "application/pdf" });
const t3InflightPdf = makeFile({ path: "/w/t3-inflight.pdf", name: "t3-inflight.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
// R135: MFO-1 gate-size rollback race, MFO-2 one-click retry (auto + manual, desktop + 390 mobile),
// MFO-3 second audio file for cross-file in-flight playback ownership.
const staleGatePdf = makeFile({ path: "/w/stale-gate.pdf", name: "stale-gate.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const retryAutoPdf = makeFile({ path: "/w/retry-auto.pdf", name: "retry-auto.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const retryManualPdf = makeFile({ path: "/w/retry-manual.pdf", name: "retry-manual.pdf", extension: "pdf", size: 20 * 1024 * 1024 + 1, mimeType: "application/pdf" });
const retryMobilePdf = makeFile({ path: "/w/retry-mobile.pdf", name: "retry-mobile.pdf", extension: "pdf", size: 2048, mimeType: "application/pdf" });
// R135 r2: REV-01 32 MiB stale-gate single-read recovery + local Blob revoke, REV-02 remount race.
const bigStalePdf = makeFile({ path: "/w/r2-big-stale.pdf", name: "r2-big-stale.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const remountRacePdf = makeFile({ path: "/w/r2-remount.pdf", name: "r2-remount.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const otherPdf = makeFile({ path: "/w/r2-other.pdf", name: "r2-other.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
// R135 r3: REV-02 concurrency-lease boundaries — stopped slow B settles first (different / same
// metadata C), and remount inside the post-adopt Blob mint window while disk latest C is 32 MiB.
const r3StoppedDiffPdf = makeFile({ path: "/w/r3-stopped-diff.pdf", name: "r3-stopped-diff.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const r3StoppedSamePdf = makeFile({ path: "/w/r3-stopped-same.pdf", name: "r3-stopped-same.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const r3MintOverPdf = makeFile({ path: "/w/r3-mint-over.pdf", name: "r3-mint-over.pdf", extension: "pdf", size: 1024, mimeType: "application/pdf" });
const song = makeFile({ path: "/w/song.mp3", name: "song.mp3", extension: "mp3", size: 1024, mimeType: "audio/mpeg" });
const songB = makeFile({ path: "/w/song-b.mp3", name: "song-b.mp3", extension: "mp3", size: 1024, mimeType: "audio/mpeg" });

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
  [t1RacePdf.file.path, t1RacePdf.file],
  [t2ManualPdf.file.path, t2ManualPdf.file],
  [t3InflightPdf.file.path, t3InflightPdf.file],
  [staleGatePdf.file.path, staleGatePdf.file],
  [retryAutoPdf.file.path, retryAutoPdf.file],
  [retryManualPdf.file.path, retryManualPdf.file],
  [retryMobilePdf.file.path, retryMobilePdf.file],
  [bigStalePdf.file.path, bigStalePdf.file],
  [remountRacePdf.file.path, remountRacePdf.file],
  [otherPdf.file.path, otherPdf.file],
  [r3StoppedDiffPdf.file.path, r3StoppedDiffPdf.file],
  [r3StoppedSamePdf.file.path, r3StoppedSamePdf.file],
  [r3MintOverPdf.file.path, r3MintOverPdf.file],
  [song.file.path, song.file],
  [songB.file.path, songB.file],
]);
function fileByPath(path: string) { return fileHandles.get(path); }

// ---- client capability doubles ----
let heldPlayback: { promise: Promise<void>; resolve: () => void } | null = null;
const playAudio = async (audio: { base64: string; mimeType: string }) => {
  fixture.playCalls.push(audio);
  // R135 MFO-3: an optional deterministic gate keeps the host's playAudio promise pending
  // (the real host has no stop/cancel handle and keeps playing across panel retargets).
  const held = heldPlayback;
  if (held) {
    await held.promise;
    if (heldPlayback === held) heldPlayback = null;
  } else {
    await new Promise((resolve) => setTimeout(resolve, fixture.playbackDelayMs));
  }
  if (fixture.nextPlaybackError) {
    const error = fixture.nextPlaybackError;
    fixture.nextPlaybackError = null;
    throw error;
  }
};

// ---- fixture controls ----
let version = 0;
let panelMounted = true;
const bump = () => { version += 1; fixture.uiEmitter.emit(); };
fixture.switchFile = (path: string) => { fixture.currentPath = path; bump(); };
/** R135-REV-02: unmount/remount the real FilePanel surface for the same host FileHandle. */
fixture.setPanelMounted = (mounted: boolean) => { panelMounted = mounted; bump(); };
fixture.setPlatform = (os: "web" | "ios" | "android") => { fixture.platform = os; fixture.platformEmitter.emit(); bump(); };
fixture.setCompact = (compact: boolean) => { fixture.compact = compact; bump(); };
fixture.setPaneWidth = (px: number | null) => { fixture.paneWidth = px; bump(); };
/**
 * R108 / M4: an external write changes the host stat BEFORE the change is announced
 * (FileHandle.receive: this.stat = next -> setSnapshot -> notifyVersion -> emit).
 * R135 MFO-1: `record.latest` is the newest disk snapshot; receive() copies it into the public
 * stat before notifying watchers. `nextSize` updates the disk metadata first; omitting it keeps
 * the latest disk size (never a rolled-back public stat).
 */
fixture.emitChanged = (path: string, nextSize?: number, options?: { sameModifiedAt?: boolean }) => {
  const record = fixture.files.get(path)!;
  const base = record.latest;
  const next = {
    size: nextSize !== undefined ? nextSize : base.size,
    modifiedAt: options?.sameModifiedAt
      ? record.modifiedAt
      : new Date(Date.UTC(2026, 11, 25, 0, 0, base.revision + 1)).toISOString(),
    revision: base.revision + 1,
  };
  record.latest = next;
  record.size = next.size;
  record.modifiedAt = next.modifiedAt;
  record.revision = next.revision;
  for (const watcher of [...record.watchers]) watcher({ type: "changed" });
};
/** 224-B / MFO-04 + R108 / M4: replace bytes and/or live size, then announce a new revision. */
fixture.changeFile = (path: string, newBytes?: Uint8Array, nextSize?: number, options?: { sameModifiedAt?: boolean }) => {
  const record = fixture.files.get(path)!;
  if (newBytes) record.bytes = newBytes;
  fixture.emitChanged(path, nextSize, options);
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
/** R135 MFO-3: hold the next playAudio call until releaseHeldPlayback(); it never times out. */
fixture.holdNextPlayback = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  heldPlayback = { promise, resolve };
};
fixture.releaseHeldPlayback = () => {
  const held = heldPlayback;
  heldPlayback = null;
  if (held) held.resolve();
};
/** R135 MFO-1: reset one fixture record to a fresh initial revision before a test scenario. */
fixture.resetFile = (path: string, size: number) => {
  const record = fixture.files.get(path)!;
  record.deleted = false;
  record.size = size;
  record.modifiedAt = "2026-12-20T00:00:00Z";
  record.revision = 0;
  record.latest = { size, modifiedAt: record.modifiedAt, revision: 0 };
  record.readBytesCalls = 0;
  record.bytesTransferred = 0;
};
fixture.resetShareCalls = () => { fixture.shareCalls.length = 0; };
fixture.resetUrlCalls = () => { fixture.fileUrlCalls.length = 0; fixture.useFileUrlHookCalls.length = 0; };
fixture.holdNextUrl = (path: string) => { pendingUrlHolds.set(path, (pendingUrlHolds.get(path) ?? 0) + 1); };
/** R135-R3: hold the next NON-cached url() after its adopt() snapshot rollback, before its Blob mint installs currentUrl. */
fixture.holdNextMint = (path: string) => { pendingMintHolds.set(path, (pendingMintHolds.get(path) ?? 0) + 1); };
fixture.mintHeldCount = (path: string) => (mintWaiters.get(path)?.length ?? 0);
fixture.releaseHeldMint = (path: string) => {
  pendingMintHolds.delete(path);
  const waiters = mintWaiters.get(path) ?? [];
  mintWaiters.delete(path);
  for (const waiter of waiters) waiter.resolve();
};
fixture.releaseHeldUrl = (path: string) => {
  pendingUrlHolds.delete(path);
  const waiters = urlWaiters.get(path) ?? [];
  urlWaiters.delete(path);
  for (const waiter of waiters) waiter.resolve();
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
        {panelMounted
          ? <PluginFilePanelHost>
              <FilePanel
                file={file}
                theme={theme as any}
                layout={{ compact: fixture.compact, platform: fixture.platform } as any}
                playAudio={playAudio}
              />
            </PluginFilePanelHost>
          : <div data-panel-unmounted style={{ display: "none" }} />}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
fixture.mounted = true;
