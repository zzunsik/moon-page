// 실제 앱의 창과 OS 설정(#31, #44). 전체 화면과 창 상태는 Windows에서만, OS 설정을 바꾸는 시험은 CI에서만 돈다.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { By, Key, until } from 'selenium-webdriver';
import { powershell } from './connections.mjs';
import { application, launchApp, makeDataDir, removeDataDir, waitForNoApp } from './launch.mjs';

const windows = process.platform === 'win32';
const ci = Boolean(process.env.CI) && windows;

/**
 * Win32 함수를 `$native`로, 앱의 창을 `$window`로 쓴다. MainWindowHandle은 앱의 창이 최소화됐거나 아직 숨어 있으면
 * tao가 이벤트를 받으려고 만든 창을 준다. 그래서 창의 클래스로 찾는다.
 */
const inWindow = (script, env) =>
  powershell(
    `$ErrorActionPreference = 'Stop'
    $native = Add-Type -Name Native -Namespace Moon -PassThru -MemberDefinition '
      [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
      [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
      [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
      public static IntPtr Find(int process) {
        IntPtr window = IntPtr.Zero;
        while ((window = FindWindowEx(IntPtr.Zero, window, "Tauri Window", null)) != IntPtr.Zero) {
          int owner;
          GetWindowThreadProcessId(window, out owner);
          if (owner == process) break;
        }
        return window;
      }
      [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
      [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
      [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr window);
      [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
      [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
      [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool repaint);
      [DllImport("user32.dll", SetLastError = true)] public static extern bool SystemParametersInfo(uint action, uint param, IntPtr value, uint flags);
      [DllImport("user32.dll", EntryPoint = "SystemParametersInfo", SetLastError = true)] public static extern bool GetSystemParameter(uint action, uint param, out int value, uint flags);' | Where-Object Name -eq 'Native'
    $window = $native::Find([int](Get-Process moon-page -ErrorAction SilentlyContinue).Id)
    ${script}`,
    env,
  );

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

