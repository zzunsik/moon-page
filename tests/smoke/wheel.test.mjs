// 실제 앱에서 Windows의 휠로 쪽 넘기기(#140). 휠은 SendInput으로 굴린다. 휠 설정과 텍스트 크기를 바꾸므로
// CI에서만 돈다.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { By, Key, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { powershell } from './connections.mjs';
import { application, launchApp, makeDataDir, removeDataDir } from './launch.mjs';

const ci = Boolean(process.env.CI) && process.platform === 'win32';

const native = `
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class Wheel {
  [StructLayout(LayoutKind.Sequential)]
  struct Input { public int type; public MouseInput mouse; }
  [StructLayout(LayoutKind.Sequential)]
  struct MouseInput { public int x, y, wheel, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)]
  struct Rect { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern int SendInput(int count, Input[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr FindWindow(string name, string title);
  [DllImport("user32.dll", EntryPoint = "SystemParametersInfo")]
  static extern bool ReadParameter(int action, int size, out uint value, int flags);
  [DllImport("user32.dll", EntryPoint = "SystemParametersInfo")]
  static extern bool WriteParameter(int action, uint value, IntPtr unused, int flags);

  public static uint Lines() {
    uint lines;
    ReadParameter(0x68, 0, out lines, 0); // SPI_GETWHEELSCROLLLINES
    return lines;
  }
  // SPI_SETWHEELSCROLLLINES. 저장하지 않아 로그아웃하면 되돌아간다.
  public static bool SetLines(uint lines) { return WriteParameter(0x69, lines, IntPtr.Zero, 0); }

  // 앱의 창 가운데에서 굴리고, 보낸 개수를 돌려준다. gap(ms)이 0이면 쉬지 않고 한꺼번에 보낸다.
  public static int Roll(int[] deltas, int gap) {
    SetThreadDpiAwarenessContext(new IntPtr(-4)); // 화면 배율과 상관없이 픽셀로 센다
    IntPtr window = FindWindow("Tauri Window", "Moon Page");
    Rect rect;
    if (!GetWindowRect(window, out rect)) return 0;
    SetForegroundWindow(window);
    SetCursorPos((rect.L + rect.R) / 2, (rect.T + rect.B) / 2);
    Thread.Sleep(200);
    var inputs = Array.ConvertAll(deltas, delta => {
      var input = new Input(); // type 0은 마우스다
      input.mouse.wheel = delta;
      input.mouse.flags = 0x800; // MOUSEEVENTF_WHEEL
      return input;
    });
    int size = Marshal.SizeOf(typeof(Input));
    if (gap == 0) return SendInput(inputs.Length, inputs, size);
    int sent = 0;
    foreach (var input in inputs) {
      sent += SendInput(1, new[] { input }, size);
      Thread.Sleep(gap);
    }
    return sent;
  }
}`;

const call = (expression) =>
  powershell(`$ErrorActionPreference = 'Stop'
    Add-Type -TypeDefinition @'
${native}
'@
    [Wheel]::${expression}`);

/** 설정의 "한 번에 스크롤할 양"이 "한 화면씩"일 때의 줄 수(WHEEL_PAGESCROLL). */
const BY_PAGE = 0xffff_ffff;
const readLines = () => Number(call('Lines()'));
const setLines = (lines) => assert.equal(call(`SetLines(${lines})`), 'True');
/** `deltas`를 차례로 굴린다. 한 칸은 120이고, 음수가 아래쪽이다. */
const roll = (deltas, gap = 0) =>
  assert.equal(call(`Roll(@(${deltas.join()}), ${gap})`), String(deltas.length));

const textSizeKey = 'HKCU:\\Software\\Microsoft\\Accessibility';
/** 설정의 "텍스트 크기"(%). 바꾼 적이 없으면 빈 글이다. */
const readTextSize = () =>
  powershell(`(Get-ItemProperty '${textSizeKey}' -ErrorAction Ignore).TextScaleFactor`);
/** 다음에 켜는 앱부터 이 크기를 쓴다. WebView2는 이 값을 화면 배율에 곱한다. */
const setTextSize = (percent) =>
  powershell(
    percent
      ? `New-Item '${textSizeKey}' -ErrorAction Ignore | Out-Null
         Set-ItemProperty '${textSizeKey}' TextScaleFactor ${percent} -Type DWord`
      : `Remove-ItemProperty '${textSizeKey}' TextScaleFactor -ErrorAction Ignore`,
  );

async function click(driver, key) {
  const locator = By.xpath(`//button[normalize-space()='${text(key)}']`);
  await (await driver.wait(until.elementLocated(locator), 15_000, `단추가 없다: ${key}`)).click();
}

