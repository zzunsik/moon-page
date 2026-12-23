// 실제 앱의 창과 OS 설정(#31). 전체 화면은 Windows에서만, OS 설정을 바꾸는 시험은 CI에서만 돈다.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { By, Key, until } from 'selenium-webdriver';
import { powershell } from './connections.mjs';
import { launchApp, makeDataDir, removeDataDir, waitForNoApp } from './launch.mjs';

const windows = process.platform === 'win32';
const ci = Boolean(process.env.CI) && windows;

/** Win32 함수를 `$native`로, 앱의 창을 `$window`로 쓴다. */
const inWindow = (script) =>
  powershell(`$ErrorActionPreference = 'Stop'
    $native = Add-Type -Name Native -Namespace Moon -PassThru -MemberDefinition '
      [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
      [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
      [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr window);
      [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
      [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
      [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool repaint);
      [DllImport("user32.dll", SetLastError = true)] public static extern bool SystemParametersInfo(uint action, uint param, IntPtr value, uint flags);
      [DllImport("user32.dll", EntryPoint = "SystemParametersInfo", SetLastError = true)] public static extern bool GetSystemParameter(uint action, uint param, out int value, uint flags);' | Where-Object Name -eq 'Native'
    $window = (Get-Process moon-page -ErrorAction SilentlyContinue).MainWindowHandle
    ${script}`);

/** 창의 자리(왼쪽, 위, 오른쪽, 아래)와 최대화했는지, 화면의 크기. */
function windowState() {
  const [l, t, r, b, zoomed, width, height] = inWindow(`
    $rect = New-Object 'Moon.Native+Rect'
    $null = $native::GetWindowRect($window, [ref]$rect)
    ($rect.L, $rect.T, $rect.R, $rect.B, [int]$native::IsZoomed($window), $native::GetSystemMetrics(0), $native::GetSystemMetrics(1)) -join ' '`)
    .split(' ')
    .map(Number);
  const rect = [l, t, r, b];
  return {
    rect,
    maximized: zoomed === 1,
    fullscreen: rect.join() === [0, 0, width, height].join(),
  };
}

/** 창이 바뀌기까지 조금 걸린다. */
async function waitForWindow(check, message) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const state = windowState();
    if (check(state)) return state;
    if (Date.now() > deadline) assert.fail(`${message}: ${JSON.stringify(state)}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

describe('실제 앱의 전체 화면', { skip: !windows }, () => {
  let dataDir;
  let app;
  const press = (key) => app.driver.actions().sendKeys(key).perform();
  const ready = () => app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
  const enter = async () => {
    await press(Key.F11);
    await waitForWindow(({ fullscreen }) => fullscreen, '전체 화면이 되지 않았다');
  };
  const returnsTo = (before) =>
    waitForWindow(
      ({ rect, maximized }) => rect.join() === before.rect.join() && maximized === before.maximized,
      `앞의 창 ${JSON.stringify(before)}으로 돌아오지 않았다`,
    );

  before(async () => {
    dataDir = makeDataDir();
    app = await launchApp(dataDir);
    await ready();
  });
  after(async () => {
    await app?.close().catch(() => {});
    removeDataDir(dataDir);
  });

  test('나오면 앞의 크기와 자리로 돌아온다', async () => {
    inWindow('$null = $native::MoveWindow($window, 40, 30, 880, 650, $true)');
    const before = await waitForWindow(({ rect }) => rect[0] === 40, '창을 옮기지 못했다');
    for (const leave of [Key.F11, Key.ESCAPE]) {
      await enter();
      await press(leave);
      await returnsTo(before);
    }
  });

  test('최대화한 창은 최대화한 채로 돌아온다', async () => {
    const normal = windowState();
    inWindow('$null = $native::ShowWindow($window, 3)');
    const before = await waitForWindow(({ maximized }) => maximized, '최대화하지 못했다');
    await enter();
    await press(Key.F11);
    await returnsTo(before);
    // 최대화를 풀면 그 앞의 크기다.
    inWindow('$null = $native::ShowWindow($window, 9)');
    await returnsTo(normal);
  });

  test('화면을 새로 불러와도 갇히지 않는다', async () => {
    const before = windowState();
    await enter();
    await app.driver.navigate().refresh();
    await returnsTo(before);
    await ready();
    await enter();
    await press(Key.F11);
    await returnsTo(before);
  });

  test('전체 화면에서 닫았다 켜도 나올 수 있다', async () => {
    await enter();
    assert.equal(powershell('(Get-Process moon-page).CloseMainWindow()'), 'True');
    await waitForNoApp();
    await app.close().catch(() => {});
    app = await launchApp(dataDir);
    await ready();
    const before = windowState();
    assert.equal(before.fullscreen, false);
    await enter();
    await press(Key.F11);
    await returnsTo(before);
  });
});

describe('Windows의 애니메이션 효과 설정', { skip: !ci }, () => {
  // SPI_GETCLIENTAREAANIMATION, SPI_SETCLIENTAREAANIMATION. 설정 앱의 "애니메이션 효과"가 바꾸는 값이다.
  const read = () =>
    inWindow(`$on = 0
      if (-not $native::GetSystemParameter(0x1042, 0, [ref]$on, 0)) { throw '읽지 못했다' }
      $on`);
  const animate = (on) =>
    inWindow(
      `if (-not $native::SystemParametersInfo(0x1043, 0, [IntPtr]${on ? 1 : 0}, 3)) { throw '바꾸지 못했다' }`,
    );
  let original;
  let app;
  before(() => {
    original = read();
    animate(true);
  });
  after(async () => {
    await app?.close();
    animate(original !== '0');
  });

  const waitForReduced = (expected) =>
    app.driver.wait(
      () =>
        app.driver.executeScript(
          `return matchMedia('(prefers-reduced-motion: reduce)').matches === arguments[0]`,
          expected,
        ),
      15_000,
      `prefers-reduced-motion: reduce가 ${expected}가 되지 않았다`,
    );

  test('끄면 앱을 다시 켜지 않아도 움직임을 줄이고, 켜면 되돌아온다', async () => {
    assert.equal(read(), '1');
    app = await launchApp();
    await waitForReduced(false);
    animate(false);
    assert.equal(read(), '0');
    await waitForReduced(true);
    animate(true);
    await waitForReduced(false);
  });
});
