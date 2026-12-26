/**
 * verify:ui — paseo-mobile-file-open real-browser E2E gate (dispatch 82-B2, G7).
 *
 * Renders the production FilePanel inside the faithful 0.22.4 PluginFilePanelHost
 * bounded shell ({flex:1,minHeight:0}) at desktop width AND narrow/mobile widths.
 * Real trusted clicks drive the web PDF 20MB gate (the plugin-owned R108 controller
 * never mounts host useFileUrl and checks fresh file.size before any read; iframe
 * pixels ≥220 after approval, close back to gate), disk-change/file-switch approval
 * resets, deletion's single Chinese inline notice, audio listen with real base64
 * playback, the Chinese playback-error mapping, and share-not-locked-by-listen.
 *
 * Run: node tests/ui-e2e/verify-ui.mjs
 */
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { launchHeadlessBrowser } from './launch-browser.mjs';

const hostDomPath = resolve('tests/ui-e2e/host-dom.tsx');
const bundle = await build({
  entryPoints: ['tests/ui-e2e/fixture.tsx'],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  sourcemap: 'inline',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'browser-host',
    setup(builder) {
      builder.onResolve({ filter: /^(react-native|@getpaseo\/plugin(?:\/client(?:\/ui)?)?)$/ }, () => ({ path: hostDomPath }));
    },
  }],
});