describe('실제 앱의 창 상태 기억', { skip: !windows }, () => {
  let dataDir;
  let app;
  beforeEach(() => {
    dataDir = makeDataDir();
  });
  afterEach(async () => {
    await app?.close().catch(() => {});
    app = undefined;
    removeDataDir(dataDir);
  });

  const start = async () => {
    app = await launchApp(dataDir);
    await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
    return waitForWindow(({ rect }) => rect[2] > rect[0], '창이 보이지 않는다');
  };
  /** 제목 표시줄의 닫기를 누른 것처럼 닫는다. */
  const close = async () => {
    inWindow('$null = $native::PostMessage($window, 0x0010, 0, 0)'); // WM_CLOSE
    await waitForNoApp();
    await app.close().catch(() => {});
    app = undefined;
  };
  const move = async () => {
    inWindow('$null = $native::MoveWindow($window, 40, 30, 880, 650, $true)');
    return waitForWindow(({ rect }) => rect[0] === 40, '창을 옮기지 못했다');
  };
  const show = (command) => inWindow(`$null = $native::ShowWindow($window, ${command})`);
  const [RESTORE, MAXIMIZE, MINIMIZE] = [9, 3, 6];
  /** 바뀐 창을 앱이 저장할 때까지 기다린다. 0.3초 가만히 있으면 저장한다. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1_500));
  /** 앱이 꺼진 동안 저장된 창 상태를 읽거나 바꾼다. */
  const stored = (value) => {
    const db = new DatabaseSync(join(dataDir, 'library.db'));
    try {
      if (value !== undefined) {
        db.prepare(`INSERT OR REPLACE INTO setting (key, value) VALUES ('window.state', ?)`).run(
          value,
        );
      }
      return db.prepare(`SELECT value FROM setting WHERE key = 'window.state'`).get()?.value;
    } finally {
      db.close();
    }
  };

  test('옮기고 닫았다 켜면 같은 자리와 크기이고, 키보드 초점이 화면에 있다', async () => {
    await start();
    const moved = await move();
    await close();
    const opened = await start();
    assert.deepEqual(opened, moved);
    await app.driver.wait(
      () => app.driver.executeScript('return document.hasFocus()'),
      15_000,
      '화면이 초점을 받지 못했다',
    );
    // 건드리지 않고 닫으면 저장된 값이 그대로다.
    await close();
    const before = stored();
    await start();
    await close();
    assert.equal(stored(), before);
  });

  test('최대화한 채 닫으면 최대화로 뜨고, 풀면 그 앞의 창이다', async () => {
    await start();
    const normal = await move();
    await settle();
    show(MAXIMIZE);
    const maximized = await waitForWindow((now) => now.maximized, '최대화하지 못했다');
    await close();
    assert.deepEqual(await start(), maximized);
    show(RESTORE);
    await waitForWindow(({ rect }) => rect.join() === normal.rect.join(), '앞의 크기가 아니다');
  });

  test('전체 화면이나 최소화로 닫으면 그 앞의 창으로 뜬다', async () => {
    await start();
    const normal = await move();
    await settle();
    await app.driver.actions().sendKeys(Key.F11).perform();
    await waitForWindow(({ fullscreen }) => fullscreen, '전체 화면이 되지 않았다');
    await settle();
    await close();
    assert.deepEqual(await start(), normal);

    show(MINIMIZE);
    await waitForWindow(({ rect }) => rect[0] < -10_000, '최소화하지 못했다');
    await settle();
    await close();
    assert.deepEqual(await start(), normal);
  });

  test('갑자기 끝나도 마지막 창을 기억한다', async () => {
    await start();
    const moved = await move();
    await settle();
    powershell('Stop-Process -Name moon-page -Force');
    await waitForNoApp();
    await app.close().catch(() => {});
    assert.deepEqual(await start(), moved);
  });

  test('저장한 자리가 화면 밖이면 화면 안에, 값이 깨졌으면 기본 크기로 뜬다', async () => {
    const first = await start();
    await close();
    const state = { x: -20_000, y: 300, width: 860, height: 610, maximized: false };
    stored(JSON.stringify(state));
    const { rect } = await start();
    const [l, t, r, b] = rect;
    assert.ok(l >= 0 && t >= 0, `화면 안이 아니다: ${rect}`);
    assert.ok(r - l < first.rect[2] - first.rect[0] && b > t, `크기가 다르다: ${rect}`);
    await close();
    // 옮겨서 띄운 것은 사용자가 바꾼 것이 아니다. 모니터를 다시 꽂으면 저장한 자리로 돌아가야 한다.
    assert.deepEqual(JSON.parse(stored()), state);

    stored('{"x":');
    const opened = await start();
    const size = ([left, top, right, bottom]) => [right - left, bottom - top];
    assert.deepEqual(size(opened.rect), size(first.rect));
    const log = readFileSync(join(dataDir, 'logs', 'moon-page.log'), 'utf8');
    assert.match(log, /깨진 설정 값이라 쓰지 않는다: window\.state/);
  });

  test('처음 보일 때부터 저장한 창이고 보이기까지 오래 걸리지 않는다', async () => {
    await start();
    const { rect } = await move();
    await close();
    // 창이 보이는 순간의 자리와, 프로세스가 생긴 뒤 걸린 시간을 잰다.
    const seen = inWindow(
      `$rect = New-Object 'Moon.Native+Rect'
      $clock = [Diagnostics.Stopwatch]::StartNew()
      $app = Start-Process $env:MOON_PAGE_APP -PassThru
      while ($clock.ElapsedMilliseconds -lt 15000) {
        $window = $native::Find($app.Id)
        if ($native::IsWindowVisible($window)) { break }
      }
      $at = $clock.ElapsedMilliseconds
      $null = $native::GetWindowRect($window, [ref]$rect)
      Start-Sleep -Milliseconds 1500
      $null = $native::PostMessage($window, 0x0010, 0, 0)
      ($rect.L, $rect.T, $rect.R, $rect.B, $at) -join ' '`,
      { MOON_PAGE_APP: application, MOON_PAGE_DATA_DIR: dataDir },
    )
      .split(' ')
      .map(Number);
    await waitForNoApp();
    console.log(`창이 보이기까지 ${seen[4]}ms`);
    assert.deepEqual(seen.slice(0, 4), rect);
    assert.ok(seen[4] < 10_000, `${seen[4]}ms`);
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
