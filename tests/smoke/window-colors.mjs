// 앱을 켜고, 창이 보이는 순간부터 그 자리의 화면 색을 몇 ms마다 잰다(#135). Windows에서만 쓴다.

import { powershell } from './connections.mjs';

// PowerShell 5.1의 C# 5로 컴파일한다.
const watcher = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public static class WindowColors {
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct BitmapInfo {
    public int Size, Width, Height; public short Planes, Bits;
    public int Compression, ImageSize, XPixels, YPixels, Used, Important;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref Point point);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr above, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr window);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BitmapInfo info, uint usage, out IntPtr bits, IntPtr section, uint offset);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr item);
  [DllImport("gdi32.dll", SetLastError = true)] static extern bool BitBlt(IntPtr to, int x, int y, int width, int height, IntPtr from, int fromX, int fromY, uint operation);
  [DllImport("gdi32.dll")] static extern bool GdiFlush();
  [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);

  static IntPtr Find(int process) {
    IntPtr window = IntPtr.Zero;
    while ((window = FindWindowEx(IntPtr.Zero, window, "Tauri Window", null)) != IntPtr.Zero) {
      int owner;
      GetWindowThreadProcessId(window, out owner);
      if (owner == process) break;
    }
    return window;
  }

  // 앱 뒤에 까는 창의 색. 앱의 창이 보인다고 한 뒤에도 화면에 그려지기까지 몇 프레임이 걸리고, 그동안 뒤가 보인다.
  const string Behind = "[\\"#ff00ff\\",100]";
  // 그려지기를 기다리는 상한(ms). CI에서는 길어야 143ms였다. 러너가 멎다시피 해도 기다리되 시험이 멈추지는 않게 한다(#163).
  const int DrawLimit = 15000;

  public static string Watch(string file, int length, bool killWebview, byte key) {
    SetProcessDPIAware();
    timeBeginPeriod(1);
    Form behind = new Form {
      BackColor = System.Drawing.Color.Fuchsia, FormBorderStyle = FormBorderStyle.None, ShowInTaskbar = false,
      StartPosition = FormStartPosition.Manual, Bounds = Screen.PrimaryScreen.Bounds, TopMost = true
    };
    behind.Show();
    behind.TopMost = false; // 다른 창들보다는 위에 남는다
    Application.DoEvents();
    Stopwatch clock = Stopwatch.StartNew();
    // 디버그 빌드의 콘솔 창이 앱을 가리지 않게 한다.
    Process app = Process.Start(new ProcessStartInfo(file) { UseShellExecute = false, CreateNoWindow = true });
    try { return Watch(app, clock, length, killWebview, key); }
    // 앱이 남으면 이 프로세스의 출력을 쥐고 있어 부른 쪽이 끝나지 않는다.
    finally { if (!app.HasExited) app.Kill(); }
  }

  static string Watch(Process app, Stopwatch clock, int length, bool killWebview, byte key) {
    IntPtr window = IntPtr.Zero;
    while (window == IntPtr.Zero || !IsWindowVisible(window)) {
      // WebView2가 데이터 폴더를 처음 만들 때 러너의 디스크가 느리면 15초를 넘기도 한다(#145).
      if (clock.ElapsedMilliseconds > 60000 || app.HasExited) throw new Exception("창이 보이지 않았다");
      Thread.Sleep(1);
      window = Find(app.Id);
    }
    long shown = clock.ElapsedMilliseconds;
    // 앞의 앱이나 웹뷰가 끝나면 Windows가 러너의 콘솔을 앞으로 올리기도 한다. 다른 창이 가리지 않게 맨 위에 둔다.
    SetWindowPos(window, (IntPtr)(-1), 0, 0, 0, 0, 0x4013); // HWND_TOPMOST. 크기, 자리, 초점은 그대로고 기다리지 않는다
    if (killWebview) {
      foreach (Process each in Process.GetProcessesByName("msedgewebview2")) {
        try { each.Kill(); } catch (Exception) { } // 앞의 것과 함께 끝났다
      }
    }

    Rect client;
    Point at = new Point();
    GetClientRect(window, out client);
    ClientToScreen(window, ref at);
    int width = client.R, height = client.B;
    BitmapInfo info = new BitmapInfo { Size = 40, Width = width, Height = -height, Planes = 1, Bits = 32 };
    IntPtr screen = GetDC(IntPtr.Zero), memory = CreateCompatibleDC(screen), bits;
    SelectObject(memory, CreateDIBSection(memory, ref info, 0, out bits, IntPtr.Zero, 0));
    int[] row = new int[width];
    StringBuilder changes = new StringBuilder();
    string last = "";
    int frames = 0;
    long now, drawn = -1;
    // 그려진 때부터 센다. 그려지기까지 걸린 시간이 색을 재는 시간을 줄이지 않는다(#163).
    while ((now = clock.ElapsedMilliseconds - shown - Math.Max(drawn, 0)) < length || drawn < 0) {
      if (key != 0 && drawn >= 0 && now > length / 2) {
        keybd_event(key, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, 2, UIntPtr.Zero); // KEYEVENTF_KEYUP
        key = 0;
      }
      if (!BitBlt(memory, 0, 0, width, height, screen, at.X, at.Y, 0x00CC0020)) throw new Exception("화면을 읽지 못했다");
      GdiFlush();
      Dictionary<int, int> counts = new Dictionary<int, int>();
      int total = 0;
      for (int y = 3; y < height; y += 6) {
        Marshal.Copy(IntPtr.Add(bits, y * width * 4), row, 0, width);
        for (int x = 3; x < width; x += 6) {
          int color = row[x] & 0xffffff, count;
          counts.TryGetValue(color, out count);
          counts[color] = count + 1;
          total++;
        }
      }
      // 창의 1%보다 넓은 색을 넓은 것부터 적는다.
      string colors = String.Join(",", counts.Where(e => e.Value * 100 > total).OrderByDescending(e => e.Value)
        .Select(e => String.Format("[\\"#{0:x6}\\",{1}]", e.Key, e.Value * 100 / total)));
      if (drawn < 0) {
        if (colors == Behind) {
          if (now > DrawLimit || app.HasExited) throw new Exception(String.Format("창이 그려지지 않았다. 보인 뒤 {0}ms를 기다렸다", now));
          Application.DoEvents(); // 오래 답하지 않으면 Windows가 뒤에 깐 창을 다른 그림으로 바꿀 수 있다
          continue;
        }
        drawn = now;
        now = 0;
      }
      frames++;
      if (colors != last) {
        changes.Append(changes.Length > 0 ? "," : "").Append(String.Format("{{\\"at\\":{0},\\"colors\\":[{1}]}}", now, colors));
        last = colors;
      }
      Thread.Sleep(1);
    }
    bool visible = IsWindowVisible(window);
    Rect page;
    GetWindowRect(FindWindowEx(window, IntPtr.Zero, "WRY_WEBVIEW", null), out page);
    bool inPlace = page.L == at.X && page.T == at.Y && page.R - page.L == width && page.B - page.T == height;
    PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE
    if (!app.WaitForExit(15000)) throw new Exception("앱이 닫히지 않았다");
    return String.Format("{{\\"shown\\":{0},\\"drawn\\":{1},\\"visible\\":{2},\\"inPlace\\":{3},\\"width\\":{4},\\"frames\\":{5},\\"changes\\":[{6}]}}",
      shown, drawn, visible ? "true" : "false", inPlace ? "true" : "false", width, frames, changes);
  }
}`;

/**
 * 앱을 켜고 창이 화면에 그려진 뒤 `length`ms 동안 색을 재고 닫는다. 끝내 그려지지 않으면 오류를 던진다.
 *
 * `shown`은 프로세스를 만든 뒤 창이 보인다고 하기까지의 시간(ms), `drawn`은 그 뒤 창이 화면에 그려지기까지의
 * 시간(ms)이다. `frames`는 그려진 뒤에 잰 횟수, `width`는 테두리를 뺀 창의 너비(px), `inPlace`는 다 쟀을 때 웹뷰가
 * 창을 꽉 채웠는지다. `changes`에는 색이 바뀐 때마다 창이 그려진 뒤의 시각(ms)과 색(`[색, 넓이 %]`, 넓은 것부터)이
 * 있다. 창의 1%보다 좁은 색은 빠진다. 걸린 시간은 로그에도 남긴다.
 *
 * `killWebview`면 창이 보이자마자 이 PC의 WebView2 프로세스를 모두 끝낸다. 다른 앱의 것도 끝나므로 CI에서만 쓴다.
 * `key`를 주면 재는 시간의 절반이 지났을 때 그 가상 키를 한 번 누른다.
 */
export function watchColors(application, dataDir, length, { killWebview = false, key = 0 } = {}) {
  const watched = JSON.parse(
    powershell(
      `$ErrorActionPreference = 'Stop'
      Add-Type -TypeDefinition $env:MOON_PAGE_WATCHER -ReferencedAssemblies System.Windows.Forms, System.Drawing
      [WindowColors]::Watch($env:MOON_PAGE_APP, ${length}, $${killWebview}, ${key})`,
      { MOON_PAGE_WATCHER: watcher, MOON_PAGE_APP: application, MOON_PAGE_DATA_DIR: dataDir },
    ),
  );
  const { shown, drawn, frames } = watched;
  console.log(`창이 보이기까지 ${shown}ms, 그 뒤 그려지기까지 ${drawn}ms, 잰 횟수 ${frames}번`);
  return watched;
}
