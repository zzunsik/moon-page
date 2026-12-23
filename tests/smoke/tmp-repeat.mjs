// 임시(#44): "넘기고 1초 뒤 강제로 끝내도 그 쪽에서 다시 열린다"를 되풀이하고, 늦으면 그때의 상태를 남긴다.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { By } from 'selenium-webdriver';
import { powershell } from './connections.mjs';
import { launchApp, makeDataDir, waitForNoApp } from './launch.mjs';

const { APP_LABEL = '?', LOAD = '0', MINUTES = '8', OUT = 'tmp-out' } = process.env;
mkdirSync(OUT, { recursive: true });
const driverLog = process.env.TMP_DRIVER_LOG;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const started = Date.now();
const clock = () => new Date().toISOString();
const say = (line) => {
  console.log(line);
  appendFileSync(join(OUT, 'log.txt'), `${line}\n`);
};
const burners = Array.from({ length: Number(LOAD) }, () =>
  spawn(process.execPath, ['-e', 'for(;;);'], { stdio: 'ignore' }),
);

const system = `
$ErrorActionPreference = 'Continue'
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class W {
  delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, P p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  static string One(IntPtr h, string indent) { int pid; uint tid = GetWindowThreadProcessId(h, out pid); var s = new StringBuilder(200); GetClassName(h, s, 200);
    IntPtr r; bool answers = SendMessageTimeout(h, 0, IntPtr.Zero, IntPtr.Zero, 2, 2000, out r) != IntPtr.Zero;
    return indent + h + " pid=" + pid + " tid=" + tid + " " + s + " visible=" + IsWindowVisible(h) + " hung=" + IsHungAppWindow(h) + " answers=" + answers + (h == GetForegroundWindow() ? " FOREGROUND" : ""); }
  public static string[] All(int want) { var o = new List<string>(); EnumWindows((h, l) => { int pid; GetWindowThreadProcessId(h, out pid); if (pid == want) { o.Add(One(h, "")); EnumChildWindows(h, (c, m) => { o.Add(One(c, "  ")); return true; }, IntPtr.Zero); } return true; }, IntPtr.Zero); return o.ToArray(); }
}
'@
Get-Date -Format o
"cpu " + (Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average + "%"
"--- processes"
Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'moon-page|msedge|tauri-driver' } | Sort-Object CreationDate | ForEach-Object {
  $c = $_.CommandLine
  $type = if ($c -match '--type=([\\w-]+)') { $matches[1] } else { 'main' }
  $udf = if ($c -match '--user-data-dir="?([^" ]+)') { $matches[1] } else { '' }
  $port = if ($c -match '--remote-debugging-port=(\\d+)') { $matches[1] } else { '' }
  "{0} pid={1} ppid={2} {3:HH:mm:ss.fff} {4} port={5} udf={6}" -f $_.Name, $_.ProcessId, $_.ParentProcessId, $_.CreationDate, $type, $port, $udf
}
"--- windows"
$app = Get-Process moon-page -ErrorAction SilentlyContinue
if ($app) { [W]::All($app.Id); "--- threads"; $app.Threads | ForEach-Object { "{0} {1} {2} cpu={3}" -f $_.Id, $_.ThreadState, $_.WaitReason, $_.TotalProcessorTime.TotalMilliseconds } }
`;
const stacks = `
$app = Get-Process moon-page -ErrorAction SilentlyContinue
$cdb = 'C:\\Program Files (x86)\\Windows Kits\\10\\Debuggers\\x64\\cdb.exe'
if ($app -and (Test-Path $cdb)) { & $cdb -pv -p $app.Id -y 'srv*C:\\symbols*https://msdl.microsoft.com/download/symbols' -c '~*k 40;q' 2>&1 | Out-String -Width 240 } else { "cdb 없음" }
`;
const page = `
  const n = performance.getEntriesByType('navigation')[0];
  return JSON.stringify({
    url: location.href, title: document.title, ready: document.readyState, visible: document.visibilityState,
    focus: document.hasFocus(), origin: new Date(performance.timeOrigin).toISOString(), now: performance.now(),
    nav: n && { type: n.type, start: n.fetchStart, responseStart: n.responseStart, responseEnd: n.responseEnd, domInteractive: n.domInteractive, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd },
    resources: performance.getEntriesByType('resource').map((r) => [r.name, Math.round(r.startTime), Math.round(r.responseEnd), r.transferSize]),
    html: document.documentElement.outerHTML.slice(0, 1500),
  });`;
const tryTo = async (run) => {
  try {
    return await run();
  } catch (error) {
    return `오류: ${String(error).slice(0, 400)}`;
  }
};

async function snapshot(name, app, dataDir, deep) {
  const out = [`# ${name} ${clock()}`];
  const handles = await tryTo(() => app.driver.getAllWindowHandles());
  out.push(`handles ${JSON.stringify(handles)}`, `url ${await tryTo(() => app.driver.getCurrentUrl())}`);
  out.push(`page ${await tryTo(() => app.driver.executeScript(page))}`);
  out.push(await tryTo(() => powershell(system)));
  const log = join(dataDir, 'logs', 'moon-page.log');
  out.push('--- moon-page.log', existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(-40).join('\n') : '없음');
  if (deep) out.push('--- stacks', await tryTo(() => powershell(stacks)));
  writeFileSync(join(OUT, `${name}.txt`), out.join('\n'));
}

