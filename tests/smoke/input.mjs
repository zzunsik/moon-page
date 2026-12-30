// 실제 키보드와 마우스처럼 Windows에 입력을 넣는다(#66). WebDriver의 키는 웹뷰에 바로 가서 Windows의
// 입력기와 웹뷰가 스스로 쓰는 단축키(F1, Ctrl++)를 거치지 않는다. 맨 앞의 창이 받으므로 CI에서만 쓴다.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const native = `
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class Device {
  [StructLayout(LayoutKind.Explicit, Size = 40)]
  struct Input {
    [FieldOffset(0)] public int type;
    [FieldOffset(8)] public int x;
    [FieldOffset(12)] public int y;
    [FieldOffset(16)] public int wheel;
    [FieldOffset(20)] public uint mouseFlags;
    [FieldOffset(8)] public ushort key;
    [FieldOffset(10)] public ushort scan;
    [FieldOffset(12)] public uint keyFlags;
  }
  [StructLayout(LayoutKind.Sequential)] struct Point { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref Point point);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool repaint);
  [DllImport("user32.dll")]
  static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr answer);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);

  // 화면 배율과 상관없이 픽셀로 센다.
  public static void Start() { SetThreadDpiAwarenessContext(new IntPtr(-4)); timeBeginPeriod(1); }

  static IntPtr App() {
    IntPtr window = IntPtr.Zero;
    while ((window = FindWindowEx(IntPtr.Zero, window, "Tauri Window", null)) != IntPtr.Zero)
      if (IsWindowVisible(window)) return window;
    throw new Exception("앱의 창이 없다");
  }
  /** 맨 앞에 있는 창의 프로세스와 클래스. */
  public static string Foreground() {
    IntPtr window = GetForegroundWindow();
    var name = new StringBuilder(200);
    GetClassName(window, name, 200);
    int process;
    GetWindowThreadProcessId(window, out process);
    return (process == 0 ? "" : Process.GetProcessById(process).ProcessName) + " " + name;
  }
  /** 앱의 창을 맨 앞으로 가져온다. */
  public static string Front() {
    IntPtr window = App();
    for (int i = 0; i < 50 && GetForegroundWindow() != window; i++) {
      // 시작 메뉴와 검색 창은 떠 있는 동안 앞자리를 내주지 않는다.
      if (Foreground().StartsWith("SearchHost ") || Foreground().StartsWith("StartMenuExperienceHost ")) { Key(27, false); Key(27, true); Thread.Sleep(300); }
      Key(0xE8, false); Key(0xE8, true); // 뜻이 없는 키. 방금 입력한 프로세스여야 앞의 창을 바꿀 수 있다
      SetForegroundWindow(window);
      Thread.Sleep(100);
    }
    return Foreground();
  }
  /** 테두리와 제목 표시줄을 뺀 창의 왼쪽, 위, 오른쪽, 아래(픽셀)와 최대화했는지(1이나 0). */
  public static string Client() {
    IntPtr window = App();
    var point = new Point();
    Rect rect;
    ClientToScreen(window, ref point);
    GetClientRect(window, out rect);
    return point.x + " " + point.y + " " + (point.x + rect.R) + " " + (point.y + rect.B) + " " + (IsZoomed(window) ? 1 : 0);
  }

  /** 창의 왼쪽, 위, 오른쪽, 아래(픽셀). */
  public static string Place() {
    Rect rect;
    GetWindowRect(App(), out rect);
    return rect.L + " " + rect.T + " " + rect.R + " " + rect.B;
  }
  public static void Put(int x, int y, int width, int height) { MoveWindow(App(), x, y, width, height, true); }
  /** 최대화를 푼다. */
  public static void Restore() { ShowWindow(App(), 9); } // SW_RESTORE
  /** 제목 표시줄의 닫기를 누른 것처럼 닫는다. */
  public static void Close() { PostMessage(App(), 0x10, IntPtr.Zero, IntPtr.Zero); }
  /** Windows를 끝낼 때처럼 앱의 모든 창에 WM_QUERYENDSESSION과 WM_ENDSESSION을 보낸다. */
  public static string EndSession() {
    int app, owner;
    GetWindowThreadProcessId(App(), out app);
    var windows = new System.Collections.Generic.List<IntPtr>();
    IntPtr window = IntPtr.Zero;
    while ((window = FindWindowEx(IntPtr.Zero, window, null, null)) != IntPtr.Zero) {
      GetWindowThreadProcessId(window, out owner);
      if (owner == app) windows.Add(window);
    }
    IntPtr answer;
    foreach (var each in windows) {
      SendMessageTimeout(each, 0x11, IntPtr.Zero, IntPtr.Zero, 0, 5000, out answer);
      if (answer == IntPtr.Zero) return "refused";
    }
    foreach (var each in windows) SendMessageTimeout(each, 0x16, new IntPtr(1), IntPtr.Zero, 0, 5000, out answer);
    return windows.Count.ToString();
  }

  [StructLayout(LayoutKind.Sequential)]
  struct Gui { public int size, flags; public IntPtr active, focus, capture, menu, move, caret; public Rect rect; }
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Gui info);
  [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadKeyboardLayout(string id, uint flags);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  /** 초점이 있는 창의 자판을 한국어로 바꾸고 그 창의 자판 언어를 돌려준다. */
  public static string Korean() {
    var info = new Gui();
    info.size = Marshal.SizeOf(info);
    GetGUIThreadInfo(0, ref info);
    PostMessage(info.focus, 0x50, IntPtr.Zero, LoadKeyboardLayout("00000412", 0)); // WM_INPUTLANGCHANGEREQUEST
    Thread.Sleep(500);
    int owner;
    uint thread = GetWindowThreadProcessId(info.focus, out owner);
    return GetKeyboardLayout(thread).ToInt64().ToString("X") + " " + Process.GetProcessById(owner).ProcessName;
  }

  static void Send(Input input) {
    if (SendInput(1, new[] { input }, Marshal.SizeOf(typeof(Input))) != 1) throw new Exception("입력이 막혔다");
  }
  static void Key(ushort key, bool up) {
    var input = new Input { type = 1 };
    input.key = key;
    input.scan = (ushort)MapVirtualKey(key, 0);
    // PageUp부터 Down까지는 숫자판에도 있어, 따로 있는 키라는 표시를 붙인다.
    input.keyFlags = (up ? 2u : 0u) | (key >= 33 && key <= 40 ? 1u : 0u);
    Send(input);
  }
  /** 차례로 누르고 거꾸로 뗀다. hold(ms) 동안은 마지막 키가 실제 자판처럼 되풀이된다. */
  public static void Press(ushort[] keys, int hold) {
    foreach (var key in keys) { Key(key, false); Thread.Sleep(10); }
    if (hold > 0) {
      var clock = Stopwatch.StartNew();
      Thread.Sleep(Math.Min(hold, 250));
      while (clock.ElapsedMilliseconds < hold) { Key(keys[keys.Length - 1], false); Thread.Sleep(33); }
    }
    Array.Reverse(keys);
    foreach (var key in keys) { Key(key, true); Thread.Sleep(10); }
  }

  static void MoveTo(double x, double y) {
    var input = new Input();
    // 화면 전체를 0~65535로 나눈 자리다.
    input.x = (int)Math.Ceiling(x * 65536 / GetSystemMetrics(0));
    input.y = (int)Math.Ceiling(y * 65536 / GetSystemMetrics(1));
    input.mouseFlags = 0x8001; // MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE
    Send(input);
  }
  /** 마우스의 왼쪽 단추를 누르거나 뗀다. */
  public static void Button(bool up) {
    var input = new Input();
    input.mouseFlags = up ? 4u : 2u; // MOUSEEVENTF_LEFTUP, MOUSEEVENTF_LEFTDOWN
    Send(input);
  }
  /** 두 점 사이를 1초에 speed 픽셀로 옮긴다. 보통 마우스처럼 8ms마다 자리를 알린다. */
  public static void Move(double x0, double y0, double x1, double y1, double speed) {
    double length = Math.Sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0));
    MoveTo(x0, y0);
    Thread.Sleep(50);
    var clock = Stopwatch.StartNew();
    for (int step = 1; ; step++) {
      while (clock.Elapsed.TotalMilliseconds < step * 8) { }
      double part = Math.Min(1, speed * step * 0.008 / length);
      MoveTo(x0 + (x1 - x0) * part, y0 + (y1 - y0) * part);
      if (part == 1) return;
    }
  }
  /** 화면의 (x, y)로 포인터를 옮겨 휠을 delta만큼 굴린다. 한 칸은 120이고 음수가 아래쪽이다. control이면 Ctrl을 누른 채 굴린다. */
  public static void Roll(double x, double y, int delta, bool control) {
    MoveTo(x, y);
    Thread.Sleep(100);
    var input = new Input();
    input.wheel = delta;
    input.mouseFlags = 0x800; // MOUSEEVENTF_WHEEL
    if (control) { Key(17, false); Thread.Sleep(50); }
    try { Send(input); }
    finally { if (control) { Thread.Sleep(200); Key(17, true); } }
  }
}`;

/** 표기와 Windows의 가상 키 번호. 글자와 숫자는 그 글자의 번호다. */
const keys = {
  ...{ Shift: 16, Control: 17, Alt: 18, Enter: 13, Escape: 27, Space: 32, Tab: 9 },
  ...{ PageUp: 33, PageDown: 34, End: 35, Home: 36, Left: 37, Up: 38, Right: 39, Down: 40 },
  ...{
    Backspace: 8,
    Numpad0: 96,
    Numpad1: 97,
    NumpadAdd: 107,
    NumpadSubtract: 109,
    F1: 112,
    F2: 113,
    F3: 114,
    F4: 115,
    F5: 116,
    F6: 117,
    F7: 118,
    F8: 119,
    F9: 120,
    F11: 122,
    F12: 123,
  },
  ...{ Comma: 188, Equal: 187, Minus: 189, Hangul: 21, Hanja: 25 },
};
const codes = (combo) =>
  combo.split('+').map((name) => keys[name] ?? name.toUpperCase().charCodeAt(0));

/** PowerShell 하나를 띄워 두고 입력을 넣는다. 누를 때마다 새로 띄우면 한 번에 1초가 걸린다. */
export function openInput() {
  const dir = mkdtempSync(join(tmpdir(), 'moon-page-input-'));
  const path = join(dir, 'input.ps1');
  // BOM이 없으면 옛 PowerShell이 한글을 깨뜨려 읽는다.
  writeFileSync(
    path,
    `\ufeff$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
