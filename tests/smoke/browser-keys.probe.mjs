// 임시 측정(#211). 웹뷰가 스스로 쓰는 단축키가 실제 키보드에서 무엇을 하는지 잰다. 단언하지 않고 표로 찍는다.

import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { By, until } from 'selenium-webdriver';
import { sections } from '../../src/lib/keys/key-map.ts';
import { text } from '../../src/lib/strings/ko.ts';
import { powershell } from './connections.mjs';
import { openInput } from './input.mjs';
import { launchApp, makeDataDir } from './launch.mjs';
import { click, openBook, writeBook } from './reading.mjs';

const shots = fileURLToPath(new URL('../../test-results/probe/', import.meta.url));
mkdirSync(shots, { recursive: true });

const dataDir = makeDataDir();
const novels = makeDataDir();
const novel = writeBook(novels, '정류장');
const input = openInput();
let app;
const run = (script, ...args) => app.driver.executeScript(script, ...args);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** 앱과 웹뷰의 프로세스가 가진 보이는 창. */
const look = `
using System;
using System.Text;
using System.Collections.Generic;
using System.Diagnostics; using System.Runtime.InteropServices;
public static class Look { delegate bool Each(IntPtr w, IntPtr l); [StructLayout(LayoutKind.Sequential)] struct R { public int L,T,R_,B; }
[DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l); [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, Each e, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w); [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w, out R r);
[DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr w, out int p); [DllImport("user32.dll")] static extern bool PostMessage(IntPtr w, uint m, IntPtr a, IntPtr b);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n); [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder s, int n);
static List<IntPtr> All() { var all = new List<IntPtr>(); Each add = (w, l) => { all.Add(w); return true; }; EnumWindows((w, l) => { all.Add(w); EnumChildWindows(w, add, IntPtr.Zero); return true; }, IntPtr.Zero); return all; }
static string Name(IntPtr w) { int p; GetWindowThreadProcessId(w, out p); string n; try { n = Process.GetProcessById(p).ProcessName; } catch { return null; } if (n != "moon-page" && n != "msedgewebview2" && n != "msedge") return null; var c = new StringBuilder(200); var t = new StringBuilder(200); GetClassName(w, c, 200); GetWindowText(w, t, 200); R r; GetWindowRect(w, out r); return w + "," + n + "," + c + "," + (r.R_ - r.L) + "x" + (r.B - r.T) + "," + t; }
public static string Windows() { var s = new List<string>(); foreach (var w in All()) { if (!IsWindowVisible(w)) continue; var n = Name(w); if (n != null && !s.Contains(n)) s.Add(n); } return string.Join("|", s.ToArray()).Replace((char)10, ' ').Replace((char)13, ' '); }
public static void Close(long w) { PostMessage(new IntPtr(w), 0x10, IntPtr.Zero, IntPtr.Zero); } }`;
await input.call('Add-Type -AssemblyName System.Drawing, System.Windows.Forms');
await input.call(`Add-Type -TypeDefinition '${look.replaceAll('\n', ' ').replaceAll("'", "''")}'`);
const windows = async () => (await input.call('[Look]::Windows()')).split('|').filter(Boolean);
const shoot = (name) =>
  input.call(
    `$s=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${shots}${name}.png')`,
  );

/** 페이지가 받은 keydown을 적는다. `mode`가 'block'이면 기본 동작만 막고 'take'면 앱에도 주지 않는다. */
const listen = (mode = '') =>
  run(
    `window.__mode = arguments[0]; window.__seen = []; window.__alive = true;
     if (!window.__listening) {
       window.__listening = true;
       addEventListener('keydown', (e) => {
         if (__mode) e.preventDefault();
         if (__mode === 'take') e.stopImmediatePropagation();
         if (['Control', 'Shift', 'Alt'].includes(e.key)) return;
         const one = { key: e.key };
         __seen.push(one);
         setTimeout(() => (one.prevented = e.defaultPrevented));
       }, true);
     }`,
    mode,
  );

const places = {
  서재: async () => {
    if (!(await run(`return !!document.querySelector('main ul, main li')`)))
      await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', ctrlKey: true, bubbles: true }))`);
  },
  '읽기 화면': async () => {
    if (!(await run(`return !!document.querySelector('main [data-p]')`)))
      await openBook(app.driver, dataDir, novel);
    const guide = await app.driver.findElements(
      By.xpath(`//button[normalize-space()='${text('reader.guide.close')}']`),
    );
    if (guide.length) await guide[0].click();
  },
};
const dialog = async () => {
  await input.front();
  await input.press('F1');
  await app.driver.wait(until.elementLocated(By.css('dialog[open]')), 5_000);
};
const over = {
  서재: places['서재'],
  '읽기 화면': places['읽기 화면'],
  '서재의 대화 상자': async () => (await places['서재'](), await dialog()),
  '읽기 화면의 대화 상자': async () => (await places['읽기 화면'](), await dialog()),
};

/** 열린 것을 모두 닫고 앱의 문서로 돌아온다. */
async function clear(usual) {
  for (let i = 0; i < 6; i++) {
    const extra = (await windows()).filter((each) => !usual.has(each.split(',')[0]));
    const focus = await run('return document.hasFocus()').catch(() => false);
    const open = await run(
      `return !!document.querySelector('dialog[open], aside, [role="toolbar"]')`,
    ).catch(() => true);
    if (!extra.length && focus && !open) return;
    if (i >= 2) for (const each of extra) await input.call(`[Look]::Close(${each.split(',')[0]})`);
    if (i < 5) await input.press('Escape');
    await sleep(400);
    await input.front().catch((error) => console.log(`  ! ${error.message}`));
  }
  console.log('  ! 정리하지 못했다', JSON.stringify(await windows()));
}

