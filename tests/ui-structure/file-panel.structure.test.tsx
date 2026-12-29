/**
 * canonical-v3 G2 runtime structure scenarios for client/file-panel.tsx (FilePanel).
 * Renders the REAL component through the faithful host doubles and asserts the
 * converged structure contract (U1-U7 via assertCleanStructure) plus the
 * plugin-specific rules: no nested Pressable, and the 20 MB web PDF auto-preview
 * gate. R108 / M1: every web PDF is refreshed by the plugin-owned controller, which
 * reads the fresh public file.size before calling file.url() and NEVER mounts the
 * host useFileUrl hook (neither for an auto-loaded small PDF nor for a large one).
 *
 * Coverage: (a) web small PDF auto-loads; (b) web large PDF gated, approved,
 * closed, and reset by a disk change; file switch resets the approval;
 * (c) deletion shows the inline Chinese notice without any toast; (d) iOS
 * preview/listen/share and the Android fallback render structurally clean;
 * compact layout parity.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { act } from "react-test-renderer";
import { Platform } from "react-native";
import { renderStructure, assertCleanStructure, structureStats, unmountStructure } from "../../scripts/ui-structure/structure-check.ts";
import { harness, resetHarness } from "../../scripts/ui-structure/harness-state.ts";
import { FilePanel } from "../../client/file-panel.tsx";
import { FILE_DELETED_MESSAGE } from "../../client/panel-operations.ts";
import { WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES } from "../../shared/file-actions.ts";

/** R229 D-B4: the real 0.23.0 entry always supplies a playAudio function. */
const noopPlayAudio = async () => {};

const theme = {
  colors: {
    surface0: "#ffffff", surface1: "#eeeeee", surface2: "#dddddd",
    foreground: "#111111", foregroundMuted: "#666666", border: "#cccccc",
    statusDanger: "#cc0000", accent: "#7562ef", accentForeground: "#ffffff",
  },
  fontSize: { sm: 13, base: 14, lg: 18 },
} as any;
const layout = { compact: false, platform: "web" } as any;

/** A PluginFile double whose watch listeners the test can fire directly. */
function makeFile(overrides: Record<string, unknown> = {}) {
  const watchers: Array<(event: any) => void> = [];
  const file = {
    path: "/w/a.pdf", name: "a.pdf", extension: "pdf", size: 1024,
    modifiedAt: "2026-12-16T00:00:00Z", mimeType: "application/pdf",
    url: async () => "file:///cache/a.pdf",
    readBytes: async () => new Uint8Array([1, 2, 3]),
    readText: async () => "",
    writeText: async () => {},
    writeBytes: async () => {},
    watch(listener: (event: any) => void) {
      watchers.push(listener);
      return () => { const i = watchers.indexOf(listener); if (i >= 0) watchers.splice(i, 1); };
    },
    ...overrides,
  };
  return {
    file,
    emit: (event: any) => { for (const watcher of [...watchers]) watcher(event); },
    setSize: (next: number) => { (file as any).size = next; },
  };
}

function withPlatform<T>(os: typeof Platform.OS, run: () => Promise<T>): Promise<T> {
  const previous = Platform.OS;
  Platform.OS = os;
  return run().finally(() => { Platform.OS = previous; });
}

function buttons(renderer: any, label: string): any[] {
  return renderer.root.findAll((n: any) => typeof n.type === "string" && n.props?.accessibilityLabel === label);
}

function textsOf(renderer: any): string[] {
  return renderer.root.findAllByType("Text" as any).map((n: any) => (n.children ?? []).map((c: any) => typeof c === "string" ? c : "").join(""));
}

const urlCallsFor = (path: string) => harness.fileCalls.filter((c) => c.method === "useFileUrl" && c.path === path).length;

/** The panel must never nest a Pressable inside another Pressable. */
function assertNoNestedPressable(tree: any): void {
  const walk = (n: any, inside: boolean) => {
    if (typeof n === "string") return;
    const isPressable = n.type === "Pressable";
    if (isPressable && inside) throw new Error("nested Pressable found in the rendered panel");
    for (const c of n.children ?? []) walk(c, inside || isPressable);
  };
  for (const r of Array.isArray(tree) ? tree : tree ? [tree] : []) walk(r, false);
}

