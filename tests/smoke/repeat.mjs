// 임시(#112): 닫고 바로 다시 띄우기를 조건별로 되풀이한다. 머지 전에 지운다.
// 사용: node tests/smoke/repeat.mjs <plain|audit|rule|probe> <초>
import { spawnSync } from 'node:child_process';
import { connect, createServer } from 'node:net';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { powershell, recordConnections } from './connections.mjs';
import { application, launchApp, makeDataDir, removeDataDir } from './launch.mjs';

const [mode, seconds] = [process.argv[2], Number(process.argv[3])];
const started = Date.now();
const ends = started + seconds * 1000;
const say = (line) => console.log(`${new Date().toISOString()} ${line}`);
const run = (command, ...args) =>
  spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;

const addRule = () =>
  powershell(
    `$null = New-NetFirewallRule -Name moon-page-smoke -DisplayName moon-page-smoke -Direction Outbound -Action Block -Program $env:APP`,
    { APP: application },
  );
const removeRule = () => powershell('Remove-NetFirewallRule -Name moon-page-smoke');

/** 실패한 순간의 소켓과 이벤트. */
function dump() {
  const states = {};
  for (const line of run('netstat', '-ano').split('\n')) {
    const [protocol, , , state] = line.trim().split(/\s+/);
    if (protocol === 'TCP') states[state] = (states[state] ?? 0) + 1;
  }
  say(`TCP 상태: ${JSON.stringify(states)}`);
  console.log(run('netsh', 'int', 'ipv4', 'show', 'dynamicport', 'tcp'));
  console.log(
    powershell(`
      $since = (Get-Date).AddSeconds(-20)
      foreach ($log in 'System', 'Microsoft-Windows-Windows Firewall With Advanced Security/Firewall') {
        Get-WinEvent -FilterHashtable @{ LogName = $log; StartTime = $since } -ErrorAction SilentlyContinue |
          ForEach-Object { "$($_.TimeCreated.ToString('o')) $($_.ProviderName) $($_.Id) $(($_.Message -split [Environment]::NewLine)[0])" }
      }
      Get-WinEvent -FilterHashtable @{ LogName = 'Security'; Id = 5157, 5152, 5150, 5151, 5159; StartTime = $since } -ErrorAction SilentlyContinue |
        Select-Object -First 30 | ForEach-Object {
          $f = @{}
          ([xml]$_.ToXml()).Event.EventData.Data | ForEach-Object { $f[$_.Name] = $_.'#text' }
          "$($_.TimeCreated.ToString('o')) $($_.Id) $(Split-Path -Leaf $f.Application) $($f.SourceAddress):$($f.SourcePort) $($f.DestAddress):$($f.DestPort) $($f.FilterRTID) $($f.LayerName)"
        }`),
  );
}

let launches = 0;
let failures = 0;
async function launchOnce(note, use) {
  launches++;
  try {
    const app = await launchApp();
    try {
      await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
      await use?.(app);
    } finally {
      await app.close();
    }
  } catch (error) {
    failures++;
    say(`실패 ${launches}번째(${note}): ${error.message}`);
    dump();
  }
}

/** 컴퓨터 안의 연결을 쉬지 않고 만들어 오류가 난 시각을 적는다. */
async function probe() {
  const server = createServer((socket) => socket.on('error', () => {})).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  let tries = 0;
  const errors = {};
  let last = 'nothing';
  const timer = setInterval(() => {
    tries++;
    const phase = last;
    const socket = connect(port, '127.0.0.1', () => socket.resetAndDestroy());
    socket.on('error', (error) => {
      const key = `${error.code} ${phase}`;
      errors[key] = (errors[key] ?? 0) + 1;
      if (errors[key] < 5) say(`연결 오류 ${error.code} (${phase} 뒤)`);
    });
  }, 2);
  const step = async (name, script) => {
    last = name;
    const { promisify } = await import('node:util');
    const { execFile } = await import('node:child_process');
    await promisify(execFile)('powershell', ['-NoProfile', '-Command', script], {
      env: { ...process.env, APP: application },
    });
    await new Promise((resolve) => setTimeout(resolve, 4_000));
  };
  let cycles = 0;
  while (Date.now() < ends) {
    cycles++;
    await step(
      '규칙 넣기',
      `$null = New-NetFirewallRule -Name moon-page-smoke -DisplayName moon-page-smoke -Direction Outbound -Action Block -Program $env:APP`,
    );
    await step('규칙 빼기', 'Remove-NetFirewallRule -Name moon-page-smoke');
  }
  clearInterval(timer);
  server.close();
  say(`결과 probe: 되풀이 ${cycles}, 연결 ${tries}, 오류 ${JSON.stringify(errors)}`);
}

if (mode === 'probe') await probe();
else {
  if (mode === 'audit') recordConnections();
  while (Date.now() < ends) {
    if (mode === 'rule') {
      const dataDir = makeDataDir();
      addRule();
      recordConnections();
      await launchOnce('규칙이 있을 때', async (app) => {
        const yes = By.xpath(`//button[normalize-space()='${text('update.ask.yes')}']`);
        await app.driver.wait(until.elementLocated(yes), 15_000).click();
        await app.driver.sleep(500);
      });
      removeRule();
      removeDataDir(dataDir);
    }
    for (let i = 1; i <= 5; i++) await launchOnce(`${i}/5`);
  }
  say(`결과 ${mode}: 띄우기 ${launches}, 실패 ${failures}`);
  dump();
}
process.exit(0);
