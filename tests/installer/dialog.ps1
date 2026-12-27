# 설치 화면을 UI Automation으로 읽고 누른다. 결과는 JSON 한 줄이다(installer.test.mjs의 `dialog`).
#   -Text   이 정규식에 맞는 글이 든 대화 상자를 기다린다
#   -Press  누를 것. "#1"이면 컨트롤 번호, 아니면 이름이다(& 기호는 빼고 견준다)
#   -Enter  누르는 대신 창에 Enter 키를 보낸다. 마지막 화면의 "마침"은 UI Automation으로 눌리지 않는다
#   -Close  누르는 대신 창을 닫는다(오른쪽 위의 X와 같다)
#   -Question  확인과 취소로 묻는 창만 본다. 설치 화면은 안에 대화 상자가 하나 더 있다
# Windows PowerShell은 BOM이 있어야 이 파일의 한글을 읽는다.
param(
  [string]$Text = '.',
  [string]$Press,
  [switch]$Enter,
  [switch]$Close,
  [switch]$Question,
  [int]$Timeout = 20
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
# .NET의 UI Automation은 이 화면의 단추를 Pane으로만 본다. Windows에 든 COM 쪽을 바로 쓴다.
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
[ComImport, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAutomation { void a(); void b(); void c(); IElement ElementFromHandle(IntPtr w); }
[ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IElement {
  void SetFocus(); void b(); void c(); void d(); void e(); void f(); void g();
  [return: MarshalAs(UnmanagedType.Struct)] object GetCurrentPropertyValue(int id);
  void i(); void j(); void k(); void l(); void m();
  [return: MarshalAs(UnmanagedType.IUnknown)] object GetCurrentPattern(int id);
}
[ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IInvoke { void Invoke(); }
[ComImport, Guid("a8efa66a-0fda-421a-9194-38021f3578ea"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISelect { void Select(); }
[ComImport, Guid("94cf8058-9b8d-4ab9-8bfd-4cd0a33c8c70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IToggle { void Toggle(); }
[ComImport, Guid("ff48dba4-60ef-4201-aa87-54103eef594e")] class Automation { }
public class Control {
  public IntPtr handle; public int id; public string kind; public string name; public bool enabled;
  public bool focused; public string state; public string value;
}
public static class Win {
  static readonly IAutomation automation = (IAutomation)new Automation();
  static readonly Dictionary<int, string> kinds = new Dictionary<int, string> {
    { 50000, "Button" }, { 50002, "CheckBox" }, { 50004, "Edit" }, { 50006, "Image" }, { 50008, "List" },
    { 50012, "ProgressBar" }, { 50013, "RadioButton" }, { 50020, "Text" }, { 50026, "Group" },
    { 50032, "Window" }, { 50033, "Pane" } };
  static object Property(IElement e, int id) { return e.GetCurrentPropertyValue(id); }
  public static string Name(IntPtr w) { return Property(automation.ElementFromHandle(w), 30005) as string ?? ""; }
  public static Control Read(IntPtr w) {
    var e = automation.ElementFromHandle(w);
    int type = (int)Property(e, 30003);
    string kind; if (!kinds.TryGetValue(type, out kind)) kind = type.ToString();
    var c = new Control { handle = w, id = GetDlgCtrlID(w), kind = kind, name = Name(w).Replace("&", ""),
      enabled = (bool)Property(e, 30010), focused = (bool)Property(e, 30008) };
    if (kind == "CheckBox") c.state = (int)Property(e, 30086) == 1 ? "On" : "Off";
    if (kind == "RadioButton") c.state = (bool)Property(e, 30079) ? "On" : "Off";
    if (kind == "Edit") c.value = Property(e, 30045) as string;
    return c;
  }
  public static void Press(Control c) {
    var e = automation.ElementFromHandle(c.handle);
    if (c.kind == "CheckBox") ((IToggle)e.GetCurrentPattern(10015)).Toggle();
    else if (c.kind == "RadioButton") ((ISelect)e.GetCurrentPattern(10010)).Select();
    else ((IInvoke)e.GetCurrentPattern(10000)).Invoke();
  }
  delegate bool EnumProc(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr w);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr w, uint message, IntPtr a, IntPtr b);
  public static string Class(IntPtr w) { var s = new StringBuilder(256); GetClassName(w, s, 256); return s.ToString(); }
  public static List<IntPtr> Dialogs() {
    var found = new List<IntPtr>();
    EnumWindows((w, l) => { if (IsWindowVisible(w) && Class(w) == "#32770") found.Add(w); return true; }, IntPtr.Zero);
    return found;
  }
  public static List<IntPtr> Children(IntPtr parent) {
    var found = new List<IntPtr>();
    EnumChildWindows(parent, (w, l) => { if (IsWindowVisible(w)) found.Add(w); return true; }, IntPtr.Zero);
    return found;
  }
}
"@

function Test-Target($control) {
  if ($Press.StartsWith('#')) { return $control.id -eq [int]$Press.Substring(1) }
  $control.name -eq $Press
}

$deadline = (Get-Date).AddSeconds($Timeout)
$seen = @()
$last = @{}
while ($true) {
  $seen = @()
  foreach ($window in [Win]::Dialogs()) {
    try {
      $controls = @([Win]::Children($window) | ForEach-Object { [Win]::Read($_) })
      $title = [Win]::Name($window)
      $inner = @($controls | Where-Object { [Win]::Class($_.handle) -eq '#32770' })
    } catch { continue } # 읽는 사이에 닫힌 창
    $ids = @($controls | Where-Object { $_.kind -eq 'Button' } | ForEach-Object { $_.id } | Sort-Object) -join ','
    if ($Question -and ($inner -or $ids -ne '1,2')) { $seen += $title; continue }
    $all = (@($title) + @($controls | ForEach-Object { $_.name })) -join "`n"
    $seen += $all
    if ($all -notmatch $Text) { continue }
    # 화면을 만드는 도중이면 빠진 것이 있다. 두 번 이어서 같을 때까지 기다린다.
    $now = $all + ($controls | ForEach-Object { "$($_.enabled)$($_.state)$($_.value)" })
    if ($last["$window"] -ne $now) { $last["$window"] = $now; continue }
    $target = $null
    if ($Press) {
      $target = $controls | Where-Object { (Test-Target $_) -and $_.enabled -and $_.kind -ne 'Pane' } | Select-Object -First 1
      if (-not $target) { continue }
    }
    $processId = 0
    $null = [Win]::GetWindowThreadProcessId($window, [ref]$processId)
    $process = (Get-Process -Id $processId -ErrorAction SilentlyContinue).ProcessName
    $null = [Win]::SetForegroundWindow($window)
    if ($Enter) { Start-Sleep -Milliseconds 400 }
    if ($target) {
      if ($Enter) { [Windows.Forms.SendKeys]::SendWait('{ENTER}') } else { [Win]::Press($target) }
    }
    if ($Close) { $null = [Win]::PostMessage($window, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) } # WM_CLOSE
    ConvertTo-Json -Compress -Depth 4 ([pscustomobject]@{
      title = $title; process = $process
      controls = @($controls | Select-Object id, kind, name, enabled, focused, state)
    })
    exit 0
  }
  if ((Get-Date) -gt $deadline) {
    [Console]::Error.WriteLine("no dialog: $Text / $Press. seen: " + ($seen -join "`n---`n"))
    exit 1
  }
  Start-Sleep -Milliseconds 250
}