test("(a) web small PDF (≤20 MB) auto-loads through the plugin controller (no host useFileUrl hook) and renders the frame", async () => {
  await withPlatform("web", async () => {
    resetHarness();
    let urlCalls = 0;
    const { file } = makeFile({
      size: WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES,
      url: async () => { urlCalls += 1; return "blob:small-pdf"; },
    });
    const renderer = await renderStructure(h(FilePanel, { file, theme, layout, playAudio: noopPlayAudio } as any));
    assertCleanStructure(renderer.toJSON());
    assertNoNestedPressable(renderer.toJSON());
    assert.equal(urlCalls, 1, "the under-limit PDF resolves file.url() once on mount");
    assert.equal(urlCallsFor(file.path), 0, "the host auto-reloading useFileUrl hook is never mounted");
    const frames = renderer.root.findAllByType("DocumentFrame" as any);
    assert.equal(frames.length, 1);
    assert.equal(frames[0].props.url, "blob:small-pdf");
    assert.equal(frames[0].props.testID, "file-open-preview");
    assert.equal(buttons(renderer, "加载 PDF 预览").length, 0, "an auto-loaded PDF shows no manual gate");
    await unmountStructure(renderer);
  });
});

test("(b) web large PDF (>20 MB) never mounts the auto-reloading useFileUrl hook; manual approval is one-shot and closes back to the gate", async () => {
  await withPlatform("web", async () => {
    resetHarness();
    let oneShotUrlCalls = 0;
    const { file, emit } = makeFile({
      size: 21 * 1024 * 1024,
      name: "big.pdf",
      path: "/w/big.pdf",
      url: async () => { oneShotUrlCalls += 1; return "blob:big-pdf"; },
    });
    const renderer = await renderStructure(h(FilePanel, { file, theme, layout, playAudio: noopPlayAudio } as any));
    assertCleanStructure(renderer.toJSON());
    assertNoNestedPressable(renderer.toJSON());
    assert.equal(urlCallsFor(file.path), 0, "the first render never calls useFileUrl");
    assert.equal(oneShotUrlCalls, 0, "the gated first render never calls file.url() either");
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any).length, 0);
    assert.equal(renderer.root.findAllByType("Loading" as any).length, 0);
    const texts = textsOf(renderer);
    assert.ok(texts.some((t) => t.includes("big.pdf")), "the file name is shown");
    assert.ok(texts.some((t) => t.includes("21.00 MB")), "the formatted size is shown");
    assert.ok(texts.some((t) => t.includes("20.00 MB") && t.includes("自动预览上限")), "the size explanation is shown");
    const load = buttons(renderer, "加载 PDF 预览");
    assert.equal(load.length, 1);
    await act(async () => { load[0].props.onPress(); });
    // 224-B / MFO-01 contract change: the manual large-PDF approval uses a one-shot
    // file.url() fetch, NOT the host useFileUrl hook (which auto-reloads on changed).
    assert.equal(oneShotUrlCalls, 1, "the explicit approval fetches file.url() exactly once");
    assert.equal(urlCallsFor(file.path), 0, "the manual large-PDF path never mounts the auto-reloading useFileUrl hook");
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any)[0].props.url, "blob:big-pdf");
    assertCleanStructure(renderer.toJSON());
    assertNoNestedPressable(renderer.toJSON());
    const close = buttons(renderer, "关闭预览");
    assert.equal(close.length, 1, "a manually approved large PDF offers closing the preview");
    await act(async () => { close[0].props.onPress(); });
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any).length, 0, "closing returns to the gated state");
    assert.equal(buttons(renderer, "加载 PDF 预览").length, 1);
    // A disk change resets the manual approval as well.
    await act(async () => { buttons(renderer, "加载 PDF 预览")[0].props.onPress(); });
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any).length, 1);
    assert.equal(oneShotUrlCalls, 2, "a fresh approval after closing fetches file.url() once again");
    await act(async () => { emit({ type: "changed" }); });
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any).length, 0, "handleChanged resets the manual approval");
    assert.equal(buttons(renderer, "加载 PDF 预览").length, 1);
    assert.equal(oneShotUrlCalls, 2, "changed revokes the approval without starting another file.url() call");
    assert.equal(urlCallsFor(file.path), 0, "the manual path still never used the auto-reloading hook");
    assertCleanStructure(renderer.toJSON());
    await unmountStructure(renderer);
  });
});

test("switching to another large file resets the manual approval", async () => {
  await withPlatform("web", async () => {
    resetHarness();
    const first = makeFile({ size: WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES + 1, path: "/w/one.pdf", name: "one.pdf" });
    const second = makeFile({ size: WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES + 2, path: "/w/two.pdf", name: "two.pdf" });
    const renderer = await renderStructure(h(FilePanel, { file: first.file, theme, layout, playAudio: noopPlayAudio } as any));
    await act(async () => { buttons(renderer, "加载 PDF 预览")[0].props.onPress(); });
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any).length, 1);
    await act(async () => { renderer.update(h(FilePanel, { file: second.file, theme, layout, playAudio: noopPlayAudio } as any)); });
    assert.equal(urlCallsFor(second.file.path), 0, "the new large file starts gated");
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any).length, 0);
    assert.equal(buttons(renderer, "加载 PDF 预览").length, 1);
    assertCleanStructure(renderer.toJSON());
    await unmountStructure(renderer);
  });
});

