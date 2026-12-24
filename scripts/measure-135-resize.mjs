// 임시: OS를 따르는 앱을 켠 뒤 Windows의 밝기를 바꾸고(칠한 색과 화면의 색이 달라진다) 창을 키우며 가장자리의 색을 잰다.
// 되돌리는 커밋으로 지운다.
import { powershell } from '../tests/smoke/connections.mjs';
import { makeDataDir, removeDataDir, waitForNoApp } from '../tests/smoke/launch.mjs';

const source = `
using System; using System.Collections.Generic; using System.Diagnostics; using System.Drawing; using System.Linq;
using System.Runtime.InteropServices; using System.Threading; using Microsoft.Win32;
public static class Resizing {
  [StructLayout(LayoutKind.Sequential)] struct R { public int L, T, Rr, B; }
  [StructLayout(LayoutKind.Sequential)] struct P { public int X, Y; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string name, string title);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr w, out R r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr w, ref P p);
  [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr w, int x, int y, int width, int height, bool repaint);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr w, uint m, IntPtr a, IntPtr b);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr w, uint m, IntPtr a, string b, uint f, uint t, out IntPtr r);
  static void Os(int light) {
    Registry.SetValue(@"HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "AppsUseLightTheme", light);
    IntPtr r; SendMessageTimeout((IntPtr)0xffff, 0x1A, IntPtr.Zero, "ImmersiveColorSet", 2, 1000, out r);
  }
  public static string Run(string file, int light) {
    Os(light);
    Process app = Process.Start(new ProcessStartInfo(file) { UseShellExecute = false, CreateNoWindow = true });
    IntPtr w = IntPtr.Zero;
    while (!IsWindowVisible(w = FindWindow("Tauri Window", "Moon Page"))) Thread.Sleep(5);
    Thread.Sleep(1500);
    Os(1 - light);
    Thread.Sleep(1500);
    Dictionary<string, int> seen = new Dictionary<string, int>();
    int shots = 0;
    for (int round = 0; round < 12; round++) {
      MoveWindow(w, 10, 10, 820, 620, true);
      Thread.Sleep(250);
      Stopwatch clock = Stopwatch.StartNew();
      for (int step = 1; step <= 4; step++) {
        MoveWindow(w, 10, 10, 820 + step * 35, 620 + step * 25, true);
        for (int i = 0; i < 4; i++) {
          R c; P at = new P(); GetClientRect(w, out c); ClientToScreen(w, ref at);
          using (Bitmap shot = new Bitmap(6, c.B)) using (Graphics g = Graphics.FromImage(shot)) {
            g.CopyFromScreen(at.X + c.Rr - 8, at.Y, 0, 0, shot.Size);
            shots++;
            foreach (string color in Enumerable.Range(0, c.B / 10).Select(y => shot.GetPixel(3, y * 10).ToArgb().ToString("x8").Substring(2)).Distinct()) {
              int n; seen.TryGetValue(color, out n); seen[color] = n + 1;
            }
          }
        }
      }
    }
    PostMessage(w, 0x10, IntPtr.Zero, IntPtr.Zero);
    if (!app.WaitForExit(15000)) app.Kill();
    return "shots=" + shots + " " + String.Join(" ", seen.OrderByDescending(e => e.Value).Select(e => "#" + e.Key + ":" + e.Value));
  }
}`;
for (const [code, app] of [
  ['before', process.argv[2]],
  ['after', process.argv[3]],
]) {
  for (const light of [0, 1]) {
    const dir = makeDataDir();
    const seen = powershell(
      `$ErrorActionPreference = 'Stop'
      Add-Type -TypeDefinition $env:SOURCE -ReferencedAssemblies System.Drawing
      [Resizing]::Run($env:APP, ${light})`,
      { SOURCE: source, APP: app, MOON_PAGE_DATA_DIR: dir },
    );
    console.log(`resize ${code} start=${light ? 'light' : 'dark'} ${seen}`);
    await waitForNoApp();
    removeDataDir(dir);
  }
}
