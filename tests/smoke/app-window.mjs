// 앱의 창을 Win32 함수로 읽고 바꾼다. Windows에서만 쓴다.

import { powershell } from './connections.mjs';

/**
 * Win32 함수를 `$native`로, 앱의 창을 `$window`로 쓴다. MainWindowHandle은 앱의 창이 최소화됐거나 아직 숨어 있으면
 * tao가 이벤트를 받으려고 만든 창을 준다. 그래서 창의 클래스로 찾는다.
 */
export const inWindow = (script, env) =>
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
      [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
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