let shot = 0;
async function probe(where, combo, mode = '', { settle = 1_000 } = {}) {
  try {
    await over[where]();
    await input.front();
    await sleep(300);
    const before = await windows();
    const usual = new Set(before.map((each) => each.split(',')[0]));
    const look = () => run('return [devicePixelRatio, innerWidth, innerHeight].join()');
    const size = await look();
    await listen(mode);
    await input.press(combo);
    await sleep(settle);
    const name = `${String(++shot).padStart(3, '0')}-${combo.replaceAll('+', '_')}`;
    await shoot(name);
    const extra = (await windows()).filter((each) => !usual.has(each.split(',')[0]));
    const foreground = await input.foreground();
    const state = await run(
      `return { alive: !!window.__alive, focus: document.hasFocus(), seen: window.__seen, dialog: !!document.querySelector('dialog[open]'), search: !!document.querySelector('aside input') }`,
    ).catch((error) => ({ error: error.message.slice(0, 80) }));
    const after = await look().catch(() => '?');
    console.log(
      `ROW ${JSON.stringify({ shot: name, where, combo, mode, ...state, size: size === after ? 'same' : `${size} → ${after}`, foreground, extra: extra.map((each) => each.split(',').slice(1).join(',')) })}`,
    );
    await clear(usual);
  } catch (error) {
    console.log(`ROW ${JSON.stringify({ where, combo, mode, failed: error.message })}`);
    await input.press('Escape');
  }
}

try {
  app = await launchApp(dataDir);
  await click(app.driver, 'update.ask.no');
  await openBook(app.driver, dataDir, novel);
  await click(app.driver, 'reader.guide.close');
  console.log('BUILD', await run('return navigator.userAgent'));

  const finds = ['Control+F', 'Control+G', 'Control+Shift+G', 'F3', 'Shift+F3'];
  for (const where of Object.keys(over)) for (const combo of finds) await probe(where, combo);
  // 키만 막는 방법: 페이지가 기본 동작을 막으면 찾기가 열리지 않는지.
  for (const combo of finds) await probe('서재', combo, 'block');

  // 앱의 키가 모두 페이지에 오는지. 앱과 웹뷰에는 주지 않는다.
  const names = { '→': 'Right', '←': 'Left', '↑': 'Up', '↓': 'Down', PgDn: 'PageDown', PgUp: 'PageUp', Esc: 'Escape', Ctrl: 'Control', ',': 'Comma', '-': 'Minus', '=': 'Equal' };
  await places['읽기 화면']();
  await input.front();
  for (const { rows } of sections)
    for (const { keys, also = [] } of rows.flat())
      for (const combo of [...keys, ...also]) {
        const pressed = combo
          .replace('++', '+Shift+Equal')
          .split('+')
          .map((name) => names[name] ?? name)
          .join('+');
        await listen('take');
        await input.press(pressed);
        await sleep(150);
        const seen = await run('return window.__seen');
        console.log(`APPKEY ${JSON.stringify({ combo, pressed, seen, focus: await run('return document.hasFocus()') })}`);
      }
  await listen('');

  // 편집 키. 읽기 화면의 검색칸에서 본다.
  await input.press('Control+F');
  const field = await app.driver.wait(until.elementLocated(By.css('aside input')), 5_000);
  const value = () => run('return [arguments[0].value, arguments[0].selectionStart, arguments[0].selectionEnd]', field);
  await input.type('abc');
  for (const combo of ['Control+A', 'Control+C', 'End', 'Control+V', 'Control+Z', 'Control+Y', 'Shift+Home', 'Control+X', 'Shift+Insert', 'Control+Left', 'Control+Backspace', 'Control+Shift+V', 'Delete', 'Backspace']) {
    await input.press(combo);
    await sleep(300);
    console.log(`EDIT ${JSON.stringify({ combo, value: await value(), clip: powershell('Get-Clipboard') })}`);
  }
  await input.press('Escape');
  await sleep(500);

  // 다른 기본 키.
  const others = ['Control+P', 'Control+Shift+P', 'Control+S', 'Control+U', 'Control+Equal', 'Control+Minus', 'Control+0', 'F6', 'F7', 'Control+J', 'Control+H', 'Control+Shift+S', 'Control+Shift+U', 'Control+Shift+X', 'Alt+Left', 'Alt+Right', 'Apps', 'F5', 'Control+R', 'Control+Shift+R', 'Control+F5'];
  for (const combo of others) await probe('서재', combo, '', { settle: 2_000 });
  for (const combo of ['Control+P', 'F5', 'Control+R']) {
    await probe('읽기 화면', combo, '', { settle: 2_000 });
    await probe('서재의 대화 상자', combo, '', { settle: 2_000 });
  }
  // 개발자 도구. 마지막 것은 오른쪽 단추 메뉴의 끝 항목(검사)이다.
  for (const combo of ['F12', 'Control+Shift+I', 'Control+Shift+J', 'Control+Shift+C'])
    await probe('서재', combo, '', { settle: 5_000 });
  await places['서재']();
  await input.front();
  const usual = new Set((await windows()).map((each) => each.split(',')[0]));
  await input.press('Apps');
  await sleep(1_500);
  await shoot('menu');
  await input.press('Up');
  await input.press('Enter');
  await sleep(6_000);
  await shoot('menu-inspect');
  console.log('INSPECT', JSON.stringify((await windows()).filter((each) => !usual.has(each.split(',')[0]))));
  await clear(usual);
} finally {
  await app?.close().catch((error) => console.error(error));
  await input.close();
}
