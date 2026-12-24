// 앱과 그 WebView2가 만든 네트워크 연결을 Windows 필터링 플랫폼 감사 로그로 모은다(docs/architecture.md 7.5절).
// 관리자 권한이 필요하고 이 PC의 감사 설정을 바꾸므로 CI에서만 쓴다.

import { execFileSync } from 'node:child_process';

const appPrograms = ['moon-page.exe', 'msedgewebview2.exe'];
const toolPrograms = ['msedgedriver.exe', 'tauri-driver.exe', 'node.exe'];

export const powershell = (script, env = {}) =>
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  }).trim();

const loopback = (address) => address === '::1' || address.startsWith('127.');

/**
 * 이벤트를 앱의 연결과 시험 도구의 연결로 나눈다.
 *
 * 컴퓨터 안의 연결은 양쪽 프로그램이 저마다 이벤트를 남긴다. 한쪽이 시험 도구면 도구의 연결이다.
 * 바깥으로 나간 연결은 언제나 앱의 것으로 본다.
 */
export function split(events) {
  const ends = ({ from, to }) =>
    [from, to]
      .map(({ ip, port }) => `${ip}|${port}`)
      .sort()
      .join();
  const byTool = new Set(events.filter((e) => toolPrograms.includes(e.program)).map(ends));
  const result = { app: [], tool: [] };
  for (const event of events.filter((e) => appPrograms.includes(e.program))) {
    const inside = loopback(event.from.ip) && loopback(event.to.ip);
    const { program, from, to, blocked } = event;
    result[inside && byTool.has(ends(event)) ? 'tool' : 'app'].push(
      `${program} ${from.ip}:${from.port} → ${to.ip}:${to.port}${blocked ? ' (막힘)' : ''}`,
    );
  }
  return result;
}

/** 지금부터 기록한다. 돌려준 함수를 부르면 그때까지의 연결을 준다. */
export function recordConnections() {
  // "필터링 플랫폼 연결" 하위 범주. 이름은 Windows 언어마다 달라 GUID로 적는다.
  const subcategory = '{0CCE9226-69AE-11D9-BED3-505054503030}';
  const start = powershell(`
    auditpol /set /subcategory:"${subcategory}" /success:enable /failure:enable | Out-Null
    if ($LASTEXITCODE) { exit 1 }
    (Get-Date).ToString('o')`);
  return () => {
    // 5156은 허용한 연결, 5157은 막은 연결이다. 짧게 열렸다 닫힌 연결도 남는다.
    const out = powershell(`
      $ErrorActionPreference = 'Stop'
      Start-Sleep 1
      $filter = @{ LogName = 'Security'; Id = 5156, 5157; StartTime = [datetime]'${start}' }
      ConvertTo-Json -Compress -Depth 3 @(Get-WinEvent -FilterHashtable $filter | ForEach-Object {
        $f = @{}
        ([xml]$_.ToXml()).Event.EventData.Data | ForEach-Object { $f[$_.Name] = $_.'#text' }
        @{
          program = (Split-Path -Leaf $f.Application).ToLower()
          blocked = $_.Id -eq 5157
          from = @{ ip = $f.SourceAddress; port = $f.SourcePort }
          to = @{ ip = $f.DestAddress; port = $f.DestPort }
        }
      })`);
    return split(JSON.parse(out));
  };
}
