/**
 * Faithful DOM host doubles for the paseo-mobile-file-open real-browser UI gate
 * (dispatch 82-B2, G7). REAL react + react-dom; client/file-panel.tsx runs UNMODIFIED.
 *
 * PROVENANCE / VERSION: rendered semantics verified against the installed Paseo
 * 0.22.4 desktop web bundle (D:\software\Paseo\resources\app-dist\_expo\static\js\web):
 *  - PluginFilePanelHost (pane bundle module 6261): BottomSafeAreaInset with
 *    StyleSheet {container:{flex:1,minHeight:0}}, testID "plugin-file-panel-safe-area",
 *    wrapping the plugin surface — a BOUNDED panel, not an auto-height drawer.
 *  - DocumentFrame (web, modules 2278-2280): asynchronously fetches a blob: URL,
 *    derives `sandbox` from the response content-type (`application/pdf` -> no
 *    sandbox attribute, anything else -> sandbox=""), and renders the iframe only
 *    after that read settles. Non-blob URLs render nothing on web. R108 / M4 makes
 *    this double asynchronous and content-type faithful instead of rendering a
 *    blob synchronously.
 *  - useFileUrl (SDK client/file.d.ts): resolves file.url() on mount, re-resolves on
 *    disk change, surfaces PluginFileDeletedError on deletion. Every resolution is
 *    counted here so a gated preview provably never touches the relay.
 *  - react-native primitives render with RN base styles (View flex column /
 *    alignItems stretch / flexShrink 0; flex:N → grow N shrink 1 basis 0%;
 *    ScrollView flexGrow/shrink 1 + overflow auto; Pressable role/aria + onPress).
 *
 * Platform.OS is fixture-switchable (web/ios) to exercise the web PDF gate and the
 * iOS share/listen independence in real DOM; the native share sheet and native
 * WebView decoding remain device-only (REQ-03 hybrid).
 */
