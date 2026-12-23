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
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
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

  public static string Watch(string file, int length) {
    SetProcessDPIAware();
    timeBeginPeriod(1);
    Stopwatch clock = Stopwatch.StartNew();
    Process app = Process.Start(new ProcessStartInfo(file) { UseShellExecute = false });
    IntPtr window = IntPtr.Zero;
    while (window == IntPtr.Zero || !IsWindowVisible(window)) {
      if (clock.ElapsedMilliseconds > 15000 || app.HasExited) throw new Exception("창이 보이지 않았다");
      Thread.Sleep(1);
      window = Find(app.Id);
    }
    long shown = clock.ElapsedMilliseconds;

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
    long now;
    while ((now = clock.ElapsedMilliseconds - shown) < length) {
      if (!BitBlt(memory, 0, 0, width, height, screen, at.X, at.Y, 0x00CC0020)) throw new Exception("화면을 읽지 못했다");
      GdiFlush();
      frames++;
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
      if (colors != last) {
        changes.Append(changes.Length > 0 ? "," : "").Append(String.Format("{{\\"at\\":{0},\\"colors\\":[{1}]}}", now, colors));
        last = colors;
      }
      Thread.Sleep(1);
    }
    bool visible = IsWindowVisible(window);
    PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE
    if (!app.WaitForExit(15000)) throw new Exception("앱이 닫히지 않았다");
    return String.Format("{{\\"shown\\":{0},\\"visible\\":{1},\\"frames\\":{2},\\"changes\\":[{3}]}}", shown, visible ? "true" : "false", frames, changes);
  }
}`;

/**
 * 앱을 켜고 창이 보인 뒤 `length`ms 동안 색을 재고 닫는다.
 *
 * `shown`은 프로세스를 만든 뒤 창이 보이기까지의 시간(ms), `frames`는 잰 횟수다. `changes`에는 색이 바뀐 때마다
 * 창이 보인 뒤의 시각(ms)과 색(`[색, 넓이 %]`, 넓은 것부터)이 있다. 창의 1%보다 좁은 색은 빠진다.
 */
export const watchColors = (application, dataDir, length) =>
  JSON.parse(
    powershell(
      `$ErrorActionPreference = 'Stop'
      Add-Type -TypeDefinition $env:MOON_PAGE_WATCHER
      [WindowColors]::Watch($env:MOON_PAGE_APP, ${length})`,
      { MOON_PAGE_WATCHER: watcher, MOON_PAGE_APP: application, MOON_PAGE_DATA_DIR: dataDir },
    ),
  );