/** h1이 나올 때까지 걸린 시간. 5초와 15초에 상태를 남기고 60초까지 기다린다. */
async function untilHeading(app, name, dataDir) {
  const from = Date.now();
  let step = 0;
  for (;;) {
    const found = await app.driver.findElements(By.css('h1')).catch((error) => String(error));
    if (Array.isArray(found) && found.length > 0) return Date.now() - from;
    const spent = Date.now() - from;
    if (typeof found === 'string' && step === 0) say(`  ${name} ${spent}ms: ${found.slice(0, 300)}`);
    if (step === 0 && spent > 5_000) {
      step = 1;
      await snapshot(`${name}-5s`, app, dataDir, false);
    } else if (step === 1 && spent > 15_000) {
      step = 2;
      await snapshot(`${name}-15s`, app, dataDir, true);
    }
    if (spent > 60_000) return -1;
    await sleep(50);
  }
}

const launches = [];
const netLog = join(process.env.RUNNER_TEMP ?? '.', 'netlog.json');
const variants = (process.env.VARIANTS ?? '지금').split('|');
let keep = null;
/** 디버그 포트와 함께 시험할 인자를 정책으로 넘긴다. */
function setArguments(variant) {
  const value = `--remote-debugging-port=0 --log-net-log=${netLog} --net-log-capture-mode=Everything`;
  execFileSync('reg', ['add', 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', 'moon-page.exe', '/t', 'REG_SZ', '/d', value, '/f'], { stdio: 'ignore' });
}
/** 앞에서 띄운 앱의 기록. 앱이 끝나야 다 쓴다. */
function keepNetLog() {
  if (keep && existsSync(netLog)) copyFileSync(netLog, join(OUT, `${keep}-net.json`));
  keep = null;
}
async function launch(kind, i, dataDir) {
  keepNetLog();
  setArguments(kind);
  const folder = { C지정: 'C:\\tmp-udf', D지정: join(process.env.RUNNER_TEMP, 'tmp-udf') }[kind];
  if (folder) mkdirSync((process.env.TMP_UDF = join(folder, String(i))), { recursive: true });
  else delete process.env.TMP_UDF;
  if (driverLog) rmSync(driverLog, { force: true });
  // 앞의 앱이 남긴 WebView2 프로세스. 켜기 바로 앞에서 센다.
  const left = execFileSync('tasklist', ['/NH', '/FI', 'IMAGENAME eq msedgewebview2.exe'], { encoding: 'utf8' }).split('msedgewebview2.exe').length - 1;
  const from = Date.now();
  const app = await launchApp(dataDir);
  const opened = Date.now() - from;
  const name = `${String(i).padStart(3, '0')}-${kind.replace(/[^\w가-힣]+/g, '_').slice(0, 40)}`;
  const heading = await untilHeading(app, name, dataDir);
  const response = await tryTo(() => app.driver.executeScript("return performance.getEntriesByType('navigation')[0].responseStart"));
  launches.push({ i, kind, left, opened, heading, response, at: clock() });
  if (i <= 2 || heading < 0 || heading > 2_000) keep = name;
  if (heading < 0 || heading > 3_000) {
    say(`  늦음: ${name} 띄우기 ${opened}ms, h1 ${heading}ms`);
    if (driverLog && existsSync(driverLog)) copyFileSync(driverLog, join(OUT, `${name}-driver.log`));
  }
  if (i === 1) await snapshot(`${name}-보통`, app, dataDir, false);
  return app;
}

say(`${APP_LABEL} 부하 ${LOAD} cpu ${cpus().length} ${clock()}`);

let errors = 0;
const dataDir = makeDataDir();
// 앞의 앱을 끝낸 방법만 번갈아 바꾼다. 둘째 묶음부터는 차례를 뒤집는다.
let before = '맨 처음';
for (let i = 1; Date.now() - started < Number(MINUTES) * 60_000; i += 1) {
  for (const end of i % 2 ? variants : [...variants].reverse()) {
    let app;
    try {
      app = await launch(before, i, dataDir);
    } catch (error) {
      errors += 1;
      say(`  ${i}: ${String(error?.stack ?? error).slice(0, 600)}`);
    }
    if (end === '강제 종료 뒤') {
      await tryTo(() => execFileSync('taskkill', ['/F', '/IM', 'moon-page.exe'], { stdio: 'ignore' }));
      await waitForNoApp();
    }
    await app?.close().catch(() => {});
    before = end;
  }
}
keepNetLog();
for (const burner of burners) burner.kill();

const line = (kind) => {
  const each = launches.filter((launch) => launch.kind === kind);
  const row = (values) => {
    const times = values.map((ms) => (typeof ms === 'number' && ms >= 0 ? Math.round(ms) : 60_000)).sort((a, b) => a - b);
    const at = (q) => times[Math.min(times.length - 1, Math.floor(times.length * q))];
    return `${at(0.5)} / ${at(0.9)} / ${times.at(-1)} / ${times.filter((ms) => ms > 3_000).length}`;
  };
  return `| ${APP_LABEL} | ${kind} | ${each.length} | ${row(each.map(({ heading }) => heading))} | ${row(each.map(({ response }) => response))} | ${errors} |`;
};
const summary = `| 앱 | 인자 | 횟수 | h1 중앙값 / 90% / 최대 / 3초 넘은 수 | 첫 문서 응답 중앙값 / 90% / 최대 / 3초 넘은 수 | 오류 |\n|---|---|---|---|---|---|\n${variants.map(line).join('\n')}\n`;
say(summary);
writeFileSync(join(OUT, 'launches.json'), JSON.stringify(launches));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
process.exit(0);