test("(c) deletion shows FILE_DELETED_MESSAGE inline without any toast", async () => {
  await withPlatform("web", async () => {
    resetHarness();
    const { file, emit } = makeFile({ size: 1024 });
    const renderer = await renderStructure(h(FilePanel, { file, theme, layout, playAudio: noopPlayAudio } as any));
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any).length, 1);
    // R108: the plugin-owned controller and the panel both learn about deletion from watch.
    await act(async () => { emit({ type: "deleted" }); });
    assert.ok(textsOf(renderer).some((t) => t.includes(FILE_DELETED_MESSAGE)), "the single inline Chinese notice is shown");
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any).length, 0, "the stale frame is retired");
    assert.equal(
      renderer.root.findAll((n: any) => n.type === "View" && n.props?.style?.minHeight === 220).length,
      0,
      "G3-MFO-02: deleted small web PDF must not leave a 220px bordered container",
    );
    assert.deepEqual(harness.toastCalls, [], "no toast is shown for the deletion");
    assertCleanStructure(renderer.toJSON());
    assertNoNestedPressable(renderer.toJSON());
    await unmountStructure(renderer);
  });
});

test("G3-MFO-02 deleting a large web PDF hides the load button and the 220px preview container", async () => {
  await withPlatform("web", async () => {
    resetHarness();
    const { file, emit } = makeFile({ size: 21 * 1024 * 1024, name: "big-del.pdf", path: "/w/big-del.pdf" });
    const renderer = await renderStructure(h(FilePanel, { file, theme, layout, playAudio: noopPlayAudio } as any));
    assert.equal(buttons(renderer, "加载 PDF 预览").length, 1);
    await act(async () => { emit({ type: "deleted" }); });
    assert.ok(textsOf(renderer).some((t) => t.includes(FILE_DELETED_MESSAGE)));
    assert.equal(buttons(renderer, "加载 PDF 预览").length, 0, "load button must disappear after delete");
    assert.equal(buttons(renderer, "关闭预览").length, 0, "close button must disappear after delete");
    assert.equal(
      renderer.root.findAll((n: any) => n.type === "View" && n.props?.style?.minHeight === 220).length,
      0,
      "no 220px bordered container may remain",
    );
    assertCleanStructure(renderer.toJSON());
    await unmountStructure(renderer);
  });
});

test("(d) iOS: preview, listen and share render and interact with clean structure", async () => {
  await withPlatform("ios", async () => {
    resetHarness();
    const video = makeFile({ name: "clip.mp4", extension: "mp4", path: "/w/clip.mp4", size: 5 * 1024 * 1024, mimeType: "video/mp4", url: async () => "file:///cache/clip.mp4" });
    const renderer = await renderStructure(h(FilePanel, { file: video.file, theme, layout, playAudio: async () => {} } as any));
    assertCleanStructure(renderer.toJSON());
    assertNoNestedPressable(renderer.toJSON());
    assert.equal(buttons(renderer, "在 Paseo 内预览").length, 1);
    assert.equal(buttons(renderer, "使用其他应用打开").length, 1, "the iOS share sheet entry is present");
    await act(async () => { buttons(renderer, "在 Paseo 内预览")[0].props.onPress(); });
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any)[0].props.url, "file:///cache/clip.mp4");
    assertCleanStructure(renderer.toJSON());
    assertNoNestedPressable(renderer.toJSON());
    await act(async () => { buttons(renderer, "关闭预览")[0].props.onPress(); });
    assert.equal(renderer.root.findAllByType("DocumentFrame" as any).length, 0);
    await act(async () => { buttons(renderer, "使用其他应用打开")[0].props.onPress(); });
    assert.equal(harness.shareCalls.length, 1, "the system share sheet receives the local file");
    assert.deepEqual(harness.shareCalls[0].content, { url: "file:///cache/clip.mp4", title: "clip.mp4" });
    await unmountStructure(renderer);

    resetHarness();
    const audio = makeFile({ name: "song.mp3", extension: "mp3", path: "/w/song.mp3", size: 1024, mimeType: "audio/mpeg" });
    const played: any[] = [];
    const audioRenderer = await renderStructure(h(FilePanel, { file: audio.file, theme, layout, playAudio: async (a: any) => { played.push(a); } } as any));
    assertCleanStructure(audioRenderer.toJSON());
    assertNoNestedPressable(audioRenderer.toJSON());
    assert.equal(buttons(audioRenderer, "在 Paseo 内试听").length, 1);
    await act(async () => { buttons(audioRenderer, "在 Paseo 内试听")[0].props.onPress(); });
    assert.equal(played.length, 1);
    assert.equal(played[0].mimeType, "audio/mpeg");
    assert.ok(textsOf(audioRenderer).some((t) => t.includes("试听结束")));
    assertCleanStructure(audioRenderer.toJSON());
    await unmountStructure(audioRenderer);
  });
});