import {
  forwardRef,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

// ---------------------------------------------------------------------------
// Fixture root state
// ---------------------------------------------------------------------------

class Emitter {
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  emit() { for (const listener of [...this.listeners]) listener(); }
}

export type FileRecord = {
  path: string;
  name: string;
  extension: string;
  size: number;
  modifiedAt: string;
  mimeType: string;
  bytes: Uint8Array;
  deleted: boolean;
  urlCalls: number;
  watchers: Set<(event: { type: "changed" | "deleted" }) => void>;
  /** 224-B / MFO-04: on-disk revision bumped by changed/changeFile, mirroring FileHandle.notifyVersion. */
  revision: number;
  /**
   * R135 MFO-1: the latest disk snapshot the host has received (real FileHandle.latest).
   * `size/modifiedAt/revision` above model the PUBLIC `this.stat`, which the real
   * `readContents() -> adopt(snapshot)` rolls back to a finishing older read even after a newer
   * save arrived. `latest` stays at the newest disk snapshot; a public `readBytes()` re-read
   * adopts it. Keeping both is what makes B→C reproduce the real host behaviour.
   */
  latest: { size: number; modifiedAt: string; revision: number };
  /**
   * R108 R2: the real 0.22.4 FileHandle holds ONE currentUrl slot. Each completing
   * createUrl() unconditionally releases whichever URL is current (no ownership check).
   */
  currentUrl: { key: number; url: string; callId: number; live: boolean } | null;
  /** Previous URLs released by the single currentUrl slot (blob URLs are really revoked). */
  releasedUrls: string[];
  /** Outstanding file.url() calls that have not settled yet, and their high-water mark. */
  urlInFlight: number;
  maxUrlInFlight: number;
  /** Per-invocation snapshot of the revision/size the host call started against. */
  urlCallLog: Array<{ callId: number; revision: number; size: number; cached: boolean }>;
  /** One-shot host read failure (MFO-R46-01): the real host throws a fixed English string. */
  nextReadError: Error | null;
  /** R135-REV-01: number of public readBytes() calls (each is one full-file host transfer). */
  readBytesCalls: number;
  /** R135-R3: actual whole-file bytes transferred by public readBytes() calls. */
  bytesTransferred: number;
};

export const fixture = {
  files: new Map<string, FileRecord>(),
  fileUrlCalls: [] as string[],
  useFileUrlHookCalls: [] as string[],
  playCalls: [] as { base64: string; mimeType: string }[],
  shareCalls: [] as { content: any; options: any }[],
  playbackDelayMs: 300,
  nextPlaybackError: null as Error | null,
  platform: "web" as "web" | "ios" | "android",
  platformEmitter: new Emitter(),
  uiEmitter: new Emitter(),
  currentPath: "" as string,
  compact: false,
  /** Optional pane width override (dispatch 139: a 390px mobile-width case); null = compact?420:900. */
  paneWidth: null as number | null,
};
(globalThis as any).window.fixture = fixture;

// ---------------------------------------------------------------------------
// react-native primitives → real DOM with RN base styles
// ---------------------------------------------------------------------------

const PX_PROPS = new Set([
  "width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight",
  "padding", "paddingTop", "paddingBottom", "paddingLeft", "paddingRight",
  "paddingHorizontal", "paddingVertical", "margin", "marginTop", "marginBottom",
  "marginLeft", "marginRight", "gap", "rowGap", "columnGap",
  "borderRadius", "borderWidth", "fontSize", "lineHeight",
]);

export function rnStyle(style: any): any {
  if (!style) return {};
  const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean).map(rnStyle)) : style;
  const css: any = {};
  for (const [key, value] of Object.entries(flat)) {
    if (value == null) continue;
    if (key === "flex") { css.flexGrow = value; css.flexShrink = 1; css.flexBasis = "0%"; continue; }
    if (key === "paddingHorizontal") { css.paddingLeft = px(value); css.paddingRight = px(value); continue; }
    if (key === "paddingVertical") { css.paddingTop = px(value); css.paddingBottom = px(value); continue; }
    if (PX_PROPS.has(key)) { css[key] = px(value); continue; }
    css[key] = value;
  }
  return css;
}
function px(value: unknown): any { return typeof value === "number" ? `${value}px` : value; }

const VIEW_BASE: any = { boxSizing: "border-box", display: "flex", flexDirection: "column", alignItems: "stretch", flexShrink: 0, position: "relative" };

export const View = forwardRef(function View({ children, style, testID, accessibilityLabel, accessibilityRole }: any, ref: any) {
  return <div ref={ref} data-testid={testID} aria-label={accessibilityLabel} role={accessibilityRole} style={{ ...VIEW_BASE, ...rnStyle(style) }}>{children}</div>;
});

export function Text({ children, style, numberOfLines, accessibilityRole, selectable }: any) {
  const clamp = numberOfLines != null ? {
    display: "-webkit-box", WebkitLineClamp: numberOfLines, WebkitBoxOrient: "vertical", overflow: "hidden",
  } : {};
  return <span role={accessibilityRole} style={{ ...rnStyle(style), ...clamp }}>{children}</span>;
}

export function Pressable({ children, style, onPress, disabled, accessibilityLabel, accessibilityRole }: any) {
  return (
    <div
      role={accessibilityRole ?? "button"}
      aria-label={accessibilityLabel}
      aria-disabled={disabled ? true : undefined}
      onClick={disabled ? undefined : (event) => { event.stopPropagation(); onPress?.(event); }}
      style={{ ...VIEW_BASE, cursor: disabled ? "default" : "pointer", ...rnStyle(style) }}
    >
      {children}
    </div>
  );
}

export function ScrollView({ children, style, contentContainerStyle, testID }: any) {
  return (
    <div data-testid={testID} data-scrollview style={{ boxSizing: "border-box", display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, minHeight: 0, overflowY: "auto", ...rnStyle(style) }}>
      <div style={{ display: "flex", flexDirection: "column", ...rnStyle(contentContainerStyle) }}>{children}</div>
    </div>
  );
}

export const Platform = {
  get OS() { return fixture.platform; },
  select: (options: any) => options[fixture.platform] ?? options.default,
};