const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:14px system-ui;background:#ececec;color:#222}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script></body></html>`;
const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}`;

const browser = await launchHeadlessBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(10000);
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.stack ?? error.message));
page.on('console', (msg) => { if (msg.type() === 'error') pageErrors.push(msg.text()); });

let count = 0;
// Optional targeted red/green evidence runs; empty (the gate default) runs every check.
const VERIFY_UI_FILTER = process.env.VERIFY_UI_FILTER ?? '';
async function test(name, fn) {
  if (VERIFY_UI_FILTER && !name.includes(VERIFY_UI_FILTER)) return;
  await fn();
  count += 1;
  console.log(`PASS ${count}: ${name}`);
}

const rectOf = (selector) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}, selector);
const iframeRect = () => rectOf('iframe[data-testid="file-open-preview"]');
const pressButton = (label) => page.locator(`[role="button"][aria-label="${label}"]`).click();
const noticeInfo = () => page.evaluate(() => {
  const els = [...document.querySelectorAll('span')].filter((n) => n.textContent === '文件已被删除或移动。');
  if (els.length === 0) return null;
  const r = els[0].getBoundingClientRect();
  return { count: els.length, height: r.height, width: r.width };
});
const rootText = () => page.evaluate(() => document.getElementById('root').textContent ?? '');
const bodyHas = (text) => page.evaluate((t) => (document.getElementById('root').textContent ?? '').includes(t), text);

try {
  await page.goto(url);
  await page.waitForSelector('[data-testid="plugin-file-panel-safe-area"]');
  await page.waitForFunction(() => window.fixture.mounted === true);

  await test('桌面宽屏：20MB+1B PDF 首屏零 useFileUrl/零 iframe，名/大小/门限说明真实可见', async () => {
    const shell = await rectOf('[data-testid="plugin-file-panel-safe-area"]');
    assert.ok(shell && shell.height > 0 && shell.height <= 800, `bounded shell pixels: ${JSON.stringify(shell)}`);
    const calls = await page.evaluate(() => ({ url: window.fixture.fileUrlCalls, hook: window.fixture.useFileUrlHookCalls }));
    assert.deepEqual(calls, { url: [], hook: [] }, 'the gated first render never resolves useFileUrl');
    assert.equal(await page.locator('iframe[data-testid="file-open-preview"]').count(), 0);
    assert.ok(await bodyHas('big.pdf'));
    assert.ok(await bodyHas('20.00 MB'), 'formatted size shown');
    assert.ok(await bodyHas('自动预览上限'), 'gate explanation shown');
    const gate = await rectOf('[role="button"][aria-label="加载 PDF 预览"]');
    assert.ok(gate && gate.height >= 52, `gate button pixels: ${JSON.stringify(gate)}`);
  });

  await test('真实点击「加载 PDF 预览」→ 手动路径一次性 file.url() 解析一次，iframe 像素高度 ≥ 220', async () => {
    await pressButton('加载 PDF 预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const rect = await iframeRect();
    assert.ok(rect && rect.height >= 220, `iframe pixels: ${JSON.stringify(rect)}`);
    const calls = await page.evaluate(() => window.fixture.fileUrlCalls.filter((p) => p === '/w/big.pdf').length);
    assert.ok(calls >= 1, 'approval triggers useFileUrl');
  });

  await test('真实点击「关闭预览」回到门限态（iframe 收起，门按钮回归）', async () => {
    await pressButton('关闭预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]', { state: 'detached' });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
  });

  await test('磁盘变更重置手动批准：批准后 changed → 预览收起回门限', async () => {
    await pressButton('加载 PDF 预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.evaluate(() => window.fixture.emitChanged('/w/big.pdf'));
    await page.waitForSelector('iframe[data-testid="file-open-preview"]', { state: 'detached' });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
  });

  await test('换文件重置批准：big.pdf 批准后切 big2.pdf 零请求门限，切回亦门限', async () => {
    await pressButton('加载 PDF 预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.evaluate(() => { window.fixture.resetUrlCalls(); window.fixture.switchFile('/w/big2.pdf'); });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    const calls = await page.evaluate(() => window.fixture.fileUrlCalls);
    assert.deepEqual(calls, [], 'the new large file starts gated with zero relay traffic');
    assert.equal(await page.locator('iframe[data-testid="file-open-preview"]').count(), 0);
    await page.evaluate(() => window.fixture.switchFile('/w/big.pdf'));
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    assert.equal(await page.locator('iframe[data-testid="file-open-preview"]').count(), 0, 'switching back does not inherit approval');
  });

  await test('≤20MB 小 PDF 自动预览：首屏即 iframe，无门按钮', async () => {
    await page.evaluate(() => window.fixture.switchFile('/w/small.pdf'));
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const rect = await iframeRect();
    assert.ok(rect && rect.height >= 220, `auto iframe pixels: ${JSON.stringify(rect)}`);
    assert.equal(await page.locator('[role="button"][aria-label="加载 PDF 预览"]').count(), 0);
    const calls = await page.evaluate(() => window.fixture.fileUrlCalls.filter((p) => p === '/w/small.pdf').length);
    assert.ok(calls >= 1);
  });

  await test('面板打开时删除夹具文件：单条中文内联提示像素可见，旧预览收起，无英文 SDK 错误', async () => {
    await page.evaluate(() => window.fixture.deleteFile('/w/small.pdf'));
    await page.waitForFunction(() => [...document.querySelectorAll('span')].some((n) => n.textContent === '文件已被删除或移动。'));
    const notice = await noticeInfo();
    assert.ok(notice && notice.count === 1 && notice.height > 0, `single inline notice: ${JSON.stringify(notice)}`);
    assert.equal(await page.locator('iframe[data-testid="file-open-preview"]').count(), 0, 'the stale frame is retired');
    assert.equal(await bodyHas('The file was deleted on disk'), false, 'the SDK English error never surfaces');
    const leftoverBox = await page.evaluate(() => [...document.querySelectorAll('div')].some((el) => el.style.minHeight === '220px'));
    assert.equal(leftoverBox, false, 'G3-MFO-02: deleted small web PDF must not leave an empty 220px bordered container');
  });

  await test('G3-MFO-02 大 PDF 删除后收起「加载 PDF 预览」按钮与 220px 占位框，磁盘恢复后可重现门限', async () => {
    await page.evaluate(() => { window.fixture.switchFile('/w/big.pdf'); });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.evaluate(() => window.fixture.deleteFile('/w/big.pdf'));
    await page.waitForFunction(() => [...document.querySelectorAll('span')].some((n) => n.textContent === '文件已被删除或移动。'));
    const notice = await noticeInfo();
    assert.ok(notice && notice.count === 1 && notice.height > 0, `single inline notice for large PDF: ${JSON.stringify(notice)}`);
    assert.equal(await page.locator('[role="button"][aria-label="加载 PDF 预览"]').count(), 0, 'deleted large PDF must hide load button');
    assert.equal(await page.locator('[role="button"][aria-label="关闭预览"]').count(), 0, 'deleted large PDF must hide close button');
    assert.equal(await page.locator('iframe[data-testid="file-open-preview"]').count(), 0);
    const leftoverBox = await page.evaluate(() => [...document.querySelectorAll('div')].some((el) => el.style.minHeight === '220px'));
    assert.equal(leftoverBox, false, 'deleted large web PDF must not leave an empty 220px bordered container');
    // Restore the fixture file and emit changed -> gate button returns.
    await page.evaluate(() => { window.fixture.files.get('/w/big.pdf').deleted = false; window.fixture.emitChanged('/w/big.pdf'); });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
  });

  await test('音频真实点击试听：playAudio 收到正确 base64 与 MIME，忙碌态与试听结束可见', async () => {
    await page.evaluate(() => { window.fixture.resetPlayCalls(); window.fixture.switchFile('/w/song.mp3'); });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
    // The bounded panel renders a real scroll container for the list branch.
    const scroll = await page.evaluate(() => {
      const el = document.querySelector('[data-scrollview]');
      if (!el) return null;
      return { overflowY: getComputedStyle(el).overflowY, height: el.getBoundingClientRect().height };
    });
    assert.ok(scroll && scroll.overflowY === 'auto' && scroll.height > 0, `scroll branch: ${JSON.stringify(scroll)}`);
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => window.fixture.playCalls.length === 1);
    const expected = Buffer.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45]).toString('base64');
    const play = await page.evaluate(() => window.fixture.playCalls[0]);
    assert.equal(play.mimeType, 'audio/mpeg');
    assert.equal(play.base64, expected);
    assert.ok(await bodyHas('正在读取或播放…'), 'in-flight busy label rendered');
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('试听结束'));
  });

  await test('播放错误中文映射真实渲染可见（EncodingError → 无法解码提示，像素高度>0）', async () => {
    await page.evaluate(() => window.fixture.failNextPlayback('decode failure', 'EncodingError'));
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('当前设备无法解码此音频，请使用其他应用打开。'));
    const rect = await page.evaluate(() => {
      const el = [...document.querySelectorAll('[role="alert"]')].find((n) => n.textContent.includes('当前设备无法解码此音频'));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { height: r.height, text: r.width > 0 };
    });
    assert.ok(rect && rect.height > 0, `error pixels: ${JSON.stringify(rect)}`);
  });

  // MFO-R46-01 (dispatch 137-D): the host's non-delete read failure prose must be
  // mapped to Chinese on every panel exit, and be really visible in the bounded shell.
  const readFailurePixels = async (needle) => page.evaluate((text) => {
    const el = [...document.querySelectorAll('[role="alert"]')].find((n) => n.textContent.includes(text));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { height: r.height, width: r.width };
  }, needle);

  await test('MFO-R46-01 试听读取失败中文映射真实渲染可见（File unavailable. → 中文，像素>0，无英文原文）', async () => {
    await page.evaluate(() => { window.fixture.switchFile('/w/song.mp3'); window.fixture.failNextRead('/w/song.mp3', 'File unavailable.'); });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('暂时无法读取此文件'));
    const rect = await readFailurePixels('暂时无法读取此文件');
    assert.ok(rect && rect.height > 0 && rect.width > 0, `error pixels: ${JSON.stringify(rect)}`);
    const bodyText = await page.evaluate(() => document.getElementById('root').textContent ?? '');
    assert.ok(!bodyText.includes('File unavailable'), 'the host English prose must not reach the Chinese UI');
  });

  await test('MFO-R46-01 web PDF 自动预览读取失败同样中文可见（插件自控刷新错误出口）', async () => {
    // The deletion case above left small.pdf deleted; this case is a file that EXISTS but cannot
    // be read, so restore it first (exactly like the large-PDF case restores big.pdf).
    await page.evaluate(() => {
      window.fixture.files.get('/w/small.pdf').deleted = false;
      window.fixture.failNextRead('/w/small.pdf', 'File unavailable.');
      window.fixture.switchFile('/w/small.pdf');
    });
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('暂时无法读取此文件'));
    const rect = await readFailurePixels('暂时无法读取此文件');
    assert.ok(rect && rect.height > 0 && rect.width > 0, `error pixels: ${JSON.stringify(rect)}`);
    const bodyText = await page.evaluate(() => document.getElementById('root').textContent ?? '');
    assert.ok(!bodyText.includes('File unavailable'), 'the host English prose must not reach the Chinese UI');
    // Restore the file the following iOS share case relies on.
    await page.evaluate(() => window.fixture.switchFile('/w/song.mp3'));
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
  });

  // MFO-R47-01 (dispatch 139): the daemon passes Node fs errors through verbatim, so a
  // real unreadable file surfaces `EACCES: permission denied, open 'E:\私有目录\…'`.
  // The panel must show the Chinese classification with ZERO path/code leakage, at
  // desktop width AND at a 390px mobile width (real pixels, trusted clicks).
  await test('MFO-R47-01 桌面宽屏：真实 EACCES fs 错误（含私有路径）试听出口中文可见且零路径泄漏', async () => {
    await page.evaluate(() => {
      window.fixture.switchFile('/w/song.mp3');
      window.fixture.failNextRead('/w/song.mp3', "EACCES: permission denied, open 'E:\\公司私有目录\\机密 录音.mp3'");
    });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('权限不足，无法读取此文件'));
    const rect = await readFailurePixels('权限不足，无法读取此文件');
    assert.ok(rect && rect.height > 0 && rect.width > 0, `error pixels: ${JSON.stringify(rect)}`);
    const bodyText = await page.evaluate(() => document.getElementById('root').textContent ?? '');
    for (const forbidden of ['EACCES', 'E:\\', '公司私有目录', '机密', 'permission denied']) {
      assert.ok(!bodyText.includes(forbidden), `the panel must not leak ${forbidden}`);
    }
  });

  // 228-B MFO-1: newly whitelisted libuv/POSIX read-path errno (ESTALE stalenetwork
  // handle, EWOULDBLOCK, EUCLEAN) must reach the real panel as the generic Chinese
  // read-failure guidance — never raw English and never the device-decode notice,
  // even when the message contains "decode" without any absolute path.
  await test('228-B MFO-1 桌面宽屏：真实 ESTALE/EWOULDBLOCK 等新 errno 读取错误（无路径、消息含 decode）渲染通用读取失败中文而非解码失败', async () => {
    for (const [code, detail] of [
      ['ESTALE', 'stale file handle while reading decode helper output'],
      ['EWOULDBLOCK', 'resource temporarily unavailable, failed to decode audio frame'],
      ['EUCLEAN', 'structure needs cleaning during decode.mp3 playback'],
    ]) {
      await page.evaluate(({ code, detail }) => {
        window.fixture.switchFile('/w/song.mp3');
        window.fixture.failNextRead('/w/song.mp3', `${code}: ${detail}`);
      }, { code, detail });
      await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
      await pressButton('在 Paseo 内试听');
      const generic = '读取文件失败，请稍后重试或使用其他应用打开。';
      await page.waitForFunction((expected) => (document.getElementById('root').textContent ?? '').includes(expected), generic);
      const rect = await readFailurePixels('读取文件失败，请稍后重试');
      assert.ok(rect && rect.height > 0 && rect.width > 0, `${code} generic read-failure pixels: ${JSON.stringify(rect)}`);
      const bodyText = await page.evaluate(() => document.getElementById('root').textContent ?? '');
      for (const marker of ['读取文件失败', '请稍后重试或使用其他应用打开']) {
        assert.ok(bodyText.includes(marker), `${code}: panel keeps ${marker}: ${bodyText}`);
      }
      for (const forbidden of [code, detail, '无法解码', '当前设备无法解码', '操作失败：']) {
        assert.ok(!bodyText.includes(forbidden), `${code}: panel must not show ${forbidden}: ${bodyText}`);
      }
    }
  });

  await test('MFO-R47-01 R1 桌面宽屏：无引号含空格私有路径试听出口整体脱敏（主控实测原文形状）', async () => {
    await page.evaluate(() => {
      window.fixture.switchFile('/w/song.mp3');
      window.fixture.failNextRead('/w/song.mp3', 'failed reading C:\\Users\\bob smith\\My Docs\\a.txt now');
    });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('操作失败：'));
    const rect = await readFailurePixels('操作失败：');
    assert.ok(rect && rect.height > 0 && rect.width > 0, `error pixels: ${JSON.stringify(rect)}`);
    const bodyText = await page.evaluate(() => document.getElementById('root').textContent ?? '');
    for (const forbidden of ['bob smith', 'My Docs', 'a.txt', 'C:\\', 'smith\\']) {
      assert.ok(!bodyText.includes(forbidden), `the panel must not leak ${forbidden}`);
    }
  });

  // D144-N (dispatch 144): the shared private-text funnel at the real panel exit.
  // Mixed diagnostic carrying Program Files (x86), an apostrophe path and a
  // prefix-glued PGPASSWORD value: the rendered error keeps the reason and the
  // redaction placeholders, and leaks no sentinel fragment or credential.
  await test('D144-N 桌面宽屏：试听失败含空格/撇号路径与前缀凭据——界面中文可见、原因保留、零泄漏', async () => {
    await page.evaluate(() => {
      window.fixture.switchFile('/w/song.mp3');
      window.fixture.failNextRead('/w/song.mp3', "failed to launch C:\\Program Files (x86)\\Secret App\\bin\\run.exe now; custom failure at 'C:\\Users\\O'Brien\\My Docs\\annual report.txt'; PGPASSWORD=syntheticPGPASS123 rejected");
    });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('操作失败：failed to launch'));
    const rect = await readFailurePixels('操作失败：failed to launch');
    assert.ok(rect && rect.height > 0 && rect.width > 0, `error pixels: ${JSON.stringify(rect)}`);
    const bodyText = await page.evaluate(() => document.getElementById('root').textContent ?? '');
    // R98：分号续接的空格路径按隐私优先合并为同一跨度，夹在两条路径之间的
    // "custom failure at " 随跨度隐入 [路径已隐藏]；其余诊断与凭据占位仍须可见。
    for (const marker of ['操作失败：failed to launch', 'rejected', 'PGPASSWORD=[redacted]', '[路径已隐藏]']) {
      assert.ok(bodyText.includes(marker), `panel error keeps ${marker}: ${bodyText}`);
    }
    assert.ok(!bodyText.includes('custom failure at'), `R98 absorbs the path-sandwiched continuation into [路径已隐藏]: ${bodyText}`);
    for (const forbidden of ['Program Files', 'x86', 'Secret App', 'run.exe', "O'Brien", 'My Docs', 'annual report.txt', 'syntheticPGPASS123', 'PGPASSWORD=syntheticPGPASS123', 'C:\\']) {
      assert.ok(!bodyText.includes(forbidden), `the panel must not leak ${forbidden}: ${bodyText}`);
    }
  });

  // MFO-01 (dispatch 207-D, audit-205-c §2.1): ordinary emails in unknown frontend
  // errors are masked by the production display funnel, never only in unit tests.
  // Audio exit: prefixed AudioContext failure -> playbackErrorMessage fallback.
  await test('MFO-01 桌面宽屏：未知试听错误中的普通邮箱真实渲染为 [邮箱已隐藏]，像素可见且零泄漏', async () => {
    await page.evaluate(() => {
      window.fixture.switchFile('/w/song.mp3');
      window.fixture.failNextPlayback('AudioContext unavailable: user bob@example.org denied');
    });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('[邮箱已隐藏]'));
    const expected = '操作失败：AudioContext unavailable: user [邮箱已隐藏] denied';
    const rect = await readFailurePixels(expected);
    assert.ok(rect && rect.height > 0 && rect.width > 0, `masked playback error pixels: ${JSON.stringify(rect)}`);
    const bodyText = await page.evaluate(() => document.getElementById('root').textContent ?? '');
    for (const marker of ['操作失败：AudioContext unavailable: user', '[邮箱已隐藏]', 'denied']) {
      assert.ok(bodyText.includes(marker), `panel error keeps ${marker}: ${bodyText}`);
    }
    for (const forbidden of ['bob@example.org', 'bob@', 'example.org']) {
      assert.ok(!bodyText.includes(forbidden), `the panel must not leak ${forbidden}: ${bodyText}`);
    }
  });

  // PDF preview exit: the plugin-owned controller surfaces the read error -> sanitizeUiErrorMessage.
  await test('MFO-01 桌面宽屏：web PDF 未知错误中的普通邮箱真实渲染为 [邮箱已隐藏]，原因保留且零泄漏', async () => {
    await page.evaluate(() => {
      window.fixture.files.get('/w/small.pdf').deleted = false;
      window.fixture.failNextRead('/w/small.pdf', 'Upload failed for alice@example.com while saving screenshot.png');
      window.fixture.switchFile('/w/small.pdf');
    });
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('[邮箱已隐藏]'));
    const expected = '操作失败：Upload failed for [邮箱已隐藏] while saving screenshot.png';
    const rect = await readFailurePixels(expected);
    assert.ok(rect && rect.height > 0 && rect.width > 0, `masked PDF error pixels: ${JSON.stringify(rect)}`);
    const bodyText = await page.evaluate(() => document.getElementById('root').textContent ?? '');
    for (const marker of ['操作失败：Upload failed for', '[邮箱已隐藏]', 'screenshot.png']) {
      assert.ok(bodyText.includes(marker), `panel error keeps ${marker}: ${bodyText}`);
    }
    for (const forbidden of ['alice@example.com', 'alice@', 'example.com']) {
      assert.ok(!bodyText.includes(forbidden), `the panel must not leak ${forbidden}: ${bodyText}`);
    }
    // Restore the file the following mobile case relies on.
    await page.evaluate(() => window.fixture.switchFile('/w/song.mp3'));
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
  });

  // 218-A / MFO-Z2-03: the browser host double now mirrors the installed SDK useFileUrl
  // ({file,read,state} render keying + deletion generation guard). These two regressions
  // fail on the old double: (1) switching files briefly rendered the previous file's ready
  // preview instead of loading; (2) a late in-flight URL overwrote a deletion error.
  await test('MFO-Z2-03 218-A：切换文件首帧即官方 loading，不残留上一文件预览；URL 到达后显示新文件', async () => {
    await page.evaluate(() => {
      window.fixture.files.get('/w/small.pdf').deleted = false;
      window.fixture.files.get('/w/small2.pdf').deleted = false;
      window.fixture.releaseHeldUrl('/w/small2.pdf');
      window.fixture.resetUrlCalls();
      window.fixture.switchFile('/w/small.pdf');
    });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const firstSrc = await page.getAttribute('iframe[data-testid="file-open-preview"]', 'src');
    await page.evaluate(() => window.fixture.holdNextUrl('/w/small2.pdf'));
    const frame = await page.evaluate(async () => {
      window.fixture.switchFile('/w/small2.pdf');
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))));
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      return {
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        loading: document.querySelectorAll('[data-loading]').length,
        src: iframe?.getAttribute('src') ?? null,
        text: document.getElementById('root').textContent ?? '',
      };
    });
    assert.equal(frame.iframes, 0, `first committed frame for the switched file must be loading, never the previous file's preview: ${JSON.stringify(frame)}`);
    assert.ok(frame.loading >= 1, `official Loading must be rendered while the new URL is in flight: ${JSON.stringify(frame)}`);
    assert.ok(frame.text.includes('small2.pdf'), 'the new file name is already shown');
    await page.evaluate(() => window.fixture.releaseHeldUrl('/w/small2.pdf'));
    await page.waitForFunction((previous) => {
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      return !!iframe && iframe.getAttribute('src') !== previous;
    }, firstSrc);
    const secondSrc = await page.getAttribute('iframe[data-testid="file-open-preview"]', 'src');
    assert.ok(secondSrc && secondSrc !== firstSrc, 'after the new URL arrives, the iframe shows the new file, not the previous blob');
    assert.equal(await page.locator('[data-loading]').count(), 0, 'loading disappears once the new URL is ready');
    await page.evaluate(() => window.fixture.switchFile('/w/song.mp3'));
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
  });

  await test('MFO-Z2-03 218-A：useFileUrl 切换文件的首个渲染帧即返回 loading（键控 {file,read,state}），绝不沿用上一文件 ready URL', async () => {
    await page.evaluate(() => {
      for (const path of ['/w/probe.pdf', '/w/probe2.pdf']) {
        window.fixture.files.get(path).deleted = false;
        window.fixture.releaseHeldUrl(path);
      }
      window.fixture.setUrlProbe('/w/probe.pdf');
    });
    await page.waitForFunction(() => window.fixture.urlProbe?.status === 'ready');
    await page.evaluate(() => {
      window.fixture.resetUrlProbeLog();
      window.fixture.setUrlProbe('/w/probe2.pdf');
    });
    await page.waitForFunction(() => window.fixture.urlProbe?.status === 'ready' && window.fixture.urlProbe?.url);
    const log = await page.evaluate(() => window.fixture.urlProbeRenderLog);
    const firstFrameForNewFile = log.find((entry) => entry.filePath === '/w/probe2.pdf');
    assert.ok(firstFrameForNewFile, `the switched probe rendered at least once: ${JSON.stringify(log)}`);
    assert.equal(firstFrameForNewFile.status, 'loading', `the very first render frame for the new file must be loading, not the previous file's ready URL: ${JSON.stringify(log)}`);
    assert.equal(firstFrameForNewFile.url, null);
    await page.evaluate(() => window.fixture.setUrlProbe(null));
  });

  await test('MFO-Z2-03 218-A：删除事件使在途 URL 失效，迟到成功结果不得把 PluginFileDeletedError 覆盖回 ready', async () => {
    await page.evaluate(() => {
      const record = window.fixture.files.get('/w/probe.pdf');
      record.deleted = false;
      window.fixture.releaseHeldUrl('/w/probe.pdf');
      window.fixture.setUrlProbe('/w/probe.pdf');
    });
    await page.waitForFunction(() => window.fixture.urlProbe?.status === 'ready');
    await page.evaluate(() => window.fixture.setUrlProbe(null));
    await page.evaluate(() => {
      // Faithful single currentUrl slot: a same-revision remount would be served from the
      // host cache synchronously. A real disk change gives the new probe a fresh revision.
      window.fixture.emitChanged('/w/probe.pdf', 2048);
      window.fixture.holdNextUrl('/w/probe.pdf');
      window.fixture.setUrlProbe('/w/probe.pdf');
    });
    await page.waitForFunction(() => window.fixture.urlProbe?.status === 'loading');
    await page.evaluate(() => window.fixture.deleteFile('/w/probe.pdf'));
    await page.waitForFunction(() => window.fixture.urlProbe?.status === 'error');
    const during = await page.evaluate(() => ({ status: window.fixture.urlProbe.status, name: window.fixture.urlProbe.error?.name }));
    assert.equal(during.status, 'error');
    assert.equal(during.name, 'PluginFileDeletedError');
    // Release the in-flight URL AFTER deletion: it resolves with a blob URL, but the
    // generation incremented by the delete event must discard it.
    await page.evaluate(() => window.fixture.releaseHeldUrl('/w/probe.pdf'));
    await page.waitForTimeout(120);
    const after = await page.evaluate(() => ({
      status: window.fixture.urlProbe?.status,
      url: window.fixture.urlProbe?.url ?? null,
      name: window.fixture.urlProbe?.error?.name,
    }));
    assert.equal(after.status, 'error', `late in-flight URL must not overwrite the deletion error: ${JSON.stringify(after)}`);
    assert.equal(after.url, null);
    assert.equal(after.name, 'PluginFileDeletedError');
    await page.evaluate(() => {
      window.fixture.files.get('/w/probe.pdf').deleted = false;
      window.fixture.setUrlProbe(null);
    });
  });

  await test('MFO-R47-01 390 宽移动端：web PDF 自动预览出口真实 EBUSY fs 错误中文可见且零路径泄漏', async () => {
    await page.evaluate(() => {
      window.fixture.setPaneWidth(390);
      window.fixture.setCompact(true);
      window.fixture.files.get('/w/small.pdf').deleted = false;
      window.fixture.failNextRead('/w/small.pdf', "EBUSY: resource busy or locked, open 'E:\\私有 目录\\报告.pdf'");
      window.fixture.switchFile('/w/small.pdf');
    });
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('文件正被其他程序占用'));
    const bounds = await rectOf('[data-pane-bounds]');
    assert.ok(bounds && bounds.width === 390, `390px mobile bounds: ${JSON.stringify(bounds)}`);
    const rect = await readFailurePixels('文件正被其他程序占用');
    assert.ok(rect && rect.height > 0 && rect.width > 0 && rect.width <= 390, `error pixels inside 390px: ${JSON.stringify(rect)}`);
    const bodyText = await page.evaluate(() => document.getElementById('root').textContent ?? '');
    for (const forbidden of ['EBUSY', 'E:\\', '私有', 'resource busy']) {
      assert.ok(!bodyText.includes(forbidden), `the panel must not leak ${forbidden}`);
    }
    // Restore the desktop layout and the file the following iOS share case relies on.
    await page.evaluate(() => { window.fixture.setPaneWidth(null); window.fixture.setCompact(false); window.fixture.switchFile('/w/song.mp3'); });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
  });

  await test('iOS 模拟：试听中真实点击分享不被锁，系统分享收到本机 file:// 与文件名', async () => {
    await page.evaluate(() => { window.fixture.setPlatform('ios'); window.fixture.playbackDelayMs = 800; window.fixture.resetPlayCalls(); window.fixture.resetShareCalls(); });
    await page.waitForSelector('[role="button"][aria-label="使用其他应用打开"]');
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => window.fixture.playCalls.length === 1);
    // While audio is in flight, the share entry stays enabled (independent serial).
    const share = page.locator('[role="button"][aria-label="使用其他应用打开"]');
    assert.equal(await share.getAttribute('aria-disabled'), null, 'listen never locks share');
    await share.click();
    await page.waitForFunction(() => window.fixture.shareCalls.length === 1);
    const shareCall = await page.evaluate(() => window.fixture.shareCalls[0]);
    assert.deepEqual(shareCall.content, { url: 'file:///cache/song.mp3', title: 'song.mp3' });
    assert.equal(shareCall.options.subject, 'song.mp3');
    // The share completes while audio is still in flight; its message renders now
    // (the single message field is later overwritten by the finishing audio).
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('系统分享菜单已关闭'));
    assert.ok(await bodyHas('正在读取或播放…'), 'audio still in flight after the share');
    // The audio operation was NOT cancelled by the share.
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('试听结束'));
    await page.evaluate(() => { window.fixture.playbackDelayMs = 300; window.fixture.setPlatform('web'); });
  });

  await test('420px 窄分屏（compact）：门按钮像素完整可见，批准后 iframe ≥220 且不溢出', async () => {
    await page.evaluate(() => { window.fixture.setCompact(true); window.fixture.switchFile('/w/big2.pdf'); });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    const bounds = await rectOf('[data-pane-bounds]');
    assert.ok(bounds && bounds.width === 420, `narrow bounds: ${JSON.stringify(bounds)}`);
    const gate = await rectOf('[role="button"][aria-label="加载 PDF 预览"]');
    assert.ok(gate && gate.height >= 52 && gate.left >= bounds.left && gate.left + gate.width <= bounds.left + bounds.width + 1, `gate inside narrow bounds: ${JSON.stringify({ gate, bounds })}`);
    await pressButton('加载 PDF 预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const rect = await iframeRect();
    assert.ok(rect && rect.height >= 220 && rect.width <= 420, `narrow iframe pixels: ${JSON.stringify(rect)}`);
    const overflow = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="plugin-file-panel-safe-area"]');
      return el.scrollWidth <= el.clientWidth + 1;
    });
    assert.ok(overflow, 'no horizontal overflow in the bounded narrow panel');
    await pressButton('关闭预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]', { state: 'detached' });
  });

  // 224-B MFO-04: the browser fixture now mirrors the real FileHandle revision
  // contract: changed bumps the revision, the next file.url() mints a new blob URL
  // from the new bytes and releases the previous URL.
  await test('MFO-04 224-B：小 PDF changed 后按新版本生成新 URL、释放旧 URL，自动预览原位刷新', async () => {
    const refreshedPdf = new TextEncoder().encode(
      "%PDF-1.4\n% MFO-04 refreshed version marker\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
      "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
      "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Size 4/Root 1 0 R>>\n%%EOF",
    );
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      window.fixture.files.get('/w/small.pdf').deleted = false;
      window.fixture.switchFile('/w/small.pdf');
    });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const before = await page.evaluate(() => ({
      src: document.querySelector('iframe[data-testid="file-open-preview"]')?.getAttribute('src') ?? null,
      calls: window.fixture.files.get('/w/small.pdf').urlCalls,
    }));
    assert.ok(before.src && before.src.startsWith('blob:'), `initial small PDF iframe has a blob URL: ${JSON.stringify(before)}`);
    await page.evaluate(() => {
      const original = URL.revokeObjectURL.bind(URL);
      const spy = { calls: [], restore: null };
      URL.revokeObjectURL = (url) => { spy.calls.push(url); original(url); };
      spy.restore = () => { URL.revokeObjectURL = original; };
      window.__mfo04RevokeSpy = spy;
    });
    await page.evaluate((bytes) => {
      window.fixture.changeFile('/w/small.pdf', new Uint8Array(bytes));
    }, [...refreshedPdf]);
    await page.waitForFunction((previous) => {
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      return !!src && src !== previous;
    }, before.src);
    const after = await page.evaluate(async (previous) => {
      const record = window.fixture.files.get('/w/small.pdf');
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const body = src ? await (await fetch(src)).text() : '';
      const revoked = [...(window.__mfo04RevokeSpy?.calls ?? [])];
      window.__mfo04RevokeSpy?.restore?.();
      window.__mfo04RevokeSpy = null;
      return {
        src,
        body,
        calls: record.urlCalls,
        released: [...(record.releasedUrls ?? [])],
        revoked,
      };
    }, before.src);
    assert.ok(after.src && after.src !== before.src, `changed must mint a new object URL: ${JSON.stringify({ before, after })}`);
    assert.ok(after.body.includes('MFO-04 refreshed version marker'), 'the new iframe blob serves the new file version bytes');
    assert.ok(after.released.includes(before.src), `the previous blob URL was released: ${JSON.stringify(after)}`);
    assert.ok(after.revoked.includes(before.src), `URL.revokeObjectURL was really called for the previous URL: ${JSON.stringify(after)}`);
    assert.ok(after.calls > before.calls, 'the plugin-controlled refresh reloaded through file.url() for the new revision');
    await page.evaluate(() => { window.fixture.switchFile('/w/song.mp3'); });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
  });

  // 224-B MFO-03: native preview URL must be bound to its producing file handle; the
  // very first animation frame after retargeting to another file must not show the old
  // preview's controls or content.
  await test('MFO-03 224-B：原生预览 retarget 到新文件首帧不显示旧关闭/分享控件或旧预览', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('ios');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      window.fixture.files.get('/w/big.pdf').deleted = false;
      window.fixture.switchFile('/w/big.pdf');
    });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内预览"]');
    await pressButton('在 Paseo 内预览');
    await page.waitForSelector('[role="button"][aria-label="关闭预览"]');
    assert.ok(await bodyHas('使用其他应用打开'), 'native preview is showing its old close/share controls before the switch');
    const frames = await page.evaluate(async () => {
      const root = document.getElementById('root');
      const snap = () => ({
        buttons: [...root.querySelectorAll('[role="button"]')].map((node) => node.getAttribute('aria-label')),
        text: root.textContent ?? '',
        iframes: root.querySelectorAll('iframe').length,
      });
      const samples = [];
      window.fixture.switchFile('/w/song.mp3');
      await new Promise((resolve) => requestAnimationFrame(() => {
        samples.push({ phase: 'raf1', ...snap() });
        requestAnimationFrame(() => {
          samples.push({ phase: 'raf2', ...snap() });
          resolve(null);
        });
      }));
      return samples;
    });
    for (const frame of frames) {
      assert.ok(frame.text.includes('song.mp3'), `${frame.phase}: new file name is shown: ${JSON.stringify(frame)}`);
      assert.ok(!frame.buttons.includes('关闭预览'), `${frame.phase}: the previous preview's close control must never appear for the new file: ${JSON.stringify(frame)}`);
      assert.ok(
        frame.buttons.includes('在 Paseo 内试听') || frame.buttons.includes('使用其他应用打开'),
        `${frame.phase}: the new file renders its own native actions: ${JSON.stringify(frame)}`,
      );
      assert.equal(frame.iframes, 0, `${frame.phase}: no preview frame is attributed to the new audio file`);
    }
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.switchFile('/w/song.mp3');
    });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
  });

  // 224-B MFO-01: a manually approved >20 MB PDF fetches its URL one-shot (never via the
  // auto-reloading useFileUrl hook); changed revokes approval with ZERO new file.url()
  // calls, and a late in-flight result is discarded.
  await test('MFO-01 224-B：手动批准大 PDF 不用自动重读 hook，changed 撤销批准且全程零新增 file.url()', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get('/w/big.pdf');
      record.deleted = false;
      record.urlCalls = 0;
      window.fixture.releaseHeldUrl('/w/big.pdf');
      window.fixture.resetUrlCalls();
      window.fixture.switchFile('/w/big.pdf');
    });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    assert.equal(await page.evaluate(() => window.fixture.files.get('/w/big.pdf').urlCalls), 0, 'the unapproved gate calls file.url() zero times');
    await pressButton('加载 PDF 预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const approved = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/big.pdf').urlCalls,
      hookCalls: window.fixture.useFileUrlHookCalls.filter((path) => path === '/w/big.pdf').length,
      fileUrlCalls: [...window.fixture.fileUrlCalls],
    }));
    assert.equal(approved.urlCalls, 1, `manual approval fetches the whole file exactly once: ${JSON.stringify(approved)}`);
    assert.deepEqual(approved.fileUrlCalls, ['/w/big.pdf'], 'exactly one real file.url() call for the approval');
    await page.evaluate(() => {
      window.fixture.files.get('/w/big.pdf').urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.emitChanged('/w/big.pdf');
    });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]', { state: 'detached' });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.waitForTimeout(150);
    const afterChanged = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/big.pdf').urlCalls,
      fileUrlCalls: [...window.fixture.fileUrlCalls],
      hookCalls: window.fixture.useFileUrlHookCalls.filter((path) => path === '/w/big.pdf').length,
      iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
    }));
    assert.equal(afterChanged.urlCalls, 0, `changed must not start any new file.url() after revoking approval: ${JSON.stringify(afterChanged)}`);
    assert.deepEqual(afterChanged.fileUrlCalls, [], `no new file.url() call after changed: ${JSON.stringify(afterChanged)}`);
    assert.equal(approved.hookCalls, 0, 'the manual large-PDF path never mounts the auto-reloading useFileUrl hook');
    assert.equal(afterChanged.hookCalls, 0, 'no auto-reloading hook watcher exists on the manual path');
    assert.equal(afterChanged.iframes, 0, 'the preview is retired back to the gate');
  });

  await test('MFO-01 224-B：手动批准大 PDF 的 URL 迟到结果在 changed 撤权后被丢弃，不重新显示旧内容', async () => {
    await page.evaluate(() => {
      const record = window.fixture.files.get('/w/big.pdf');
      record.deleted = false;
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.holdNextUrl('/w/big.pdf');
      window.fixture.switchFile('/w/big.pdf');
    });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await pressButton('加载 PDF 预览');
    await page.waitForFunction(() => window.fixture.files.get('/w/big.pdf').urlCalls === 1);
    assert.equal(await page.locator('iframe[data-testid="file-open-preview"]').count(), 0, 'the held URL has not arrived yet');
    // Revoke the approval while file.url() is still in flight, then let the late value arrive.
    await page.evaluate(() => window.fixture.emitChanged('/w/big.pdf'));
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.evaluate(() => window.fixture.releaseHeldUrl('/w/big.pdf'));
    await page.waitForTimeout(200);
    const late = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/big.pdf').urlCalls,
      iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
      gate: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
      text: document.getElementById('root').textContent ?? '',
    }));
    assert.equal(late.iframes, 0, `a late URL after revocation must be discarded: ${JSON.stringify(late)}`);
    assert.equal(late.gate, 1, 'the panel stays at the manual-approval gate');
    assert.equal(late.urlCalls, 1, `the late result must not trigger another file.url() call: ${JSON.stringify(late)}`);
    assert.ok(!late.text.includes('关闭预览'), 'no stale preview controls appear');
  });

  // R108 / M1 (240-P): the plugin owns web PDF refresh. The real host updates
  // `file.size` BEFORE notifying watchers, and the host useFileUrl watcher used to
  // call file.url() synchronously on `changed`, re-reading a now >20MB file before
  // React could unmount. These real-browser checks assert the replacement reads the
  // fresh size first and performs ZERO new file.url() calls when crossing the gate.
  await test('R108 M1 桌面宽屏：小 PDF 自动预览后外部写大，跨门限新增读取次数为 0，回到确认界面', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get('/w/grow.pdf');
      record.deleted = false;
      record.size = 1024;
      record.latest = { size: 1024, modifiedAt: record.modifiedAt, revision: record.revision };
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile('/w/grow.pdf');
    });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const initial = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/grow.pdf').urlCalls,
      hookMounts: [...window.fixture.useFileUrlHookCalls],
      sandbox: document.querySelector('iframe[data-testid="file-open-preview"]').getAttribute('sandbox'),
    }));
    assert.ok(initial.urlCalls >= 1, 'the under-limit PDF auto-loads through file.url()');
    assert.equal(initial.sandbox, null, 'a real PDF response keeps the host DocumentFrame without a sandbox attribute');
    // External writer grows the file beyond 20MB. FileHandle.receive sets stat first.
    await page.evaluate(() => {
      const record = window.fixture.files.get('/w/grow.pdf');
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.emitChanged('/w/grow.pdf', 20 * 1024 * 1024 + 1);
    });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.waitForTimeout(180);
    const crossed = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/grow.pdf').urlCalls,
      fileUrlCalls: [...window.fixture.fileUrlCalls],
      hookMounts: [...window.fixture.useFileUrlHookCalls],
      iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
      text: document.getElementById('root').textContent ?? '',
    }));
    assert.equal(crossed.urlCalls, 0, `R108 M1: crossing the 20MB gate must add ZERO file.url() reads: ${JSON.stringify(crossed)}`);
    assert.deepEqual(crossed.fileUrlCalls, [], 'no real file.url() invocation was made while crossing the gate');
    assert.equal(crossed.iframes, 0, 'the old auto preview iframe is retired');
    assert.ok(crossed.text.includes('grow.pdf'));
    assert.ok(crossed.text.includes('自动预览上限'), 'the confirmation gate explanation is visible');
    assert.deepEqual(initial.hookMounts, [], 'the plugin-controlled PDF path never mounts the auto-reloading host useFileUrl hook');
    // Only the explicit confirmation may read the now-large file.
    await pressButton('加载 PDF 预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const approved = await page.evaluate(() => {
      const record = window.fixture.files.get('/w/grow.pdf');
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const rect = iframe.getBoundingClientRect();
      return {
        urlCalls: record.urlCalls,
        fileUrlCalls: [...window.fixture.fileUrlCalls],
        sandbox: iframe.getAttribute('sandbox'),
        height: rect.height,
      };
    });
    assert.equal(approved.urlCalls, 1, 'one explicit click performs exactly one file.url() read');
    assert.deepEqual(approved.fileUrlCalls, ['/w/grow.pdf']);
    assert.equal(approved.sandbox, null);
    assert.ok(approved.height >= 220, `approved PDF iframe pixels: ${JSON.stringify(approved)}`);
    // A further external change after approval retires the preview without reading again.
    await page.evaluate(() => {
      const record = window.fixture.files.get('/w/grow.pdf');
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.emitChanged('/w/grow.pdf', 20 * 1024 * 1024 + 2);
    });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]', { state: 'detached' });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.waitForTimeout(180);
    const afterApprovalChanged = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/grow.pdf').urlCalls,
      fileUrlCalls: [...window.fixture.fileUrlCalls],
      iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
    }));
    assert.equal(afterApprovalChanged.urlCalls, 0, `a changed large PDF after approval must not be re-read: ${JSON.stringify(afterApprovalChanged)}`);
    assert.deepEqual(afterApprovalChanged.fileUrlCalls, []);
    assert.equal(afterApprovalChanged.iframes, 0);
  });

  await test('R108 M1 390 宽移动端：跨门限时读取次数为 0，门限按钮真实可见', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setPaneWidth(390);
      window.fixture.setCompact(true);
      const record = window.fixture.files.get('/w/grow390.pdf');
      record.deleted = false;
      record.size = 2048;
      record.latest = { size: 2048, modifiedAt: record.modifiedAt, revision: record.revision };
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile('/w/grow390.pdf');
    });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const initial = await page.evaluate(() => {
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const rect = iframe.getBoundingClientRect();
      return {
        sandbox: iframe.getAttribute('sandbox'),
        height: rect.height,
        width: rect.width,
        hookMounts: [...window.fixture.useFileUrlHookCalls],
      };
    });
    assert.equal(initial.sandbox, null);
    assert.ok(initial.height >= 220 && initial.width <= 390, `390px auto preview pixels: ${JSON.stringify(initial)}`);
    await page.evaluate(() => {
      const record = window.fixture.files.get('/w/grow390.pdf');
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.emitChanged('/w/grow390.pdf', 20 * 1024 * 1024 + 1);
    });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.waitForTimeout(180);
    const crossed = await page.evaluate(() => {
      const bounds = document.querySelector('[data-pane-bounds]').getBoundingClientRect();
      const gateEl = document.querySelector('[role="button"][aria-label="加载 PDF 预览"]');
      const gate = gateEl.getBoundingClientRect();
      return {
        boundsWidth: bounds.width,
        gate: { left: gate.left, width: gate.width, height: gate.height },
        right: gate.right,
        boundRight: bounds.right,
        urlCalls: window.fixture.files.get('/w/grow390.pdf').urlCalls,
        fileUrlCalls: [...window.fixture.fileUrlCalls],
        hookMounts: [...window.fixture.useFileUrlHookCalls],
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        text: document.getElementById('root').textContent ?? '',
      };
    });
    assert.equal(crossed.urlCalls, 0, `R108 M1 390px: crossing the 20MB gate must add ZERO file.url() reads: ${JSON.stringify(crossed)}`);
    assert.deepEqual(crossed.fileUrlCalls, [], '390px crossing gate triggers no real file.url() invocation');
    assert.equal(crossed.iframes, 0, '390px stale preview is retired');
    assert.equal(crossed.boundsWidth, 390);
    assert.ok(crossed.gate.height >= 52 && crossed.gate.left >= 0 && crossed.right <= crossed.boundRight + 1, `390px gate pixels: ${JSON.stringify(crossed)}`);
    assert.ok(crossed.text.includes('grow390.pdf') && crossed.text.includes('自动预览上限'));
    assert.deepEqual(initial.hookMounts, [], '390px plugin-controlled path never mounts host useFileUrl');
    await page.evaluate(() => { window.fixture.setPaneWidth(null); window.fixture.setCompact(false); });
  });

  await test('R108 M1 超限后又变小：跨门限零读取，恢复 ≤20MB 后自动恢复预览', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get('/w/shrink.pdf');
      record.deleted = false;
      record.size = 1024;
      record.latest = { size: 1024, modifiedAt: record.modifiedAt, revision: record.revision };
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile('/w/shrink.pdf');
    });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.evaluate(() => {
      const record = window.fixture.files.get('/w/shrink.pdf');
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.emitChanged('/w/shrink.pdf', 21 * 1024 * 1024);
    });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.waitForTimeout(150);
    const over = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/shrink.pdf').urlCalls,
      iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
    }));
    assert.equal(over.urlCalls, 0, `growing beyond the limit must not read: ${JSON.stringify(over)}`);
    assert.equal(over.iframes, 0);
    // Truncated externally back under the auto-preview threshold: no approval is inherited,
    // but the now-small revision is eligible for the normal automatic preview again.
    await page.evaluate(() => window.fixture.emitChanged('/w/shrink.pdf', 4096));
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForTimeout(120);
    const shrunk = await page.evaluate(() => {
      const record = window.fixture.files.get('/w/shrink.pdf');
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const rect = iframe.getBoundingClientRect();
      return {
        urlCalls: record.urlCalls,
        fileUrlCalls: [...window.fixture.fileUrlCalls],
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        gates: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
        height: rect.height,
        text: document.getElementById('root').textContent ?? '',
      };
    });
    assert.equal(shrunk.urlCalls, 1, `shrinking back under the limit resumes automatic preview with one fresh read: ${JSON.stringify(shrunk)}`);
    assert.deepEqual(shrunk.fileUrlCalls, ['/w/shrink.pdf']);
    assert.equal(shrunk.iframes, 1);
    assert.equal(shrunk.gates, 0);
    assert.ok(shrunk.height >= 220);
    assert.ok(shrunk.text.includes('4.0 KB'), 'the live size shown is the shrunk revision');
  });

  await test('R108 M1 连续快速变化：超限→变小→再超限只读取中间小版本一次，迟到结果不覆盖门限', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get('/w/rapid.pdf');
      record.deleted = false;
      record.size = 1024;
      record.latest = { size: 1024, modifiedAt: record.modifiedAt, revision: record.revision };
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile('/w/rapid.pdf');
    });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.evaluate(() => {
      const record = window.fixture.files.get('/w/rapid.pdf');
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      const over = 20 * 1024 * 1024 + 1;
      window.fixture.emitChanged('/w/rapid.pdf', over);
      window.fixture.emitChanged('/w/rapid.pdf', 3072);
      window.fixture.emitChanged('/w/rapid.pdf', over + 1);
    });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.waitForTimeout(220);
    const rapid = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/rapid.pdf').urlCalls,
      fileUrlCalls: [...window.fixture.fileUrlCalls],
      iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
      loading: document.querySelectorAll('[data-loading]').length,
      gates: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
      text: document.getElementById('root').textContent ?? '',
    }));
    assert.equal(rapid.urlCalls, 1, `only the intermediate small revision may start a read; over-limit changes start none: ${JSON.stringify(rapid)}`);
    assert.deepEqual(rapid.fileUrlCalls, ['/w/rapid.pdf']);
    assert.equal(rapid.iframes, 0, 'the late URL for the superseded small revision never becomes an iframe');
    assert.equal(rapid.loading, 0);
    assert.equal(rapid.gates, 1);
    assert.ok(rapid.text.includes('rapid.pdf') && rapid.text.includes('自动预览上限'));
  });

  await test('R108 M1 读取中途变大：在途 URL 跨门限后零新增读取，迟到成功结果被丢弃并停留门限', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get('/w/inflight.pdf');
      record.deleted = false;
      record.size = 1024;
      record.latest = { size: 1024, modifiedAt: record.modifiedAt, revision: record.revision };
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.holdNextUrl('/w/inflight.pdf');
      window.fixture.switchFile('/w/inflight.pdf');
    });
    await page.waitForFunction(() => window.fixture.files.get('/w/inflight.pdf').urlCalls === 1);
    assert.ok(await page.locator('[data-loading]').count() >= 1, 'the under-limit initial read is visibly in flight');
    await page.evaluate(() => window.fixture.emitChanged('/w/inflight.pdf', 20 * 1024 * 1024 + 1));
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    const during = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/inflight.pdf').urlCalls,
      fileUrlCalls: [...window.fixture.fileUrlCalls],
      iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
    }));
    assert.equal(during.urlCalls, 1, `the read already in flight before crossing is the only one; no new read may start: ${JSON.stringify(during)}`);
    assert.deepEqual(during.fileUrlCalls, ['/w/inflight.pdf']);
    assert.equal(during.iframes, 0);
    await page.evaluate(() => window.fixture.releaseHeldUrl('/w/inflight.pdf'));
    await page.waitForTimeout(260);
    const late = await page.evaluate(() => ({
      urlCalls: window.fixture.files.get('/w/inflight.pdf').urlCalls,
      iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
      loading: document.querySelectorAll('[data-loading]').length,
      gates: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
      text: document.getElementById('root').textContent ?? '',
    }));
    assert.equal(late.urlCalls, 1, 'releasing the stale URL triggers no additional read');
    assert.equal(late.iframes, 0, 'a URL that resolves after the file grew past 20MB is discarded');
    assert.equal(late.loading, 0);
    assert.equal(late.gates, 1);
    assert.ok(late.text.includes('inflight.pdf') && !late.text.includes('关闭预览'));
  });

  await test('R108 M1 切换文件：旧文件迟到的 URL 不显示，也不触发或覆盖新文件的自动预览', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const a = window.fixture.files.get('/w/switch-a.pdf');
      const b = window.fixture.files.get('/w/switch-b.pdf');
      a.deleted = false;
      b.deleted = false;
      a.size = 1024;
      b.size = 2048;
      a.urlCalls = 0;
      b.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.holdNextUrl('/w/switch-a.pdf');
      window.fixture.switchFile('/w/switch-a.pdf');
    });
    await page.waitForFunction(() => window.fixture.files.get('/w/switch-a.pdf').urlCalls === 1);
    await page.evaluate(() => window.fixture.switchFile('/w/switch-b.pdf'));
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const bFrame = await page.evaluate(() => ({
      src: document.querySelector('iframe[data-testid="file-open-preview"]').getAttribute('src'),
      bUrlCalls: window.fixture.files.get('/w/switch-b.pdf').urlCalls,
      text: document.getElementById('root').textContent ?? '',
    }));
    assert.ok(bFrame.src && bFrame.src.startsWith('blob:'));
    assert.equal(bFrame.bUrlCalls, 1);
    assert.ok(bFrame.text.includes('switch-b.pdf'));
    await page.evaluate(() => window.fixture.releaseHeldUrl('/w/switch-a.pdf'));
    await page.waitForTimeout(260);
    const switched = await page.evaluate(() => ({
      src: document.querySelector('iframe[data-testid="file-open-preview"]')?.getAttribute('src') ?? null,
      iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
      aUrlCalls: window.fixture.files.get('/w/switch-a.pdf').urlCalls,
      bUrlCalls: window.fixture.files.get('/w/switch-b.pdf').urlCalls,
      text: document.getElementById('root').textContent ?? '',
    }));
    assert.equal(switched.iframes, 1);
    assert.equal(switched.src, bFrame.src, 'the late URL of the previous file never replaces the current preview');
    assert.equal(switched.aUrlCalls, 1, 'the stale read causes no further read');
    assert.equal(switched.bUrlCalls, 1, 'switching does not add reads for the new file');
    assert.ok(switched.text.includes('switch-b.pdf') && !switched.text.includes('switch-a.pdf'));
  });

  await test('R108 M4 文档框架替身：异步读取 blob 的 Content-Type 决定沙箱，非 PDF 响应带空 sandbox', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get('/w/sandbox-mismatch.pdf');
      record.deleted = false;
      record.size = 1024;
      record.latest = { size: 1024, modifiedAt: record.modifiedAt, revision: record.revision };
      record.urlCalls = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile('/w/sandbox-mismatch.pdf');
    });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const frame = await page.evaluate(() => {
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      return {
        src: iframe?.getAttribute('src') ?? null,
        hasSandboxAttribute: iframe?.hasAttribute('sandbox') ?? null,
        sandbox: iframe?.getAttribute('sandbox') ?? null,
        referrerPolicy: iframe?.getAttribute('referrerpolicy') ?? null,
        urlCalls: window.fixture.files.get('/w/sandbox-mismatch.pdf').urlCalls,
      };
    });
    assert.ok(frame.src && frame.src.startsWith('blob:'), `the frame appears only after the async blob fetch: ${JSON.stringify(frame)}`);
    assert.equal(frame.hasSandboxAttribute, true);
    assert.equal(frame.sandbox, '', 'non-PDF Content-Type gets the host empty sandbox attribute');
    assert.equal(frame.referrerPolicy, 'no-referrer');
    assert.equal(frame.urlCalls, 1);
  });

  // R108 R2 (240-P-r2): the real host FileHandle keeps ONE currentUrl slot and its
  // createUrl() unconditionally releases whichever URL is current when a call finishes.
  // Overlapping plugin file.url() calls can therefore revoke the Blob URL currently shown.
  // The plugin controller must keep at most one outstanding file.url() and only read the
  // latest revision serially, so every final displayed Blob URL stays live.
  await test('R135 MFO-1 T1 真实浏览器：保真 adopt 回滚下 B→C 严格单飞，绝不显示旧 B，一键重试显示最新 C', async () => {
    const path = '/w/t1-race.pdf';
    const B_MARKER = 'R135 MFO-1 T1 slow B revision';
    const C_MARKER = 'R135 MFO-1 T1 fast C revision';
    await page.evaluate((path) => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, 1024);
      record.deleted = false;
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.releaseHeldUrl(path);
      window.fixture.resetUrlCalls();
      window.fixture.switchFile(path);
    }, path);
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const initialSrc = await page.getAttribute('iframe[data-testid="file-open-preview"]', 'src');
    assert.ok(initialSrc && initialSrc.startsWith('blob:'), 'the initial under-limit revision A renders its Blob URL');
    // Revision B: hold this refresh call in flight (slow).
    await page.evaluate(({ path, marker }) => {
      window.fixture.holdNextUrl(path);
      const bytesB = new TextEncoder().encode(`%PDF-1.4\n% ${marker}\n%%EOF`);
      window.fixture.changeFile(path, bytesB, 2048);
    }, { path, marker: B_MARKER });
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlCalls === 2 && record.urlInFlight === 1;
    }, path);
    // Revision C arrives while B is still pending. C would complete immediately if called.
    await page.evaluate(({ path, marker }) => {
      const bytesC = new TextEncoder().encode(`%PDF-1.4\n% ${marker}\n%%EOF`);
      window.fixture.changeFile(path, bytesC, 3072);
    }, { path, marker: C_MARKER });
    await page.waitForTimeout(220);
    // Release the slow B call. The faithful host adopts B and rolls its public stat back to B
    // (2048, revision 1), installing cached blob:B. R135 r3: the abandoned B settlement poisons
    // the shared host cache, so the automatic path performs ZERO trailing I/O (no cached url(),
    // no readBytes) and fails closed with the recoverable stale-cache error.
    await page.evaluate((path) => window.fixture.releaseHeldUrl(path), path);
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      const text = document.getElementById('root').textContent ?? '';
      return record.urlCalls === 2 && record.urlInFlight === 0 && record.readBytesCalls === 0 && text.includes('文件已更新') && text.includes('重试');
    }, path);
    await page.waitForTimeout(250);
    const stale = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const alertEl = [...document.querySelectorAll('[role="alert"]')].find((n) => n.textContent.includes('文件已更新'));
      const retryEl = document.querySelector('[role="button"][aria-label="重试"]');
      const alertRect = alertEl?.getBoundingClientRect();
      const retryRect = retryEl?.getBoundingClientRect();
      return {
        src: iframe?.getAttribute('src') ?? null,
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        text: document.getElementById('root').textContent ?? '',
        alertRect: alertRect ? { width: alertRect.width, height: alertRect.height } : null,
        retryRect: retryRect ? { width: retryRect.width, height: retryRect.height } : null,
        oldBUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        released: [...record.releasedUrls],
        stat: { size: record.size, revision: record.revision },
        latest: { ...record.latest },
        urlCalls: record.urlCalls,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        callRevisions: record.urlCallLog.map((call) => call.revision),
        cached: record.urlCallLog.map((call) => call.cached),
      };
    }, path);
    const staleSummary = { maxInFlight: stale.maxInFlight, urlCalls: stale.urlCalls, callRevisions: stale.callRevisions, cached: stale.cached, stat: stale.stat, iframes: stale.iframes };
    // RED on 85a72f2b: the old controller published cached blob:B into the iframe (src old B, showsB), no error/retry.
    assert.ok(
      stale.maxInFlight === 1
      && stale.inFlight === 0
      && stale.urlCalls === 2
      && JSON.stringify(stale.callRevisions) === JSON.stringify([0, 1])
      && JSON.stringify(stale.cached) === JSON.stringify([false, false])
      && stale.readBytesCalls === 0
      && stale.bytesTransferred === 0
      && stale.stat.size === 2048 && stale.stat.revision === 1
      && stale.latest.size === 3072 && stale.latest.revision === 2
      && stale.iframes === 0 && stale.src === null
      && stale.oldBUrl !== null && stale.oldBUrl !== initialSrc
      && stale.text.includes('文件已更新') && stale.text.includes('重试')
      && stale.text.includes('3.0 KB') && !stale.text.includes('2.0 KB')
      && stale.alertRect && stale.alertRect.width > 0 && stale.alertRect.height > 0
      && stale.retryRect && stale.retryRect.width > 0 && stale.retryRect.height >= 52,
      `T1 must fail closed instead of showing rolled-back B, with the observed 3.0 KB gate/size text and a visible retry button: ${JSON.stringify(staleSummary)}`,
    );
    // One real trusted click on 「重试」: ONE public host readBytes() re-adopts the newest C
    // snapshot and those bytes are served directly as a plugin-owned local Blob URL. Host
    // url() is never called a second time (R135-REV-01).
    await pressButton('重试');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForFunction(() => !(document.getElementById('root').textContent ?? '').includes('文件已更新'));
    await page.waitForTimeout(180);
    const final = await page.evaluate(async (path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe?.getBoundingClientRect();
      let blobReadable = false;
      let text = '';
      try {
        const response = await fetch(src);
        text = await response.text();
        blobReadable = response.ok;
      } catch {
        blobReadable = false;
      }
      return {
        src,
        iframeRect: rect ? { width: rect.width, height: rect.height } : null,
        blobReadable,
        text,
        urls: [...record.releasedUrls],
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        stat: { size: record.size, revision: record.revision },
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        callRevisions: record.urlCallLog.map((call) => call.revision),
        cached: record.urlCallLog.map((call) => call.cached),
        readBytesCalls: record.readBytesCalls,
        rootText: document.getElementById('root').textContent ?? '',
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
      };
    }, path);
    const summary = { maxInFlight: final.maxInFlight, urlCalls: final.urlCalls, callRevisions: final.callRevisions, cached: final.cached, displayedUrlReleased: final.urls.includes(final.src), blobReadable: final.blobReadable, currentMatchesDisplayed: final.currentUrl === final.src, showsC: final.text.includes(C_MARKER), showsB: final.text.includes(B_MARKER) };
    assert.ok(
      final.maxInFlight === 1
      && final.inFlight === 0
      && final.urlCalls === 2
      && JSON.stringify(final.callRevisions) === JSON.stringify([0, 1])
      && JSON.stringify(final.cached) === JSON.stringify([false, false])
      && final.readBytesCalls === 1
      && final.stat.size === 3072 && final.stat.revision === 2
      && final.src && final.src.startsWith('blob:')
      && final.src !== stale.oldBUrl
      && final.currentUrl === stale.oldBUrl
      && final.currentUrlLive === true
      && !final.urls.includes(final.src)
      && !final.urls.includes(stale.oldBUrl)
      && final.blobReadable
      && final.text.includes(C_MARKER) && !final.text.includes(B_MARKER)
      && final.iframeRect && final.iframeRect.height >= 220 && final.iframeRect.width > 0
      && !final.rootText.includes('文件已更新') && final.retryButtons === 0
      && final.rootText.includes('3.0 KB'),
      `T1 retry must use ONE readBytes as a local Blob URL showing readable C and never display the discarded host B URL: ${JSON.stringify({ ...summary, readBytesCalls: final.readBytesCalls, released: final.urls, currentUrl: final.currentUrl, oldBUrl: stale.oldBUrl })}`,
    );
  });

  await test('R108 R2 T2 真实浏览器：大 PDF 手动加载在途关闭再立即重开严格单飞，最终 Blob URL 未被撤销且无需第二次读取', async () => {
    const path = '/w/t2-manual.pdf';
    await page.evaluate((path) => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get(path);
      record.deleted = false;
      record.size = 20 * 1024 * 1024 + 1;
      record.latest = { size: 20 * 1024 * 1024 + 1, modifiedAt: record.modifiedAt, revision: record.revision };
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.releaseHeldUrl(path);
      window.fixture.resetUrlCalls();
      window.fixture.switchFile(path);
    }, path);
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.evaluate((path) => window.fixture.holdNextUrl(path), path);
    await pressButton('加载 PDF 预览');
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlCalls === 1 && record.urlInFlight === 1;
    }, path);
    await pressButton('关闭预览');
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    // Immediately re-approve while the first host URL call is still in flight.
    await pressButton('加载 PDF 预览');
    await page.waitForTimeout(220);
    const during = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return { urlCalls: record.urlCalls, maxInFlight: record.maxUrlInFlight, inFlight: record.urlInFlight };
    }, path);
    // Release the single original call. The file did not change and approval is active again,
    // so the serial controller can reuse that result without ever overlapping a second call.
    await page.evaluate((path) => window.fixture.releaseHeldUrl(path), path);
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForTimeout(260);
    const final = await page.evaluate(async (path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      let blobReadable = false;
      try {
        const response = await fetch(src);
        await response.text();
        blobReadable = response.ok;
      } catch {
        blobReadable = false;
      }
      return {
        src,
        blobReadable,
        urls: [...record.releasedUrls],
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
      };
    }, path);
    const summary = { during, maxInFlight: final.maxInFlight, urlCalls: final.urlCalls, displayedUrlReleased: final.urls.includes(final.src), blobReadable: final.blobReadable, currentMatchesDisplayed: final.currentUrl === final.src };
    assert.ok(
      final.maxInFlight === 1
      && final.inFlight === 0
      && final.urlCalls === 1
      && final.currentUrl === final.src
      && final.currentUrlLive === true
      && !final.urls.includes(final.src)
      && final.blobReadable
      && final.closeButtons === 1,
      `T2 real-browser single-flight failed (close + immediate re-approve must not overlap a second file.url or revoke the final Blob URL): ${JSON.stringify({ ...summary, released: final.urls, currentUrl: final.currentUrl })}`,
    );
    assert.ok(during.urlCalls === 1 && during.maxInFlight === 1 && during.inFlight === 1, `during the pending re-approval only the original call may exist: ${JSON.stringify(during)}`);
    await pressButton('关闭预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]', { state: 'detached' });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
  });

  await test('R135 MFO-1 T3 真实浏览器：在途读跨门限又变小时回滚缓存旧 URL 被拒，不显示旧帧，一键重试显示最新小修订', async () => {
    const path = '/w/t3-inflight.pdf';
    const C_MARKER = 'R135 MFO-1 T3 latest small revision C';
    await page.evaluate((path) => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, 1024);
      record.bytes = new TextEncoder().encode('%PDF-1.4\n% R135 MFO-1 T3 initial revision A\n%%EOF');
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.releaseHeldUrl(path);
      window.fixture.resetUrlCalls();
      window.fixture.holdNextUrl(path);
      window.fixture.switchFile(path);
    }, path);
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlCalls === 1 && record.urlInFlight === 1;
    }, path);
    assert.ok(await page.locator('[data-loading]').count() >= 1, 'the initial under-limit read is visibly in flight');
    // Grow past the gate while the initial read is still pending: zero new reads.
    await page.evaluate((path) => window.fixture.emitChanged(path, 20 * 1024 * 1024 + 1), path);
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    const over = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return { urlCalls: record.urlCalls, maxInFlight: record.maxUrlInFlight, inFlight: record.urlInFlight };
    }, path);
    assert.equal(over.urlCalls, 1, `the over-limit revision triggers ZERO reads: ${JSON.stringify(over)}`);
    // Shrink back under the limit with new C bytes while the original call is STILL pending.
    await page.evaluate(({ path, marker }) => {
      const bytesC = new TextEncoder().encode(`%PDF-1.4\n% ${marker}\n%%EOF`);
      window.fixture.changeFile(path, bytesC, 2048);
    }, { path, marker: C_MARKER });
    await page.waitForTimeout(220);
    const during = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return { urlCalls: record.urlCalls, maxInFlight: record.maxUrlInFlight, inFlight: record.urlInFlight, iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length };
    }, path);
    assert.ok(during.urlCalls === 1 && during.maxInFlight === 1 && during.inFlight === 1 && during.iframes === 0, `while the old call is still pending the shrunk revision waits without overlapping or showing a stale frame: ${JSON.stringify(during)}`);
    // Release the original call. The faithful host adopts its old revision-0 snapshot,
    // rolling the public stat back to (1024, revision 0) and installing cached blob:A.
    // R135 r3: that abandoned settlement poisons the shared host cache, so the automatic path
    // performs ZERO trailing I/O (no cached url(), no readBytes) and fails closed directly.
    await page.evaluate((path) => window.fixture.releaseHeldUrl(path), path);
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      const text = document.getElementById('root').textContent ?? '';
      return record.urlCalls === 1 && record.urlInFlight === 0 && record.readBytesCalls === 0 && text.includes('文件已更新') && text.includes('重试');
    }, path);
    await page.waitForTimeout(250);
    const stale = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const retryEl = document.querySelector('[role="button"][aria-label="重试"]');
      const retryRect = retryEl?.getBoundingClientRect();
      return {
        src: iframe?.getAttribute('src') ?? null,
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        text: document.getElementById('root').textContent ?? '',
        retryRect: retryRect ? { width: retryRect.width, height: retryRect.height } : null,
        oldAUrl: record.currentUrl?.url ?? null,
        stat: { size: record.size, revision: record.revision },
        latest: { ...record.latest },
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        callRevisions: record.urlCallLog.map((call) => call.revision),
        callSizes: record.urlCallLog.map((call) => call.size),
        cached: record.urlCallLog.map((call) => call.cached),
        readBytesCalls: record.readBytesCalls,
      };
    }, path);
    const staleSummary = { maxInFlight: stale.maxInFlight, urlCalls: stale.urlCalls, callRevisions: stale.callRevisions, cached: stale.cached, stat: stale.stat, iframes: stale.iframes };
    // RED on 85a72f2b: the old controller published cached blob:A (revision 0) into the iframe.
    assert.ok(
      stale.maxInFlight === 1 && stale.inFlight === 0 && stale.urlCalls === 1
      && JSON.stringify(stale.callRevisions) === JSON.stringify([0])
      && JSON.stringify(stale.cached) === JSON.stringify([false])
      && stale.readBytesCalls === 0
      && !stale.callRevisions.includes(1)
      && !stale.callSizes.includes(20 * 1024 * 1024 + 1)
      && stale.stat.size === 1024 && stale.stat.revision === 0
      && stale.latest.size === 2048 && stale.latest.revision === 2
      && stale.iframes === 0 && stale.src === null
      && stale.oldAUrl !== null
      && stale.text.includes('文件已更新') && stale.text.includes('重试')
      && stale.text.includes('2.0 KB') && !stale.text.includes('1.0 KB')
      && stale.retryRect && stale.retryRect.width > 0 && stale.retryRect.height >= 52,
      `T3 must refuse the rolled-back cached old URL and keep showing the newest observed size 2.0 KB with a retry action: ${JSON.stringify(staleSummary)}`,
    );
    await pressButton('重试');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForFunction(() => !(document.getElementById('root').textContent ?? '').includes('文件已更新'));
    await page.waitForTimeout(180);
    const final = await page.evaluate(async (path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe?.getBoundingClientRect();
      let blobReadable = false;
      let text = '';
      try {
        const response = await fetch(src);
        text = await response.text();
        blobReadable = response.ok;
      } catch {
        blobReadable = false;
      }
      return {
        src,
        iframeRect: rect ? { width: rect.width, height: rect.height } : null,
        blobReadable,
        blobText: text,
        urls: [...record.releasedUrls],
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        stat: { size: record.size, revision: record.revision },
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        callRevisions: record.urlCallLog.map((call) => call.revision),
        callSizes: record.urlCallLog.map((call) => call.size),
        cached: record.urlCallLog.map((call) => call.cached),
        readBytesCalls: record.readBytesCalls,
        rootText: document.getElementById('root').textContent ?? '',
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
      };
    }, path);
    const summary = { maxInFlight: final.maxInFlight, urlCalls: final.urlCalls, callRevisions: final.callRevisions, callSizes: final.callSizes, cached: final.cached, displayedUrlReleased: final.urls.includes(final.src), blobReadable: final.blobReadable, currentMatchesDisplayed: final.currentUrl === final.src, showsC: final.blobText.includes(C_MARKER) };
    assert.ok(
      final.maxInFlight === 1
      && final.inFlight === 0
      && final.urlCalls === 1
      && JSON.stringify(final.callRevisions) === JSON.stringify([0])
      && JSON.stringify(final.cached) === JSON.stringify([false])
      && final.readBytesCalls === 1
      && !final.callRevisions.includes(1)
      && !final.callSizes.includes(20 * 1024 * 1024 + 1)
      && final.stat.size === 2048 && final.stat.revision === 2
      && final.src && final.src.startsWith('blob:')
      && final.src !== stale.oldAUrl
      && final.currentUrl === stale.oldAUrl
      && final.currentUrlLive === true
      && !final.urls.includes(final.src)
      && !final.urls.includes(stale.oldAUrl)
      && final.blobReadable
      && final.blobText.includes(C_MARKER)
      && final.iframeRect && final.iframeRect.height >= 220 && final.iframeRect.width > 0
      && final.rootText.includes('t3-inflight.pdf') && final.rootText.includes('2.0 KB')
      && !final.rootText.includes('文件已更新') && final.retryButtons === 0,
      `T3 retry must use ONE readBytes as a readable local latest-small-C Blob URL with no host url() or over-limit read: ${JSON.stringify({ ...summary, readBytesCalls: final.readBytesCalls, released: final.urls, currentUrl: final.currentUrl })}`,
    );
  });

  await test('R135 MFO-1 门限保真：慢 B 回滚后门限仍显示已观测最新超限大小，显式批准经公开重读取得最新 C', async () => {
    const path = '/w/stale-gate.pdf';
    const OVER = 20 * 1024 * 1024 + 1;
    const B_MARKER = 'R135 MFO-1 gate slow B revision';
    const C_MARKER = 'R135 MFO-1 gate over-limit C revision';
    await page.evaluate((path) => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, 1024);
      record.bytes = new TextEncoder().encode('%PDF-1.4\n% R135 MFO-1 gate initial A\n%%EOF');
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.releaseHeldUrl(path);
      window.fixture.resetUrlCalls();
      window.fixture.switchFile(path);
    }, path);
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const initialSrc = await page.getAttribute('iframe[data-testid="file-open-preview"]', 'src');
    await page.evaluate(({ path, marker }) => {
      window.fixture.holdNextUrl(path);
      window.fixture.changeFile(path, new TextEncoder().encode(`%PDF-1.4\n% ${marker}\n%%EOF`), 2048);
    }, { path, marker: B_MARKER });
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlCalls === 2 && record.urlInFlight === 1;
    }, path);
    // C grows over the auto-preview limit while slow B is still in flight: zero new reads, gate now.
    await page.evaluate(({ path, marker, OVER }) => {
      window.fixture.changeFile(path, new TextEncoder().encode(`%PDF-1.4\n% ${marker}\n%%EOF`), OVER);
    }, { path, marker: C_MARKER, OVER });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    const beforeRelease = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return { urlCalls: record.urlCalls, maxInFlight: record.maxUrlInFlight, inFlight: record.urlInFlight, iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length };
    }, path);
    assert.equal(beforeRelease.urlCalls, 2, 'crossing the gate adds zero reads while B is pending');
    assert.equal(beforeRelease.inFlight, 1);
    assert.equal(beforeRelease.iframes, 0, 'the old A frame is retired immediately at the gate');
    // Releasing B makes the real host adopt the older B snapshot: public stat rolls back to 2048,
    // while the newest observed snapshot C is 20 MB + 1 B (over-limit gate).
    await page.evaluate((path) => window.fixture.releaseHeldUrl(path), path);
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlInFlight === 0 && record.revision === 1 && record.size === 2048;
    }, path);
    await page.waitForTimeout(220);
    const stale = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      const gate = document.querySelector('[role="button"][aria-label="加载 PDF 预览"]');
      const gateRect = gate?.getBoundingClientRect();
      return {
        text: document.getElementById('root').textContent ?? '',
        gateRect: gateRect ? { width: gateRect.width, height: gateRect.height } : null,
        gateButtons: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        stat: { size: record.size, revision: record.revision },
        latest: { ...record.latest },
        oldBUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        callRevisions: record.urlCallLog.map((call) => call.revision),
        cached: record.urlCallLog.map((call) => call.cached),
      };
    }, path);
    const staleSummary = { stat: stale.stat, latest: stale.latest, urlCalls: stale.urlCalls, callRevisions: stale.callRevisions, cached: stale.cached, iframes: stale.iframes };
    // RED on 85a72f2b: no rollback guard/getKnownSize => label and gate are sized by rolled-back 2.0 KB B.
    assert.ok(
      stale.urlCalls === 2 && JSON.stringify(stale.callRevisions) === JSON.stringify([0, 1])
      && JSON.stringify(stale.cached) === JSON.stringify([false, false])
      && stale.stat.size === 2048 && stale.stat.revision === 1
      && stale.latest.size === OVER && stale.latest.revision === 2
      && stale.iframes === 0 && stale.gateButtons === 1
      && stale.gateRect && stale.gateRect.width > 0 && stale.gateRect.height >= 52
      && stale.oldBUrl !== null && stale.oldBUrl !== initialSrc
      && stale.text.includes('stale-gate.pdf')
      && stale.text.includes('20.00 MB') && !stale.text.includes('2.0 KB')
      && stale.text.includes('自动预览上限'),
      `the gate must show the newest observed over-limit size 20.00 MB, never the rolled-back 2.0 KB B: ${JSON.stringify(staleSummary)}`,
    );
    // Explicit approval on the stale-cache gate: ONE public readBytes() advances the host to C
    // and those bytes are displayed directly as a plugin-owned local Blob URL (no second url()).
    await pressButton('加载 PDF 预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlInFlight === 0 && record.revision === 2 && record.urlCalls === 2 && record.readBytesCalls === 1;
    }, path);
    await page.waitForTimeout(180);
    const final = await page.evaluate(async (path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe?.getBoundingClientRect();
      let blobReadable = false;
      let blobText = '';
      try {
        const response = await fetch(src);
        blobText = await response.text();
        blobReadable = response.ok;
      } catch {
        blobReadable = false;
      }
      return {
        src,
        iframeRect: rect ? { width: rect.width, height: rect.height } : null,
        blobReadable,
        blobText,
        urls: [...record.releasedUrls],
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        stat: { size: record.size, revision: record.revision },
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        callRevisions: record.urlCallLog.map((call) => call.revision),
        cached: record.urlCallLog.map((call) => call.cached),
        readBytesCalls: record.readBytesCalls,
        rootText: document.getElementById('root').textContent ?? '',
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
        gateButtons: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
      };
    }, path);
    const summary = { maxInFlight: final.maxInFlight, urlCalls: final.urlCalls, callRevisions: final.callRevisions, cached: final.cached, displayedUrlReleased: final.urls.includes(final.src), blobReadable: final.blobReadable, currentMatchesDisplayed: final.currentUrl === final.src, showsC: final.blobText.includes(C_MARKER), showsB: final.blobText.includes(B_MARKER) };
    assert.ok(
      final.maxInFlight === 1 && final.inFlight === 0 && final.urlCalls === 2
      && JSON.stringify(final.callRevisions) === JSON.stringify([0, 1])
      && JSON.stringify(final.cached) === JSON.stringify([false, false])
      && final.readBytesCalls === 1
      && final.stat.size === OVER && final.stat.revision === 2
      && final.src && final.src.startsWith('blob:')
      && final.src !== stale.oldBUrl
      && final.currentUrl === stale.oldBUrl && final.currentUrlLive === true
      && !final.urls.includes(final.src) && !final.urls.includes(stale.oldBUrl)
      && final.blobReadable && final.blobText.includes(C_MARKER) && !final.blobText.includes(B_MARKER)
      && final.iframeRect && final.iframeRect.height >= 220 && final.iframeRect.width > 0
      && final.rootText.includes('stale-gate.pdf') && final.rootText.includes('20.00 MB')
      && final.closeButtons === 1 && final.gateButtons === 0 && final.retryButtons === 0,
      `explicit approval must use ONE readBytes as a fresh readable local C Blob URL (never cached B, no second url): ${JSON.stringify({ ...summary, readBytesCalls: final.readBytesCalls, released: final.urls, currentUrl: final.currentUrl, oldBUrl: stale.oldBUrl })}`,
    );
  });

  await test('R135 MFO-2 桌面宽屏：自动小 PDF 读取失败显示中文错误与「重试」，一键重试恢复预览', async () => {
    const path = '/w/retry-auto.pdf';
    await page.evaluate((path) => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, 1024);
      record.bytes = new TextEncoder().encode('%PDF-1.4\n% R135 MFO-2 retry-auto recovered\n%%EOF');
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.resetUrlCalls();
      window.fixture.failNextRead(path, 'File unavailable.');
      window.fixture.switchFile(path);
    }, path);
    await page.waitForFunction(() => {
      const text = document.getElementById('root').textContent ?? '';
      return text.includes('暂时无法读取此文件') && text.includes('重试');
    });
    await page.waitForSelector('[role="button"][aria-label="重试"]');
    const failed = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      const retryEl = document.querySelector('[role="button"][aria-label="重试"]');
      const alertEl = [...document.querySelectorAll('[role="alert"]')].find((n) => n.textContent.includes('暂时无法读取此文件'));
      const retryRect = retryEl?.getBoundingClientRect();
      const alertRect = alertEl?.getBoundingClientRect();
      return {
        text: document.getElementById('root').textContent ?? '',
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        retryRect: retryRect ? { width: retryRect.width, height: retryRect.height } : null,
        alertRect: alertRect ? { width: alertRect.width, height: alertRect.height } : null,
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
      };
    }, path);
    assert.ok(
      failed.iframes === 0 && failed.retryButtons === 1 && failed.closeButtons === 0
      && failed.urlCalls === 1 && failed.maxInFlight <= 1
      && failed.retryRect && failed.retryRect.width > 0 && failed.retryRect.height >= 52
      && failed.alertRect && failed.alertRect.width > 0 && failed.alertRect.height > 0
      && failed.text.includes('retry-auto.pdf')
      && !failed.text.includes('File unavailable'),
      `automatic error state must show the Chinese message and a real retry button: ${JSON.stringify(failed)}`,
    );
    await pressButton('重试');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForFunction(() => !(document.getElementById('root').textContent ?? '').includes('暂时无法读取此文件'));
    await page.waitForTimeout(160);
    const ready = await page.evaluate(async (path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe?.getBoundingClientRect();
      let blobReadable = false;
      let blobText = '';
      try {
        const response = await fetch(src);
        blobText = await response.text();
        blobReadable = response.ok;
      } catch {
        blobReadable = false;
      }
      return {
        src,
        blobReadable,
        blobText,
        iframeRect: rect ? { width: rect.width, height: rect.height } : null,
        rootText: document.getElementById('root').textContent ?? '',
        alertCount: document.querySelectorAll('[role="alert"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        callRevisions: record.urlCallLog.map((call) => call.revision),
        cached: record.urlCallLog.map((call) => call.cached),
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        urls: [...record.releasedUrls],
      };
    }, path);
    assert.ok(
      ready.urlCalls === 2 && ready.inFlight === 0 && ready.maxInFlight === 1
      && JSON.stringify(ready.callRevisions) === JSON.stringify([0, 0])
      && JSON.stringify(ready.cached) === JSON.stringify([false, false])
      && ready.src && ready.src.startsWith('blob:')
      && ready.currentUrl === ready.src && ready.currentUrlLive === true && !ready.urls.includes(ready.src)
      && ready.blobReadable && ready.blobText.includes('R135 MFO-2 retry-auto recovered')
      && ready.iframeRect && ready.iframeRect.height >= 220 && ready.iframeRect.width > 0
      && ready.rootText.includes('retry-auto.pdf') && !ready.rootText.includes('暂时无法读取此文件')
      && ready.alertCount === 0 && ready.retryButtons === 0,
      `one retry click must re-read the automatic small PDF and recover the live frame: ${JSON.stringify(ready)}`,
    );
  });

  await test('R135 MFO-2 桌面宽屏：手动大 PDF 加载失败后一键「重试」直接恢复，无需先关闭再加载', async () => {
    const path = '/w/retry-manual.pdf';
    const OVER = 20 * 1024 * 1024 + 1;
    await page.evaluate(({ path, OVER }) => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, OVER);
      record.bytes = new TextEncoder().encode('%PDF-1.4\n% R135 MFO-2 retry-manual recovered\n%%EOF');
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile(path);
    }, { path, OVER });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    const gated = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return { urlCalls: record.urlCalls, iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length, retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length };
    }, path);
    assert.deepEqual(gated, { urlCalls: 0, iframes: 0, retryButtons: 0 }, 'a gated large PDF has no retry button and no reads before approval');
    await page.evaluate((path) => window.fixture.failNextRead(path, 'Transport not connected'), path);
    await pressButton('加载 PDF 预览');
    await page.waitForFunction(() => {
      const text = document.getElementById('root').textContent ?? '';
      return text.includes('与主机的连接已断开') && text.includes('重试');
    });
    const failed = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      const retryEl = document.querySelector('[role="button"][aria-label="重试"]');
      const alertEl = [...document.querySelectorAll('[role="alert"]')].find((n) => n.textContent.includes('与主机的连接已断开'));
      const retryRect = retryEl?.getBoundingClientRect();
      const alertRect = alertEl?.getBoundingClientRect();
      return {
        text: document.getElementById('root').textContent ?? '',
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
        gateButtons: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
        retryRect: retryRect ? { width: retryRect.width, height: retryRect.height } : null,
        alertRect: alertRect ? { width: alertRect.width, height: alertRect.height } : null,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
      };
    }, path);
    assert.ok(
      failed.iframes === 0 && failed.retryButtons === 1 && failed.closeButtons === 1 && failed.gateButtons === 0
      && failed.urlCalls === 1 && failed.maxInFlight <= 1
      && failed.retryRect && failed.retryRect.width > 0 && failed.retryRect.height >= 52
      && failed.alertRect && failed.alertRect.width > 0 && failed.alertRect.height > 0
      && failed.text.includes('retry-manual.pdf')
      && !failed.text.includes('Transport not connected'),
      `manual error state must keep the manual approval and offer direct retry: ${JSON.stringify(failed)}`,
    );
    // One click on retry directly re-reads as a manual load: no close()/gate/approve() two-step.
    await pressButton('重试');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForFunction(() => !(document.getElementById('root').textContent ?? '').includes('与主机的连接已断开'));
    await page.waitForTimeout(160);
    const ready = await page.evaluate(async (path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe?.getBoundingClientRect();
      let blobReadable = false;
      let blobText = '';
      try {
        const response = await fetch(src);
        blobText = await response.text();
        blobReadable = response.ok;
      } catch {
        blobReadable = false;
      }
      return {
        src,
        blobReadable,
        blobText,
        iframeRect: rect ? { width: rect.width, height: rect.height } : null,
        rootText: document.getElementById('root').textContent ?? '',
        alertCount: document.querySelectorAll('[role="alert"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        callRevisions: record.urlCallLog.map((call) => call.revision),
        cached: record.urlCallLog.map((call) => call.cached),
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        urls: [...record.releasedUrls],
      };
    }, path);
    assert.ok(
      ready.urlCalls === 2 && ready.inFlight === 0 && ready.maxInFlight === 1
      && JSON.stringify(ready.callRevisions) === JSON.stringify([0, 0])
      && JSON.stringify(ready.cached) === JSON.stringify([false, false])
      && ready.src && ready.src.startsWith('blob:')
      && ready.currentUrl === ready.src && ready.currentUrlLive === true && !ready.urls.includes(ready.src)
      && ready.blobReadable && ready.blobText.includes('R135 MFO-2 retry-manual recovered')
      && ready.iframeRect && ready.iframeRect.height >= 220 && ready.iframeRect.width > 0
      && ready.rootText.includes('retry-manual.pdf') && ready.rootText.includes('20.00 MB')
      && !ready.rootText.includes('与主机的连接已断开')
      && ready.alertCount === 0 && ready.retryButtons === 0 && ready.closeButtons === 1,
      `manual retry must recover directly into the approved live preview with close still available: ${JSON.stringify(ready)}`,
    );
  });

  await test('R135 MFO-2 390 宽移动端：自动小 PDF 错误与「重试」按钮在面板边界内像素可见，真实点击恢复 iframe', async () => {
    const path = '/w/retry-mobile.pdf';
    await page.evaluate((path) => {
      window.fixture.setPlatform('web');
      window.fixture.setPaneWidth(390);
      window.fixture.setCompact(true);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, 2048);
      record.bytes = new TextEncoder().encode('%PDF-1.4\n% R135 MFO-2 retry-mobile recovered\n%%EOF');
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.resetUrlCalls();
      window.fixture.failNextRead(path, 'Timeout waiting for message (60000ms)');
      window.fixture.switchFile(path);
    }, path);
    await page.waitForFunction(() => {
      const text = document.getElementById('root').textContent ?? '';
      return text.includes('读取超时') && text.includes('重试');
    });
    const failed = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      const bounds = document.querySelector('[data-pane-bounds]').getBoundingClientRect();
      const retryEl = document.querySelector('[role="button"][aria-label="重试"]');
      const alertEl = [...document.querySelectorAll('[role="alert"]')].find((n) => n.textContent.includes('读取超时'));
      const retry = retryEl.getBoundingClientRect();
      const alert = alertEl.getBoundingClientRect();
      return {
        bounds: { left: bounds.left, right: bounds.right, width: bounds.width },
        retry: { left: retry.left, right: retry.right, width: retry.width, height: retry.height },
        alert: { left: alert.left, right: alert.right, width: alert.width, height: alert.height },
        text: document.getElementById('root').textContent ?? '',
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
      };
    }, path);
    assert.ok(
      failed.bounds.width === 390 && failed.iframes === 0 && failed.retryButtons === 1
      && failed.urlCalls === 1 && failed.maxInFlight <= 1
      && failed.retry.width > 0 && failed.retry.height >= 52
      && failed.retry.left >= failed.bounds.left && failed.retry.right <= failed.bounds.right + 1
      && failed.alert.width > 0 && failed.alert.height > 0
      && failed.alert.left >= failed.bounds.left && failed.alert.right <= failed.bounds.right + 1
      && failed.text.includes('retry-mobile.pdf') && !failed.text.includes('Timeout waiting for message'),
      `390px automatic error layout must keep the Chinese message and retry button visible inside the panel: ${JSON.stringify(failed)}`,
    );
    await pressButton('重试');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForFunction(() => !(document.getElementById('root').textContent ?? '').includes('读取超时'));
    await page.waitForTimeout(160);
    const ready = await page.evaluate(async (path) => {
      const record = window.fixture.files.get(path);
      const bounds = document.querySelector('[data-pane-bounds]').getBoundingClientRect();
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe.getBoundingClientRect();
      let blobReadable = false;
      try {
        const response = await fetch(src);
        await response.text();
        blobReadable = response.ok;
      } catch {
        blobReadable = false;
      }
      return {
        blobReadable,
        iframe: { left: rect.left, right: rect.right, width: rect.width, height: rect.height },
        bounds: { left: bounds.left, right: bounds.right, width: bounds.width },
        rootText: document.getElementById('root').textContent ?? '',
        alertCount: document.querySelectorAll('[role="alert"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        cached: record.urlCallLog.map((call) => call.cached),
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
      };
    }, path);
    assert.ok(
      ready.urlCalls === 2 && ready.inFlight === 0 && ready.maxInFlight === 1
      && JSON.stringify(ready.cached) === JSON.stringify([false, false])
      && ready.blobReadable && ready.currentUrlLive === true
      && ready.bounds.width === 390
      && ready.iframe.left >= ready.bounds.left && ready.iframe.right <= ready.bounds.right + 1
      && ready.iframe.width > 0 && ready.iframe.height >= 220
      && ready.rootText.includes('retry-mobile.pdf') && ready.rootText.includes('2.0 KB')
      && !ready.rootText.includes('读取超时') && ready.alertCount === 0 && ready.retryButtons === 0,
      `390px retry click must recover a bounded, readable iframe with no error left: ${JSON.stringify(ready)}`,
    );
    await page.evaluate(() => { window.fixture.setPaneWidth(null); window.fixture.setCompact(false); });
  });

  await test('R135 MFO-2 390 宽移动端：手动大 PDF 加载失败也可直接点「重试」恢复，按钮与 iframe 不溢出', async () => {
    const path = '/w/retry-manual.pdf';
    const OVER = 20 * 1024 * 1024 + 1;
    await page.evaluate(({ path, OVER }) => {
      window.fixture.setPlatform('web');
      window.fixture.setPaneWidth(390);
      window.fixture.setCompact(true);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, OVER);
      record.bytes = new TextEncoder().encode('%PDF-1.4\n% R135 MFO-2 retry-manual mobile recovered\n%%EOF');
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile(path);
    }, { path, OVER });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    await page.evaluate((path) => window.fixture.failNextRead(path, 'File unavailable.'), path);
    await pressButton('加载 PDF 预览');
    await page.waitForFunction(() => {
      const text = document.getElementById('root').textContent ?? '';
      return text.includes('暂时无法读取此文件') && text.includes('重试');
    });
    const failed = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      const bounds = document.querySelector('[data-pane-bounds]').getBoundingClientRect();
      const retryEl = document.querySelector('[role="button"][aria-label="重试"]');
      const retry = retryEl.getBoundingClientRect();
      const alertEl = [...document.querySelectorAll('[role="alert"]')].find((n) => n.textContent.includes('暂时无法读取此文件'));
      const alert = alertEl.getBoundingClientRect();
      return {
        bounds: { left: bounds.left, right: bounds.right, width: bounds.width },
        retry: { left: retry.left, right: retry.right, width: retry.width, height: retry.height },
        alert: { left: alert.left, right: alert.right, width: alert.width, height: alert.height },
        text: document.getElementById('root').textContent ?? '',
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
      };
    }, path);
    assert.ok(
      failed.bounds.width === 390 && failed.iframes === 0 && failed.retryButtons === 1 && failed.closeButtons === 1
      && failed.urlCalls === 1 && failed.maxInFlight <= 1
      && failed.retry.width > 0 && failed.retry.height >= 52
      && failed.retry.left >= failed.bounds.left && failed.retry.right <= failed.bounds.right + 1
      && failed.alert.width > 0 && failed.alert.height > 0
      && failed.alert.left >= failed.bounds.left && failed.alert.right <= failed.bounds.right + 1
      && failed.text.includes('retry-manual.pdf') && !failed.text.includes('File unavailable'),
      `390px manual error layout must keep close, Chinese message and retry inside the panel: ${JSON.stringify(failed)}`,
    );
    await pressButton('重试');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForFunction(() => !(document.getElementById('root').textContent ?? '').includes('暂时无法读取此文件'));
    await page.waitForTimeout(160);
    const ready = await page.evaluate(async (path) => {
      const record = window.fixture.files.get(path);
      const bounds = document.querySelector('[data-pane-bounds]').getBoundingClientRect();
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe.getBoundingClientRect();
      let blobReadable = false;
      let blobText = '';
      try {
        const response = await fetch(src);
        blobText = await response.text();
        blobReadable = response.ok;
      } catch {
        blobReadable = false;
      }
      return {
        blobReadable,
        blobText,
        iframe: { left: rect.left, right: rect.right, width: rect.width, height: rect.height },
        bounds: { left: bounds.left, right: bounds.right, width: bounds.width },
        rootText: document.getElementById('root').textContent ?? '',
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
      };
    }, path);
    assert.ok(
      ready.urlCalls === 2 && ready.inFlight === 0 && ready.maxInFlight === 1
      && ready.blobReadable && ready.blobText.includes('R135 MFO-2 retry-manual mobile recovered')
      && ready.currentUrlLive === true && ready.bounds.width === 390
      && ready.iframe.left >= ready.bounds.left && ready.iframe.right <= ready.bounds.right + 1
      && ready.iframe.width > 0 && ready.iframe.height >= 220
      && ready.rootText.includes('retry-manual.pdf') && ready.rootText.includes('20.00 MB')
      && !ready.rootText.includes('暂时无法读取此文件')
      && ready.retryButtons === 0 && ready.closeButtons === 1,
      `390px manual retry must recover to a bounded approved preview: ${JSON.stringify(ready)}`,
    );
    await page.evaluate(() => { window.fixture.setPaneWidth(null); window.fixture.setCompact(false); });
  });

  await test('R135 MFO-3 真实浏览器：切到新音频文件时旧 playAudio 仍未结束——可见「音频播放中」、禁用叠播，settle 后自动恢复', async () => {
    await page.evaluate(() => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      window.fixture.playbackDelayMs = 300;
      window.fixture.resetPlayCalls();
      window.fixture.releaseHeldPlayback();
      window.fixture.holdNextPlayback();
      window.fixture.switchFile('/w/song.mp3');
    });
    await page.waitForSelector('[role="button"][aria-label="在 Paseo 内试听"]');
    await page.waitForFunction(() => {
      const btn = document.querySelector('[role="button"][aria-label="在 Paseo 内试听"]');
      return !!btn && btn.getAttribute('aria-disabled') !== 'true';
    });
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => window.fixture.playCalls.length === 1);
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('音频播放中'));
    const playing = await page.evaluate(() => {
      const noticeEl = [...document.querySelectorAll('span')].find((n) => n.textContent.includes('音频播放中'));
      const noticeRect = noticeEl?.getBoundingClientRect();
      const btn = document.querySelector('[role="button"][aria-label="正在读取或播放…"]');
      return {
        text: document.getElementById('root').textContent ?? '',
        noticeRect: noticeRect ? { width: noticeRect.width, height: noticeRect.height } : null,
        busyButtonDisabled: btn?.getAttribute('aria-disabled') ?? null,
        playCalls: window.fixture.playCalls.length,
      };
    });
    // RED on 85a72f2b: no ownership notice exists at all.
    assert.ok(
      playing.playCalls === 1 && playing.busyButtonDisabled === 'true'
      && playing.noticeRect && playing.noticeRect.width > 0 && playing.noticeRect.height > 0
      && playing.text.includes('音频播放中') && playing.text.includes('song.mp3'),
      `the current panel must visibly show audio playing while playAudio is pending: ${JSON.stringify(playing)}`,
    );
    // Retarget the panel to a brand-new audio file while the old host playAudio is still pending.
    await page.evaluate(() => window.fixture.switchFile('/w/song-b.mp3'));
    await page.waitForFunction(() => {
      const text = document.getElementById('root').textContent ?? '';
      return text.includes('song-b.mp3') && text.includes('音频播放中');
    });
    await page.waitForTimeout(150);
    const switched = await page.evaluate(() => {
      const noticeEl = [...document.querySelectorAll('span')].find((n) => n.textContent.includes('音频播放中'));
      const noticeRect = noticeEl?.getBoundingClientRect();
      const btn = document.querySelector('[role="button"][aria-label="在 Paseo 内试听"]');
      const btnRect = btn?.getBoundingClientRect();
      return {
        text: document.getElementById('root').textContent ?? '',
        noticeRect: noticeRect ? { width: noticeRect.width, height: noticeRect.height } : null,
        buttonExists: !!btn,
        buttonDisabled: btn?.getAttribute('aria-disabled') ?? null,
        buttonRect: btnRect ? { width: btnRect.width, height: btnRect.height } : null,
        buttonOpacity: btn ? getComputedStyle(btn).opacity : null,
        playCalls: window.fixture.playCalls.length,
      };
    });
    assert.ok(
      switched.text.includes('song-b.mp3') && switched.text.includes('音频播放中') && switched.text.includes('song.mp3')
      && switched.noticeRect && switched.noticeRect.width > 0 && switched.noticeRect.height > 0
      && switched.buttonExists && switched.buttonDisabled === 'true'
      && switched.buttonRect && switched.buttonRect.width > 0 && switched.buttonRect.height >= 52
      && switched.buttonOpacity === '0.6'
      && switched.playCalls === 1,
      `the new file panel must see the old playback owner, keep the notice visible and disable a second listen: ${JSON.stringify(switched)}`,
    );
    // A real click on the disabled control (forced past actionability) must not enqueue another playAudio.
    await page.locator('[role="button"][aria-label="在 Paseo 内试听"]').click({ force: true });
    await page.waitForTimeout(260);
    const blocked = await page.evaluate(() => ({
      playCalls: window.fixture.playCalls.length,
      text: document.getElementById('root').textContent ?? '',
      disabled: document.querySelector('[role="button"][aria-label="在 Paseo 内试听"]')?.getAttribute('aria-disabled') ?? null,
    }));
    assert.ok(blocked.playCalls === 1 && blocked.disabled === 'true' && blocked.text.includes('音频播放中'),
      `a click while the previous host playback is still pending must never stack a queued listen: ${JSON.stringify(blocked)}`);
    // Settle the original playAudio promise: ownership is released automatically even though the
    // old operation was superseded by the file switch; no stale message leaks into song-b.
    await page.evaluate(() => window.fixture.releaseHeldPlayback());
    await page.waitForFunction(() => {
      const text = document.getElementById('root').textContent ?? '';
      const btn = document.querySelector('[role="button"][aria-label="在 Paseo 内试听"]');
      return !text.includes('音频播放中') && !!btn && btn.getAttribute('aria-disabled') !== 'true';
    });
    const released = await page.evaluate(() => {
      const btn = document.querySelector('[role="button"][aria-label="在 Paseo 内试听"]');
      return {
        text: document.getElementById('root').textContent ?? '',
        buttonDisabled: btn?.getAttribute('aria-disabled') ?? null,
        buttonOpacity: btn ? getComputedStyle(btn).opacity : null,
        playCalls: window.fixture.playCalls.length,
        noticeCount: [...document.querySelectorAll('span')].filter((n) => n.textContent.includes('音频播放中')).length,
      };
    });
    assert.ok(
      !released.text.includes('音频播放中') && released.noticeCount === 0
      && released.buttonDisabled !== 'true' && released.buttonOpacity === '1'
      && released.playCalls === 1 && released.text.includes('song-b.mp3')
      && !released.text.includes('试听结束'),
      `settling the old playAudio must release ownership and re-enable the new file without leaking an old completion message: ${JSON.stringify(released)}`,
    );
    // The re-enabled button is really clickable again and plays the NEW file.
    await pressButton('在 Paseo 内试听');
    await page.waitForFunction(() => window.fixture.playCalls.length === 2);
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('音频播放中'));
    await page.waitForFunction(() => {
      const text = document.getElementById('root').textContent ?? '';
      return text.includes('试听结束') && !text.includes('音频播放中');
    });
    const done = await page.evaluate(() => ({
      playCalls: window.fixture.playCalls.length,
      mimeTypes: window.fixture.playCalls.map((call) => call.mimeType),
      text: document.getElementById('root').textContent ?? '',
      disabled: document.querySelector('[role="button"][aria-label="在 Paseo 内试听"]')?.getAttribute('aria-disabled') ?? null,
      noticeCount: [...document.querySelectorAll('span')].filter((n) => n.textContent.includes('音频播放中')).length,
    }));
    assert.ok(
      done.playCalls === 2 && done.mimeTypes.join(',') === 'audio/mpeg,audio/mpeg'
      && done.text.includes('song-b.mp3') && done.text.includes('试听结束')
      && !done.text.includes('音频播放中') && done.noticeCount === 0 && done.disabled !== 'true',
      `after the original playback settles, listening to the new file must work normally: ${JSON.stringify(done)}`,
    );
  });

  await test('R135-REV-01 真实浏览器：32 MiB 超限 PDF 过期恢复仅一次 readBytes 生成本地 Blob（不再二次 url 整读），展示最新 C，切换后旧本地 URL 被撤销', async () => {
    page.setDefaultTimeout(30000);
    const path = '/w/r2-big-stale.pdf';
    const BIG = 32 * 1024 * 1024;
    const C_MARKER = 'R135-REV-01 32MiB latest C';
    await page.evaluate((path) => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      window.fixture.releaseHeldUrl(path);
      window.fixture.setPanelMounted(true);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, 1024);
      record.bytes = new TextEncoder().encode('%PDF-1.4\n% R135-REV-01 initial A\n%%EOF');
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.readBytesCalls = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile(path);
    }, path);
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.evaluate((path) => {
      window.fixture.holdNextUrl(path);
      window.fixture.changeFile(path, new TextEncoder().encode('%PDF-1.4\n% R135-REV-01 slow B\n%%EOF'), 2048);
    }, path);
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlCalls === 2 && record.urlInFlight === 1;
    }, path);
    await page.evaluate(({ path, BIG, C_MARKER }) => {
      const bytesC = new Uint8Array(BIG);
      const enc = new TextEncoder();
      bytesC.set(enc.encode(`%PDF-1.4\n% ${C_MARKER}\n`), 0);
      const tail = enc.encode('\n%%EOF\n');
      bytesC.set(tail, BIG - tail.length);
      window.fixture.changeFile(path, bytesC, BIG);
    }, { path, BIG, C_MARKER });
    await page.waitForSelector('[role="button"][aria-label="加载 PDF 预览"]');
    // Release slow B: real adopt(B) rolls public stat back to the old 2 KB B, while 32 MiB C
    // remains the newest observed snapshot and keeps the confirmation gate (zero auto reads).
    await page.evaluate((path) => window.fixture.releaseHeldUrl(path), path);
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlInFlight === 0 && record.size === 2048 && record.revision === 1;
    }, path);
    await page.waitForTimeout(180);
    const before = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return {
        urlCalls: record.urlCalls,
        readBytesCalls: record.readBytesCalls,
        currentUrl: record.currentUrl?.url ?? null,
        stat: { size: record.size, revision: record.revision },
        latest: { ...record.latest },
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        rootText: document.getElementById('root').textContent ?? '',
        gateButtons: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
      };
    }, path);
    assert.ok(
      before.urlCalls === 2 && before.readBytesCalls === 0 && before.iframes === 0 && before.gateButtons === 1
      && before.stat.size === 2048 && before.stat.revision === 1
      && before.latest.size === BIG && before.latest.revision === 2
      && before.rootText.includes('32.00 MB') && !before.rootText.includes('2.0 KB'),
      `32 MiB over-limit gate must show the newest observed size with zero auto readBytes: ${JSON.stringify(before)}`,
    );
    // Explicit approval is the only over-limit read trigger. It must transfer the 32 MiB file
    // ONCE via public readBytes() and serve those bytes from a plugin-owned local Blob URL.
    // Spy on URL.revokeObjectURL so revocation is asserted by the exact API call, without
    // deliberately fetching a revoked URL (which would make the browser log a network error).
    await page.evaluate(() => {
      window.__r2Revoked = [];
      window.__r2OrigRevoke = URL.revokeObjectURL;
      URL.revokeObjectURL = function (url) {
        window.__r2Revoked.push(url);
        return window.__r2OrigRevoke.call(URL, url);
      };
    });
    await pressButton('加载 PDF 预览');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]', { timeout: 30000 });
    await page.waitForFunction(({ path, BIG }) => {
      const record = window.fixture.files.get(path);
      return record.readBytesCalls === 1 && record.revision === 2 && record.size === BIG && record.urlInFlight === 0;
    }, { path, BIG }, { timeout: 30000 });
    await page.waitForTimeout(180);
    const final = await page.evaluate(async ({ path, BIG }) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe?.getBoundingClientRect();
      let blobReadable = false;
      let byteLength = 0;
      let head = '';
      let tailText = '';
      try {
        const response = await fetch(src);
        const buffer = await response.arrayBuffer();
        const view = new Uint8Array(buffer);
        byteLength = view.byteLength;
        head = new TextDecoder().decode(view.subarray(0, 96));
        tailText = new TextDecoder().decode(view.subarray(Math.max(0, view.byteLength - 7)));
        blobReadable = response.ok && byteLength === BIG;
      } catch {
        blobReadable = false;
      }
      return {
        src,
        blobReadable,
        byteLength,
        head,
        tailText,
        iframeRect: rect ? { width: rect.width, height: rect.height } : null,
        callLog: record.urlCallLog.map((call) => ({ id: call.callId, revision: call.revision, size: call.size, cached: call.cached })),
        urlCalls: record.urlCalls,
        readBytesCalls: record.readBytesCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        released: [...record.releasedUrls],
        stat: { size: record.size, revision: record.revision },
        latest: { ...record.latest },
        rootText: document.getElementById('root').textContent ?? '',
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        localRevokedBeforeSwitch: (window.__r2Revoked ?? []).filter((url) => url === src).length,
      };
    }, { path, BIG });
    const summary = {
      urlCalls: final.urlCalls, callLog: final.callLog, readBytesCalls: final.readBytesCalls,
      maxInFlight: final.maxInFlight, currentMatchesDisplayed: final.currentUrl === final.src,
      blobReadable: final.blobReadable, byteLength: final.byteLength, showsC: final.head.includes(C_MARKER),
    };
    // RED on b0d95db: approve() did readBytes()+url() => urlCalls=3 (one extra full 32 MiB host
    // url read), displayed the host URL, and never created a plugin-owned local Blob.
    assert.ok(
      final.urlCalls === 2
      && JSON.stringify(final.callLog.map((call) => call.revision)) === JSON.stringify([0, 1])
      && final.readBytesCalls === 1
      && final.inFlight === 0 && final.maxInFlight === 1
      && final.src && final.src.startsWith('blob:')
      && final.src !== final.currentUrl
      && final.currentUrlLive === true
      && !final.released.includes(final.src)
      && final.blobReadable && final.byteLength === BIG
      && final.head.includes(C_MARKER) && final.tailText === '\n%%EOF\n'
      && final.iframeRect && final.iframeRect.height >= 220 && final.iframeRect.width > 0
      && final.stat.size === BIG && final.stat.revision === 2
      && final.latest.size === BIG && final.latest.revision === 2
      && final.rootText.includes('r2-big-stale.pdf') && final.rootText.includes('32.00 MB')
      && final.closeButtons === 1 && final.retryButtons === 0
      && final.localRevokedBeforeSwitch === 0,
      `32 MiB stale recovery must do exactly one readBytes transfer and serve the correct local Blob without a second url() read: ${JSON.stringify({ ...summary, src: final.src, currentUrl: final.currentUrl })}`,
    );
    const localSrc = final.src;
    // Retarget to another PDF: old controller stop() must revoke the plugin-owned local Blob URL.
    await page.evaluate(() => window.fixture.switchFile('/w/r2-other.pdf'));
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('r2-other.pdf'));
    await page.waitForTimeout(220);
    const afterSwitch = await page.evaluate((localSrc) => {
      const revoked = window.__r2Revoked ?? [];
      const original = window.__r2OrigRevoke;
      if (original) URL.revokeObjectURL = original;
      delete window.__r2OrigRevoke;
      delete window.__r2Revoked;
      return {
        revokedCount: revoked.filter((url) => url === localSrc).length,
        revokedAll: [...revoked],
        rootText: document.getElementById('root').textContent ?? '',
      };
    }, localSrc);
    assert.equal(afterSwitch.revokedCount, 1, `switching files/unmounting the old panel calls URL.revokeObjectURL exactly once for the old local Blob URL: ${JSON.stringify({ localSrc, revoked: afterSwitch.revokedAll })}`);
    assert.ok(afterSwitch.rootText.includes('r2-other.pdf'));
    // Free the 32 MiB fixture buffer for subsequent checks.
    await page.evaluate((path) => {
      window.fixture.files.get(path).bytes = new TextEncoder().encode('%PDF-1.4\n%%EOF');
    }, path);
    page.setDefaultTimeout(10000);
  });

  await test('R135-REV-02 真实浏览器：同一 FileHandle Surface 重挂不重叠宿主读取，旧慢 B 结算不撤销新控制器最新 C 的本地 Blob URL', async () => {
    const path = '/w/r2-remount.pdf';
    const A_MARKER = 'R135-REV-02 initial A';
    const B_MARKER = 'R135-REV-02 slow B';
    const C_MARKER = 'R135-REV-02 latest C bytes';
    await page.evaluate(({ path, A_MARKER }) => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      window.fixture.releaseHeldUrl(path);
      window.fixture.setPanelMounted(true);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, 1024);
      record.bytes = new TextEncoder().encode(`%PDF-1.4\n% ${A_MARKER}\n%%EOF`);
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.readBytesCalls = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile(path);
    }, { path, A_MARKER });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const initialSrc = await page.getAttribute('iframe[data-testid="file-open-preview"]', 'src');
    assert.ok(initialSrc && initialSrc.startsWith('blob:'));
    // Slow B refresh is in flight on the first mounted surface.
    await page.evaluate(({ path, B_MARKER }) => {
      window.fixture.holdNextUrl(path);
      window.fixture.changeFile(path, new TextEncoder().encode(`%PDF-1.4\n% ${B_MARKER}\n%%EOF`), 2048);
    }, { path, B_MARKER });
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlCalls === 2 && record.urlInFlight === 1;
    }, path);
    // Unmount the real FilePanel surface while the host slow B read is still pending.
    await page.evaluate(() => window.fixture.setPanelMounted(false));
    await page.waitForSelector('[data-panel-unmounted]', { state: 'attached' });
    // Save C while no surface is mounted (the host FileHandle and its pending B read survive).
    await page.evaluate(({ path, C_MARKER }) => {
      window.fixture.changeFile(path, new TextEncoder().encode(`%PDF-1.4\n% ${C_MARKER}\n%%EOF`), 3072);
    }, { path, C_MARKER });
    // Remount a brand-new real FilePanel / controller on the exact same host handle.
    await page.evaluate(() => window.fixture.setPanelMounted(true));
    await page.waitForSelector('[data-testid="plugin-file-panel-safe-area"]');
    await page.waitForTimeout(260);
    const during = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      return {
        urlCalls: record.urlCalls,
        inFlight: record.urlInFlight,
        maxInFlight: record.maxUrlInFlight,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        currentUrl: record.currentUrl?.url ?? null,
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        iframeSrc: iframe?.getAttribute('src') ?? null,
        loading: document.querySelectorAll('[data-loading]').length,
        rootText: document.getElementById('root').textContent ?? '',
      };
    }, path);
    // Release old slow B. Real host adopt(B) rolls public stat back to rolled-back B and releases
    // whatever URL occupies its single slot (the old controller's concurrent C URL in old code).
    await page.evaluate((path) => window.fixture.releaseHeldUrl(path), path);
    await page.waitForTimeout(520);
    const probe = async () => page.evaluate(async ({ path, C_MARKER }) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe?.getBoundingClientRect();
      let blobReadable = false;
      let showsC = false;
      let showsB = false;
      try {
        const response = await fetch(src);
        const text = await response.text();
        showsC = text.includes(C_MARKER);
        showsB = text.includes('slow B');
        blobReadable = response.ok && showsC;
      } catch {
        blobReadable = false;
      }
      return {
        src,
        blobReadable,
        showsC,
        showsB,
        iframeRect: rect ? { width: rect.width, height: rect.height } : null,
        urlCalls: record.urlCalls,
        inFlight: record.urlInFlight,
        maxInFlight: record.maxUrlInFlight,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        released: [...record.releasedUrls],
        stat: { size: record.size, revision: record.revision },
        latest: { ...record.latest },
        rootText: document.getElementById('root').textContent ?? '',
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
      };
    }, { path, C_MARKER });
    const failClosed = await probe();
    const summary = { during, failClosed: { ...failClosed, rootText: undefined } };
    // RED on b0d95db: the remounted controller immediately issued host url call #3 (maxInFlight=2)
    // and displayed C's host Blob URL; the old B settlement then revoked that displayed URL
    // (blobReadable=false, record.currentUrl=old B). No plugin-owned readBytes recovery existed.
    assert.ok(
      during.urlCalls === 2 && during.inFlight === 1 && during.maxInFlight === 1
      && during.readBytesCalls === 0 && during.iframes === 0 && during.iframeSrc === null
      && during.loading >= 1 && during.rootText.includes('r2-remount.pdf'),
      `the remounted controller must wait serially while the old B read is pending (no second concurrent host call/iframe): ${JSON.stringify({ during, final: summary.final })}`,
    );
    // R135 r3: after the stopped old B settlement poisons the shared host cache, the automatic
    // path of the queued remount fails closed with ZERO host I/O: no auto readBytes(), no iframe.
    assert.ok(
      failClosed.urlCalls === 2 && failClosed.inFlight === 0 && failClosed.maxInFlight === 1
      && failClosed.readBytesCalls === 0 && failClosed.bytesTransferred === 0
      && failClosed.iframes === 0 && failClosed.src === null && failClosed.blobReadable === false
      && failClosed.showsC === false && failClosed.showsB === false
      && failClosed.retryButtons === 1
      && failClosed.rootText.includes('文件已更新') && failClosed.rootText.includes('重试')
      && failClosed.currentUrl && failClosed.currentUrl !== initialSrc && failClosed.currentUrlLive === true
      && failClosed.stat.size === 2048 && failClosed.stat.revision === 1
      && failClosed.latest.size === 3072 && failClosed.latest.revision === 2,
      `after old B settles the remounted automatic path must fail closed with zero readBytes and never publish rolled-back B: ${JSON.stringify(summary)}`,
    );
    // Explicit real click on「重试」: ONE readBytes() -> plugin-owned local Blob with latest C.
    await pressButton('重试');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.readBytesCalls === 1 && record.size === 3072 && record.revision === 2 && record.urlInFlight === 0;
    }, path);
    await page.waitForTimeout(260);
    const final = await probe();
    await page.waitForTimeout(260);
    const later = await probe();
    const recoveredSummary = { final: { ...final, rootText: undefined }, later: { src: later.src, blobReadable: later.blobReadable } };
    assert.ok(
      final.urlCalls === 2 && final.inFlight === 0 && final.maxInFlight === 1
      && final.readBytesCalls === 1 && final.bytesTransferred === new TextEncoder().encode(`%PDF-1.4\n% ${C_MARKER}\n%%EOF`).byteLength
      && final.src && final.src.startsWith('blob:')
      && final.src !== final.currentUrl
      && final.currentUrl && final.currentUrl !== initialSrc && final.currentUrl !== final.src && final.currentUrlLive === true
      && !final.released.includes(final.src)
      && final.blobReadable && final.showsC && !final.showsB
      && final.iframeRect && final.iframeRect.height >= 220 && final.iframeRect.width > 0
      && final.stat.size === 3072 && final.stat.revision === 2
      && final.latest.size === 3072 && final.latest.revision === 2
      && final.iframes === 1 && final.rootText.includes('r2-remount.pdf') && final.rootText.includes('3.0 KB'),
      `after explicit retry the remounted controller must show fresh C from ONE readBytes as a live plugin-owned local Blob, never the rolled-back host B slot: ${JSON.stringify(recoveredSummary)}`,
    );
    assert.ok(
      later.src === final.src && later.blobReadable && later.showsC && later.urlCalls === 2
      && later.readBytesCalls === 1 && later.currentUrl === final.currentUrl,
      `the new controller's approved local C URL must stay live: ${JSON.stringify({ later: { ...later, rootText: undefined }, finalSrc: final.src })}`,
    );
  });

  // -------------------------------------------------------------------------
  // R135 r3: REV-02 concurrency-lease boundary hardening in the real browser.
  //  - stopped slow B settles first (after C arrived while unmounted) → remount must never
  //    publish the rolled-back host B; auto fails closed zero-I/O; real click「重试」does one
  //    readBytes and renders latest C from a plugin-owned local Blob.
  //  - remount inside adopt(B)→Blob-mint window while disk latest C is 32 MiB → auto performs
  //    zero readBytes / zero bytes / no new host url; explicit real click「重试」transfers the
  //    32 MiB C exactly once and renders it live.
  // -------------------------------------------------------------------------
  const r3InitPdf = async (path, markerA) => {
    await page.evaluate(({ path, markerA }) => {
      window.fixture.setPlatform('web');
      window.fixture.setCompact(false);
      window.fixture.setPaneWidth(null);
      window.fixture.releaseHeldUrl(path);
      window.fixture.releaseHeldMint(path);
      window.fixture.setPanelMounted(true);
      const record = window.fixture.files.get(path);
      window.fixture.resetFile(path, 1024);
      record.bytes = new TextEncoder().encode(`%PDF-1.4\n% ${markerA}\n%%EOF`);
      record.urlCalls = 0;
      record.urlInFlight = 0;
      record.maxUrlInFlight = 0;
      record.readBytesCalls = 0;
      record.bytesTransferred = 0;
      record.currentUrl = null;
      record.urlCallLog.length = 0;
      record.releasedUrls.length = 0;
      window.fixture.resetUrlCalls();
      window.fixture.switchFile(path);
    }, { path, markerA });
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    const initialSrc = await page.getAttribute('iframe[data-testid="file-open-preview"]', 'src');
    assert.ok(initialSrc && initialSrc.startsWith('blob:'), `initial auto preview of small A is a host Blob URL: ${initialSrc}`);
    const initial = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return {
        urlCalls: record.urlCalls,
        inFlight: record.urlInFlight,
        currentUrl: record.currentUrl?.url ?? null,
        stat: { size: record.size, revision: record.revision, modifiedAt: record.modifiedAt },
      };
    }, path);
    assert.ok(initial.urlCalls === 1 && initial.inFlight === 0 && initial.currentUrl === initialSrc
      && initial.stat.size === 1024 && initial.stat.revision === 0,
      `fresh R3 fixture must start ready from exactly one host url() call: ${JSON.stringify(initial)}`);
    return initial;
  };

  const r3StoppedRollbackFlow = async ({ path, label, cSize, sameMetadata }) => {
    const A_MARKER = `${label} initial A`;
    const B_MARKER = `${label} slow B`;
    const C_MARKER = `${label} latest C`;
    const bytesC = new TextEncoder().encode(`%PDF-1.4\n% ${C_MARKER} same-metadata bytes\n%%EOF`);
    await r3InitPdf(path, A_MARKER);
    // Slow B refresh starts on the first mounted surface and is held in flight.
    await page.evaluate(({ path, B_MARKER }) => {
      window.fixture.holdNextUrl(path);
      window.fixture.changeFile(path, new TextEncoder().encode(`%PDF-1.4\n% ${B_MARKER}\n%%EOF`), 2048);
    }, { path, B_MARKER });
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlCalls === 2 && record.urlInFlight === 1;
    }, path);
    const bMeta = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return { size: record.size, revision: record.revision, modifiedAt: record.modifiedAt };
    }, path);
    // Unmount the old surface BEFORE C is saved: the stopped controller never sees C's watch event.
    await page.evaluate(() => window.fixture.setPanelMounted(false));
    await page.waitForSelector('[data-panel-unmounted]', { state: 'attached' });
    await page.waitForTimeout(80);
    // Disk latest C arrives while no panel is mounted. The same-metadata variant keeps B's exact
    // public size + mtime; only the host's hidden revision/content differs.
    await page.evaluate(({ path, cSize, C_MARKER, bytesC: bytesCArray, sameMetadata }) => {
      window.fixture.changeFile(path, new Uint8Array(bytesCArray), cSize, sameMetadata ? { sameModifiedAt: true } : undefined);
    }, { path, cSize, C_MARKER, bytesC: [...bytesC], sameMetadata });
    const cMeta = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return { size: record.size, revision: record.revision, modifiedAt: record.modifiedAt };
    }, path);
    if (sameMetadata) {
      assert.deepEqual({ size: cMeta.size, modifiedAt: cMeta.modifiedAt }, { size: bMeta.size, modifiedAt: bMeta.modifiedAt }, 'same-metadata C has exactly B public size + mtime');
    }
    // Slow B settles first. Real host adopt(B) rolls the public stat + currentUrl slot back to B.
    await page.evaluate((path) => window.fixture.releaseHeldUrl(path), path);
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlInFlight === 0 && record.size === 2048 && record.revision === 1;
    }, path);
    await page.waitForTimeout(220);
    const rolledBack = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return {
        urlCalls: record.urlCalls,
        inFlight: record.urlInFlight,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlKey: record.currentUrl?.key ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        stat: { size: record.size, revision: record.revision, modifiedAt: record.modifiedAt },
        latest: { ...record.latest },
      };
    }, path);
    assert.ok(
      rolledBack.urlCalls === 2 && rolledBack.inFlight === 0 && rolledBack.readBytesCalls === 0 && rolledBack.bytesTransferred === 0
      && rolledBack.currentUrl && rolledBack.currentUrlKey === 1 && rolledBack.currentUrlLive === true
      && rolledBack.stat.size === 2048 && rolledBack.stat.revision === 1
      && rolledBack.latest.revision === 2 && rolledBack.latest.size === cSize,
      `${label}: stopped slow B must have rolled the faithful host stat/currentUrl back to old B before remount: ${JSON.stringify(rolledBack)}`,
    );
    // Brand-new FilePanel / WebPdfController on the exact same host FileHandle.
    await page.evaluate(() => window.fixture.setPanelMounted(true));
    await page.waitForSelector('[data-testid="plugin-file-panel-safe-area"]');
    await page.waitForTimeout(300);
    const auto = await page.evaluate(async (path) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      let shownText = null;
      if (src) {
        try { shownText = await (await fetch(src)).text(); } catch { shownText = null; }
      }
      return {
        src,
        shownText,
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        gateButtons: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
        loading: document.querySelectorAll('[data-loading]').length,
        rootText: document.getElementById('root').textContent ?? '',
        urlCalls: record.urlCalls,
        inFlight: record.urlInFlight,
        maxInFlight: record.maxUrlInFlight,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        released: [...record.releasedUrls],
        stat: { size: record.size, revision: record.revision, modifiedAt: record.modifiedAt },
        latest: { ...record.latest },
        callLog: record.urlCallLog.map((call) => ({ id: call.callId, revision: call.revision, cached: call.cached })),
      };
    }, path);
    // RED on fff95873: the remounted controller auto-calls file.url(), gets the rolled-back cached
    // host blob:B and renders it as an iframe showing "slow B"; zero retry prompt.
    assert.ok(
      auto.iframes === 0 && auto.src === null && auto.shownText === null
      && auto.retryButtons === 1 && auto.gateButtons === 0 && auto.loading === 0
      && auto.rootText.includes('文件已更新') && auto.rootText.includes('重试')
      && auto.urlCalls === 2 && auto.inFlight === 0 && auto.maxInFlight === 1
      && auto.callLog.length === 2 && auto.callLog.every((call) => call.cached === false)
      && auto.readBytesCalls === 0 && auto.bytesTransferred === 0
      && auto.currentUrl && auto.currentUrlLive === true
      && !auto.released.includes(auto.src)
      && auto.stat.size === 2048 && auto.stat.revision === 1
      && auto.latest.size === cSize && auto.latest.revision === 2,
      `${label}: remount after the stopped slow B settled first must fail closed into the recoverable Chinese prompt with zero new host url()/readBytes and never render old B: ${JSON.stringify({ ...auto, rootText: auto.rootText.slice(0, 240), shownText: auto.shownText?.slice(0, 80) })}`,
    );
    // Explicit user retry: a real trusted click on「重试」→ ONE public readBytes() → plugin-owned local Blob with latest C.
    await pressButton('重试');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]');
    await page.waitForFunction(({ path, cSize }) => {
      const record = window.fixture.files.get(path);
      return record.readBytesCalls === 1 && record.revision === 2 && record.size === cSize && record.urlInFlight === 0;
    }, { path, cSize });
    await page.waitForTimeout(220);
    const final = await page.evaluate(async ({ path, cSize }) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe?.getBoundingClientRect();
      let shownText = '';
      let readable = false;
      try {
        const response = await fetch(src);
        shownText = await response.text();
        readable = response.ok;
      } catch {
        readable = false;
      }
      return {
        src,
        shownText,
        readable,
        iframeRect: rect ? { width: rect.width, height: rect.height } : null,
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
        rootText: document.getElementById('root').textContent ?? '',
        urlCalls: record.urlCalls,
        inFlight: record.urlInFlight,
        maxInFlight: record.maxUrlInFlight,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        released: [...record.releasedUrls],
        stat: { size: record.size, revision: record.revision, modifiedAt: record.modifiedAt },
        latest: { ...record.latest },
      };
    }, { path, cSize });
    const expectedText = `%PDF-1.4\n% ${C_MARKER} same-metadata bytes\n%%EOF`;
    const summary = { ...final, shownText: final.shownText.slice(0, 96), rootText: final.rootText.slice(0, 240) };
    assert.ok(
      final.iframes === 1 && final.readable && final.src && final.src.startsWith('blob:')
      && final.src !== final.currentUrl && final.currentUrl === rolledBack.currentUrl
      && final.currentUrlLive === true && !final.released.includes(final.src)
      && final.shownText === expectedText && final.shownText.includes(C_MARKER) && !final.shownText.includes('slow B')
      && final.iframeRect && final.iframeRect.height >= 220 && final.iframeRect.width > 0
      && final.urlCalls === 2 && final.inFlight === 0 && final.maxInFlight === 1
      && final.readBytesCalls === 1 && final.bytesTransferred === bytesC.byteLength
      && final.stat.size === cSize && final.stat.revision === 2
      && final.latest.size === cSize && final.latest.revision === 2
      && final.retryButtons === 0 && final.closeButtons === 0
      && final.rootText.includes(path.endsWith('diff.pdf') ? 'r3-stopped-diff.pdf' : 'r3-stopped-same.pdf')
      && final.rootText.includes(cSize === 3072 ? '3.0 KB' : '2.0 KB'),
      `${label}: real click 重试 must do exactly one readBytes and show latest C from one live plugin-owned local Blob, never the rolled-back host B slot: ${JSON.stringify(summary)}`,
    );
    return { auto, final, rolledBack };
  };

  await test('R135-R3-REV-01a 真实浏览器：旧慢 B 已 stop 且先落定（C 不同 size/mtime）——重挂零读取 fail-closed，绝不显示旧 B，真实点击「重试」单次 readBytes 展示最新 C', async () => {
    await r3StoppedRollbackFlow({ path: '/w/r3-stopped-diff.pdf', label: 'R3-REV-01a', cSize: 3072, sameMetadata: false });
  });

  await test('R135-R3-REV-01b 真实浏览器：旧慢 B 已 stop 且先落定（C 与 B 同 size/同 mtime）——重挂零读取 fail-closed 不发布回滚旧 B，真实点击「重试」单次 readBytes 展示最新 C 内容', async () => {
    await r3StoppedRollbackFlow({ path: '/w/r3-stopped-same.pdf', label: 'R3-REV-01b', cSize: 2048, sameMetadata: true });
  });

  await test('R135-R3-REV-02 真实浏览器：adopt(B)→Blob 铸造窗口内重挂且磁盘最新 C 为 32 MiB 超限版——自动路径 readBytes=0/bytes=0/宿主 url 不增，真实点击「重试」显式批准后仅 1 次 readBytes 渲染最新 C', async () => {
    page.setDefaultTimeout(30000);
    const path = '/w/r3-mint-over.pdf';
    const BIG = 32 * 1024 * 1024;
    const A_MARKER = 'R3-REV-02 initial A';
    const B_MARKER = 'R3-REV-02 slow B';
    const C_MARKER = 'R3-REV-02 32MiB latest C';
    await r3InitPdf(path, A_MARKER);
    // Slow B refresh starts, then the old surface unmounts while its host url() is still pending.
    await page.evaluate(({ path, B_MARKER }) => {
      window.fixture.holdNextUrl(path);
      window.fixture.holdNextMint(path);
      window.fixture.changeFile(path, new TextEncoder().encode(`%PDF-1.4\n% ${B_MARKER}\n%%EOF`), 2048);
    }, { path, B_MARKER });
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlCalls === 2 && record.urlInFlight === 1;
    }, path);
    await page.evaluate(() => window.fixture.setPanelMounted(false));
    await page.waitForSelector('[data-panel-unmounted]', { state: 'attached' });
    await page.waitForTimeout(80);
    // Disk latest C is the 32 MiB over-limit revision, saved while no panel is mounted.
    await page.evaluate(({ path, BIG, C_MARKER }) => {
      const bytesC = new Uint8Array(BIG);
      const enc = new TextEncoder();
      bytesC.set(enc.encode(`%PDF-1.4\n% ${C_MARKER}\n`), 0);
      const tail = enc.encode('\n%%EOF\n');
      bytesC.set(tail, BIG - tail.length);
      window.fixture.changeFile(path, bytesC, BIG);
    }, { path, BIG, C_MARKER });
    // Release slow B's pre-adopt hold. The real host adopts(B) (public stat rolls back to small B)
    // and then waits inside the asynchronous Blob mint window: url() unresolved, slot still A.
    await page.evaluate((path) => window.fixture.releaseHeldUrl(path), path);
    await page.waitForFunction((path) => {
      const record = window.fixture.files.get(path);
      return record.urlCalls === 2 && record.urlInFlight === 1 && record.size === 2048 && record.revision === 1
        && window.fixture.mintHeldCount(path) === 1;
    }, path);
    const mintWindow = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return {
        stat: { size: record.size, revision: record.revision },
        latest: { ...record.latest },
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlKey: record.currentUrl?.key ?? null,
        inFlight: record.urlInFlight,
        maxInFlight: record.maxUrlInFlight,
        urlCalls: record.urlCalls,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        mintHeld: window.fixture.mintHeldCount(path),
      };
    }, path);
    assert.ok(
      mintWindow.stat.size === 2048 && mintWindow.stat.revision === 1
      && mintWindow.latest.size === BIG && mintWindow.latest.revision === 2
      && mintWindow.currentUrl && mintWindow.currentUrlKey === 0
      && mintWindow.inFlight === 1 && mintWindow.maxInFlight === 1 && mintWindow.urlCalls === 2
      && mintWindow.readBytesCalls === 0 && mintWindow.bytesTransferred === 0 && mintWindow.mintHeld === 1,
      `R3-REV-02 setup: adopt(B) must already have rolled public stat to small B while the old url() Blob mint is still pending and disk latest is 32 MiB C: ${JSON.stringify(mintWindow)}`,
    );
    // New FilePanel mounts inside that mint window: it sees small B and queues behind the old lease.
    await page.evaluate(() => window.fixture.setPanelMounted(true));
    await page.waitForSelector('[data-testid="plugin-file-panel-safe-area"]');
    await page.waitForTimeout(300);
    const during = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return {
        urlCalls: record.urlCalls,
        inFlight: record.urlInFlight,
        maxInFlight: record.maxUrlInFlight,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        loading: document.querySelectorAll('[data-loading]').length,
        currentUrl: record.currentUrl?.url ?? null,
        stat: { size: record.size, revision: record.revision },
      };
    }, path);
    assert.ok(
      during.urlCalls === 2 && during.inFlight === 1 && during.maxInFlight === 1
      && during.readBytesCalls === 0 && during.bytesTransferred === 0
      && during.iframes === 0 && during.loading >= 1
      && during.currentUrl === mintWindow.currentUrl
      && during.stat.size === 2048 && during.stat.revision === 1,
      `R3-REV-02: during the old Blob-mint window the remounted auto controller must wait serially without any read or iframe: ${JSON.stringify(during)}`,
    );
    // Finish the old mint. Host installs rolled-back B slot and old settlement pollutes the lease;
    // the new controller is then granted the lease. Auto MUST NOT read the 32 MiB C unasked.
    await page.evaluate((path) => window.fixture.releaseHeldMint(path), path);
    await page.waitForTimeout(900);
    const auto = await page.evaluate((path) => {
      const record = window.fixture.files.get(path);
      return {
        urlCalls: record.urlCalls,
        inFlight: record.urlInFlight,
        maxInFlight: record.maxUrlInFlight,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        gateButtons: document.querySelectorAll('[role="button"][aria-label="加载 PDF 预览"]').length,
        loading: document.querySelectorAll('[data-loading]').length,
        rootText: document.getElementById('root').textContent ?? '',
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlKey: record.currentUrl?.key ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        released: [...record.releasedUrls],
        stat: { size: record.size, revision: record.revision },
        latest: { ...record.latest },
        callLog: record.urlCallLog.map((call) => ({ id: call.callId, revision: call.revision, cached: call.cached })),
      };
    }, path);
    // RED on fff95873: the auto path's unconditional readBytes() transfers 33,554,432 bytes and
    // mints (then revokes) a 32 MiB local Blob before falling back to the gate: readBytesCalls=1.
    assert.ok(
      auto.urlCalls === 2 && auto.inFlight === 0 && auto.maxInFlight === 1
      && auto.callLog.length === 2 && auto.callLog.every((call) => call.cached === false)
      && auto.readBytesCalls === 0 && auto.bytesTransferred === 0
      && auto.iframes === 0 && auto.retryButtons === 1 && auto.gateButtons === 0 && auto.loading === 0
      && auto.rootText.includes('文件已更新') && auto.rootText.includes('重试')
      && auto.currentUrl && auto.currentUrlKey === 1 && auto.currentUrlLive === true
      && auto.stat.size === 2048 && auto.stat.revision === 1
      && auto.latest.size === BIG && auto.latest.revision === 2,
      `R3-REV-02: auto path after waiting the old lease must be ZERO-I/O (readBytes=0, bytesTransferred=0, host url calls unchanged at 2) and show the recoverable Chinese prompt; old code auto-transferred 33,554,432 bytes: ${JSON.stringify({ ...auto, rootText: auto.rootText.slice(0, 240) })}`,
    );
    // Explicit user approval: real trusted click on「重试」. ONE public readBytes() of the 32 MiB
    // latest C, rendered directly as a plugin-owned local Blob (never the rolled-back host slot).
    await page.evaluate(() => {
      window.__r3Revoked = [];
      window.__r3OrigRevoke = URL.revokeObjectURL;
      URL.revokeObjectURL = function (url) {
        window.__r3Revoked.push(url);
        return window.__r3OrigRevoke.call(URL, url);
      };
    });
    await pressButton('重试');
    await page.waitForSelector('iframe[data-testid="file-open-preview"]', { timeout: 30000 });
    await page.waitForFunction(({ path, BIG }) => {
      const record = window.fixture.files.get(path);
      return record.readBytesCalls === 1 && record.bytesTransferred === BIG
        && record.size === BIG && record.revision === 2 && record.urlInFlight === 0;
    }, { path, BIG }, { timeout: 30000 });
    await page.waitForTimeout(260);
    const final = await page.evaluate(async ({ path, BIG, C_MARKER }) => {
      const record = window.fixture.files.get(path);
      const iframe = document.querySelector('iframe[data-testid="file-open-preview"]');
      const src = iframe?.getAttribute('src') ?? null;
      const rect = iframe?.getBoundingClientRect();
      let blobReadable = false;
      let byteLength = 0;
      let head = '';
      let tailText = '';
      try {
        const response = await fetch(src);
        const view = new Uint8Array(await response.arrayBuffer());
        byteLength = view.byteLength;
        head = new TextDecoder().decode(view.subarray(0, 128));
        tailText = new TextDecoder().decode(view.subarray(Math.max(0, view.byteLength - 7)));
        blobReadable = response.ok && byteLength === BIG;
      } catch {
        blobReadable = false;
      }
      return {
        src,
        blobReadable,
        byteLength,
        head,
        tailText,
        iframeRect: rect ? { width: rect.width, height: rect.height } : null,
        urlCalls: record.urlCalls,
        maxInFlight: record.maxUrlInFlight,
        inFlight: record.urlInFlight,
        readBytesCalls: record.readBytesCalls,
        bytesTransferred: record.bytesTransferred,
        currentUrl: record.currentUrl?.url ?? null,
        currentUrlLive: record.currentUrl?.live ?? null,
        released: [...record.releasedUrls],
        stat: { size: record.size, revision: record.revision },
        latest: { ...record.latest },
        rootText: document.getElementById('root').textContent ?? '',
        iframes: document.querySelectorAll('iframe[data-testid="file-open-preview"]').length,
        closeButtons: document.querySelectorAll('[role="button"][aria-label="关闭预览"]').length,
        retryButtons: document.querySelectorAll('[role="button"][aria-label="重试"]').length,
        localRevokedBeforeSwitch: (window.__r3Revoked ?? []).filter((url) => url === src).length,
      };
    }, { path, BIG, C_MARKER });
    assert.ok(
      final.iframes === 1 && final.closeButtons === 1 && final.retryButtons === 0
      && final.blobReadable && final.byteLength === BIG
      && final.head.includes('R3-REV-02 32MiB latest C') && final.tailText === '\n%%EOF\n'
      && final.iframeRect && final.iframeRect.height >= 220 && final.iframeRect.width > 0
      && final.urlCalls === 2 && final.inFlight === 0 && final.maxInFlight === 1
      && final.readBytesCalls === 1 && final.bytesTransferred === BIG
      && final.src && final.src.startsWith('blob:') && final.src !== final.currentUrl
      && final.currentUrl === auto.currentUrl && final.currentUrlLive === true
      && !final.released.includes(final.src) && final.localRevokedBeforeSwitch === 0
      && final.stat.size === BIG && final.stat.revision === 2
      && final.latest.size === BIG && final.latest.revision === 2
      && final.rootText.includes('r3-mint-over.pdf') && final.rootText.includes('32.00 MB'),
      `R3-REV-02: explicit user approval after the zero-read prompt must transfer 32 MiB exactly once and render latest C live as a plugin-owned local Blob: ${JSON.stringify({ ...final, head: final.head.slice(0, 80), rootText: final.rootText.slice(0, 240) })}`,
    );
    // Retarget revokes exactly the approved local Blob URL once, then free the 32 MiB fixture.
    const localSrc = final.src;
    await page.evaluate(() => window.fixture.switchFile('/w/r2-other.pdf'));
    await page.waitForFunction(() => (document.getElementById('root').textContent ?? '').includes('r2-other.pdf'));
    await page.waitForTimeout(220);
    const afterSwitch = await page.evaluate(({ path, localSrc }) => {
      const revoked = window.__r3Revoked ?? [];
      const original = window.__r3OrigRevoke;
      if (original) URL.revokeObjectURL = original;
      delete window.__r3OrigRevoke;
      delete window.__r3Revoked;
      const record = window.fixture.files.get(path);
      record.bytes = new TextEncoder().encode('%PDF-1.4\n%%EOF');
      return { revokedCount: revoked.filter((url) => url === localSrc).length };
    }, { path, localSrc });
    assert.equal(afterSwitch.revokedCount, 1, 'switching away revokes the approved local 32 MiB Blob URL exactly once');
    page.setDefaultTimeout(10000);
  });

  await test('全程零页面错误', async () => {
    assert.deepEqual(pageErrors, []);
  });

  console.log(`[verify:ui] paseo-mobile-file-open ${count}/${count} checks PASS (real browser, bounded host shell, trusted clicks, pixel assertions)`);
} catch (error) {
  console.error(`[verify:ui] FAIL after ${count} checks: ${error?.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await page.close().catch(() => {});
  await browser.close().catch(() => {});
  await new Promise((r) => server.close(r));
}