test("(d) Android: document preview with the download fallback guidance, no iOS share", async () => {
  await withPlatform("android", async () => {
    resetHarness();
    const { file } = makeFile({ name: "doc.docx", extension: "docx", path: "/w/doc.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    const renderer = await renderStructure(h(FilePanel, { file, theme, layout, playAudio: noopPlayAudio } as any));
    assertCleanStructure(renderer.toJSON());
    assertNoNestedPressable(renderer.toJSON());
    assert.equal(buttons(renderer, "尝试在 Paseo 内预览").length, 1);
    assert.equal(buttons(renderer, "使用其他应用打开").length, 0, "no iOS share sheet on Android");
    assert.ok(textsOf(renderer).some((t) => t.includes("可从文件菜单下载后，用本机应用打开")));
    await unmountStructure(renderer);
  });
});

test("compact layout keeps the gated web PDF structure identical", async () => {
  await withPlatform("web", async () => {
    resetHarness();
    const { file } = makeFile({ size: WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES + 1, path: "/w/big.pdf", name: "big.pdf" });
    const wide = await renderStructure(h(FilePanel, { file, theme, layout, playAudio: noopPlayAudio } as any));
    const compact = await renderStructure(h(FilePanel, { file, theme, layout: { compact: true, platform: "web" }, playAudio: noopPlayAudio } as any));
    assertCleanStructure(wide.toJSON());
    assertCleanStructure(compact.toJSON());
    assertNoNestedPressable(wide.toJSON());
    assertNoNestedPressable(compact.toJSON());
    assert.deepEqual(structureStats(compact.toJSON()), structureStats(wide.toJSON()));
    await unmountStructure(wide);
    await unmountStructure(compact);
  });
});

test("MFO-R47-01 web PDF preview error exit renders Chinese without the private path", async () => {
  await withPlatform("web", async () => {
    resetHarness();
    // R108: the plugin-owned controller calls file.url() itself; inject the same real
    // daemon-shaped rejection (getErrorMessage passes the Node fs error verbatim).
    const { file } = makeFile({
      size: 1024,
      url: async () => { throw new Error("EACCES: permission denied, open 'E:\\私有目录\\a.pdf'"); },
    });
    const renderer = await renderStructure(h(FilePanel, { file, theme, layout, playAudio: noopPlayAudio } as any));
    const texts = textsOf(renderer);
    assert.ok(texts.some((t) => t.includes("权限不足，无法读取此文件")), "the web PDF error exit shows the Chinese classification");
    for (const t of texts) {
      for (const forbidden of ["EACCES", "E:\\", "私有目录", "permission denied"]) {
        assert.ok(!t.includes(forbidden), `the rendered panel must not leak ${forbidden}: ${t}`);
      }
    }
    assertCleanStructure(renderer.toJSON());
    assertNoNestedPressable(renderer.toJSON());
    await unmountStructure(renderer);
  });
});

test("R108 M1: unmounting the panel makes a late file.url() success or rejection inert", async () => {
  for (const outcome of ["resolve", "reject"] as const) {
    await withPlatform("web", async () => {
      resetHarness();
      let settle!: (url: string) => void;
      let fail!: (error: unknown) => void;
      const pending = new Promise<string>((resolve, reject) => { settle = resolve; fail = reject; });
      let urlCalls = 0;
      const { file } = makeFile({ size: 1024, url: () => { urlCalls += 1; return pending; } });
      const renderer = await renderStructure(h(FilePanel, { file, theme, layout, playAudio: noopPlayAudio } as any));
      assert.equal(urlCalls, 1, "the under-limit PDF started its single auto read");
      assert.equal(renderer.root.findAllByType("Loading" as any).length, 1, "the in-flight read shows the official Loading state");
      await unmountStructure(renderer);
      if (outcome === "resolve") settle("blob:late-after-unmount");
      else fail(new Error("late read failure after unmount"));
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(urlCalls, 1, `${outcome}: a late settlement after unmount never starts another read`);
    });
  }
});