${native}
'@
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try { '=' + ((Invoke-Expression $line) -join ' ') } catch { "!$($_.Exception.InnerException.Message) $_" }
}`,
  );
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path];
  const shell = spawn('powershell', args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: shell.stdout })[Symbol.asyncIterator]();
  const exited = new Promise((resolve) => shell.once('exit', resolve));
  const call = async (expression) => {
    shell.stdin.write(`[Device]::Start(); ${expression}\n`);
    const { value, done } = await lines.next();
    if (done) throw new Error('입력을 넣는 PowerShell이 끝났습니다.');
    if (value.startsWith('!')) throw new Error(`${value.slice(1)}: ${expression}`);
    return value.slice(1);
  };
  return {
    /** PowerShell 식을 돌려 결과를 한 줄로 받는다. */
    call,
    async front() {
      const window = await call('[Device]::Front()');
      if (!window.startsWith('moon-page '))
        throw new Error(`앱이 맨 앞에 오지 않았습니다: ${window}`);
    },
    foreground: () => call('[Device]::Foreground()'),
    /** 테두리와 제목 표시줄을 뺀 창의 자리(화면의 px), 최대화했는지, 테두리를 포함한 창의 자리(`outer`). */
    async place() {
      const both = (await call('[Device]::Client(); [Device]::Place()')).split(' ').map(Number);
      const [left, top, right, bottom, zoomed, ...outer] = both;
      return { left, top, right, bottom, maximized: zoomed === 1, outer };
    },
    /** 창을 옮기라고만 한다. 옮겨졌는지는 `putWindow`(place.mjs)가 본다. */
    put: (x, y, width, height) => call(`[Device]::Put(${[x, y, width, height].join()})`),
    /** 최대화를 풀라고만 한다. */
    restore: () => call('[Device]::Restore()'),
    /** `Control+Shift+b`처럼 적은 키를 누른다. `hold`(ms)만큼 누르고 있을 수 있다. */
    press: (combo, { hold = 0 } = {}) =>
      call(`[Device]::Press(@(${codes(combo).join()}), ${hold})`),
    /** 자판의 글자를 차례로 누른다. 한글 상태에서는 두벌식이다. */
    async type(letters) {
      for (const letter of letters) await call(`[Device]::Press(@(${codes(letter).join()}), 0)`);
    },
    /** 화면의 픽셀 `from`에서 `to`까지 1초에 `speed` 픽셀로 옮긴다. */
    move: (from, to, speed = 1_500) => call(`[Device]::Move(${[...from, ...to, speed].join()})`),
    /** `from`에서 왼쪽 단추를 누른 채 `to`까지 옮기고 놓는다. */
    async drag(from, to, speed = 1_500) {
      await call(`[Device]::Move(${[...from, ...from.map((px) => px + 1), speed].join()})`);
      await call('[Device]::Button($false)');
      try {
        await call(`[Device]::Move(${[...from, ...to, speed].join()})`);
      } finally {
        await call('[Device]::Button($true)');
      }
    },
    /** 화면의 픽셀 `at`에서 휠을 굴린다. 한 칸은 120이고 음수가 아래쪽이다. `control`이면 Ctrl을 누른 채 굴린다. */
    roll: (at, delta, { control = false } = {}) =>
      call(`[Device]::Roll(${[...at, delta, control ? '$true' : '$false'].join()})`),
    async close() {
      shell.stdin.end();
      await exited;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