/** 지금 쪽에 온전히 보이는 첫 문단의 번호. */
const firstShown = (driver) =>
  driver.executeScript(`
    return [...document.querySelectorAll('main [data-p]')]
      .filter((each) => {
        const { left, right, top, bottom } = each.getBoundingClientRect();
        return each.checkVisibility({ visibilityProperty: true })
          && left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
      })
      .map((each) => parseInt(each.textContent, 10))[0];
  `);

describe('Windows의 마우스 휠로 쪽 넘기기', { skip: !ci }, () => {
  let original;
  let novels;
  let novel;
  let dataDir;
  let app;
  before(() => {
    original = { lines: readLines(), textSize: readTextSize() };
    novels = makeDataDir();
    novel = join(novels, '등대.txt');
    const lines = Array.from({ length: 300 }, (_, i) => `${i + 1}번째 등불이 켜졌다.`);
    writeFileSync(novel, `${lines.join('\n\n')}\n`);
  });
  after(() => {
    setLines(original.lines);
    setTextSize(original.textSize);
    removeDataDir(novels);
  });
  beforeEach(() => {
    dataDir = makeDataDir();
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
    removeDataDir(dataDir);
  });

  /** 앱을 띄워 책을 열고, 쪽마다 첫 문단의 번호를 키로 넘기며 적는다. */
  async function open() {
    app = await launchApp(dataDir);
    const { driver } = app;
    await click(driver, 'update.ask.no');
    await promisify(execFile)(application, [novel], {
      timeout: 15_000,
      env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
    });
    await driver.wait(async () => (await firstShown(driver)) === 1, 15_000, '책이 열리지 않았다');
    await driver.executeAsyncScript(
      'const done = arguments[0]; document.fonts.ready.then(() => done());',
    );
    await click(driver, 'reader.guide.close');
    const pages = [1];
    while (pages.length < 11) {
      await driver.actions().sendKeys(Key.PAGE_DOWN).perform();
      const turned = async () => (await firstShown(driver)) > pages.at(-1);
      await driver.wait(turned, 15_000, `키로 ${pages.length}쪽을 넘기지 못했다`);
      await driver.sleep(300); // 넘어가는 중의 자리를 적지 않는다
      pages.push(await firstShown(driver));
    }
    await driver.executeScript(`
      window.wheels = [];
      const note = ({ deltaY, wheelDeltaY, deltaMode }) => wheels.push([deltaY, wheelDeltaY, deltaMode]);
      addEventListener('wheel', note, { capture: true, passive: true });`);
    return pages;
  }

  // 텍스트 크기로 배율을 만든다. 120%는 한 칸의 wheelDelta가 -119로 잘려 오는 배율이고, "한 화면씩"에서는
  // 100%가 아니면 값이 배율로 나뉘어 온다.
  for (const percent of [100, 120, 125]) {
    test(`배율 ${percent}%에서 3줄이든 "한 화면씩"이든 한 칸에 한 쪽이다`, async (t) => {
      setTextSize(percent);
      const pages = await open();
      const { driver } = app;
      const ratio = await driver.executeScript('return devicePixelRatio');
      assert.equal(Math.round(ratio * 100), percent);

      for (const [setting, lines] of [
        ['3줄', 3],
        ['한 화면씩', BY_PAGE],
      ]) {
        setLines(lines);
        await driver.actions().keyDown(Key.CONTROL).sendKeys(Key.HOME).keyUp(Key.CONTROL).perform();
        await driver.wait(async () => (await firstShown(driver)) === 1, 15_000, '처음이 아니다');
        for (const [name, deltas, gap, expected] of [
          ['한 칸', [-120], 0, 1],
          ['30ms마다 세 칸', [-120, -120, -120], 30, 4],
          ['한꺼번에 세 칸', [-120, -120, -120], 0, 7],
          ['위로 두 칸', [120, 120], 30, 5],
          ['잘게 나눠 한 칸', [-30, -30, -30, -30], 12, 6],
        ]) {
          await driver.executeScript('wheels.length = 0');
          roll(deltas, gap);
          const now = async () => pages.indexOf(await firstShown(driver));
          const message = `${setting}, ${name}`;
          await driver.wait(async () => (await now()) === expected, 5_000).catch(() => {});
          await driver.sleep(500); // 더 넘어가지 않는지 본다
          const values = JSON.stringify(await driver.executeScript('return wheels'));
          t.diagnostic(`${message}: ${values}`);
          assert.equal(await now(), expected, `${message}: 받은 값 ${values}`);
        }
      }
    });
  }
});