export const Share = {
  dismissedAction: "dismissedAction",
  async share(content: any, options: any) {
    fixture.shareCalls.push({ content, options });
    return { action: "sharedAction" };
  },
};

// ---------------------------------------------------------------------------
// SDK client doubles: PluginFileDeletedError + faithful useFileUrl
// ---------------------------------------------------------------------------

export class PluginFileDeletedError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "PluginFileDeletedError";
  }
}
export class PluginFileConflictError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "PluginFileConflictError";
  }
}

/**
 * 218-A / MFO-Z2-03: faithful copy of the installed @getpaseo/plugin@0.22.4 SDK
 * `useFileRead`/`useFileUrl` (dist/client/file.js:40-75).
 *  - state is keyed `{file, read, state}`; a render with a different file/read immediately
 *    returns `{status:"loading"}` BEFORE the effect runs (same-frame loading on file switch).
 *  - every load carries a generation; a `deleted` event increments it, so a late in-flight
 *    `file.url()` success/failure can never overwrite the deletion error back to ready.
 */
export function useFileUrl(file: any) {
  const read = "url";
  const [state, setState] = useState<any>(() => ({ file, read, state: { status: "loading" } }));
  useEffect(() => {
    let generation = 0;
    let active = true;
    fixture.useFileUrlHookCalls.push(file.path);
    const load = async () => {
      const current = ++generation;
      let next: any;
      try {
        next = { status: "ready", url: await file.url() };
      } catch (error) {
        next = { status: "error", error };
      }
      if (active && current === generation) setState({ file, read, state: next });
    };
    void load();
    const unwatch = file.watch((event: any) => {
      if (!active) return;
      if (event.type === "changed") {
        void load();
        return;
      }
      generation += 1;
      setState({ file, read, state: { status: "error", error: new PluginFileDeletedError("The file was deleted on disk.") } });
    });
    return () => { active = false; unwatch(); };
  }, [file, read]);
  return state.file === file && state.read === read ? state.state : { status: "loading" };
}

// ---------------------------------------------------------------------------
// SDK ui doubles: DocumentFrame (web blob-only iframe), Loading, ScrollView
// ---------------------------------------------------------------------------

export function DocumentFrame({ url, testID }: { url: string; testID?: string }) {
  // 0.22.4 web DocumentFrame (renderer bundle module 2278-2280): an async fetch
  // resolves the blob first; only its response Content-Type decides the sandbox.
  const [resolved, setResolved] = useState<{ url: string; sandbox: string | null } | null>(null);
  useEffect(() => {
    if (!url.startsWith("blob:")) return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal })
      .then(async (response) => {
        const contentType = response.headers.get("content-type");
        const sandbox = contentType?.split(";")[0]?.trim().toLowerCase() === "application/pdf" ? null : "";
        await response.body?.cancel();
        if (!controller.signal.aborted) setResolved({ url, sandbox });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResolved({ url, sandbox: "" });
      });
    return () => controller.abort();
  }, [url]);
  if (!url.startsWith("blob:") || resolved?.url !== url) return null;
  const sandbox = resolved.sandbox ?? undefined;
  return (
    <iframe
      title="Document preview"
      data-testid={testID}
      src={url}
      sandbox={sandbox}
      referrerPolicy="no-referrer"
      style={{ flex: 1, minHeight: 0, border: "none", backgroundColor: "white" }}
    />
  );
}

export function Loading() {
  return <div role="status" data-loading style={{ flex: 1, minHeight: 120, display: "flex", alignItems: "center", justifyContent: "center", color: "#666" }}>加载中…</div>;
}

// ---------------------------------------------------------------------------
// Host PluginFilePanelHost shell (0.22.4 bounded panel contract)
// ---------------------------------------------------------------------------

export function PluginFilePanelHost({ children }: { children?: ReactNode }) {
  return (
    <div data-testid="plugin-file-panel-safe-area" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {children}
    </div>
  );
}

export { useSyncExternalStore };
