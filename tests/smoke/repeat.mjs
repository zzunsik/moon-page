// 임시(#100): 닫고 바로 다시 띄우기를 되풀이하며 포트와 프로세스를 기록한다. 머지 전에 지운다.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const log = join(tmpdir(), 'moon-page-repeat.log');
const run = (command, ...args) => spawnSync(command, args, { encoding: 'utf8' }).stdout;
const names = /^"(msedgedriver|tauri-driver|moon-page|msedgewebview2)\.exe","(\d+)"/;

if (process.argv[2] === 'sample') {
  for (;;) {
    const at = Date.now();
    const ports = run('netstat', '-ano', '-p', 'TCP')
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter(([, local, remote]) => /:444[45]$/.test(local) || /:444[45]$/.test(remote))
      .map(([, local, remote, state, pid]) => `${local}>${remote} ${state} ${pid}`);
    const processes = {};
    for (const line of run('tasklist', '/NH', '/FO', 'CSV').split('\n')) {
      const [, name, pid] = names.exec(line) ?? [];
      if (name) (processes[name] ??= []).push(pid);
    }
    appendFileSync(log, `${at} ${JSON.stringify(processes)} ${ports.join(' | ')}\n`);
  }
}

const count = Number(process.argv[2]);
const { launchApp, makeDataDir, removeDataDir, waitForNoApp } = await import('./launch.mjs');
writeFileSync(log, '');
const mark = (text) => appendFileSync(log, `${Date.now()} ## ${text}\n`);
const sampler = spawn(process.execPath, [fileURLToPath(import.meta.url), 'sample']);
const dataDir = makeDataDir();
const driverLeft = () => run('tasklist', '/NH', '/FI', 'IMAGENAME eq msedgedriver.exe').includes('msedgedriver');
let leftAfterClose = 0;
let failed;
for (let i = 1; i <= count && !failed; i++) {
  try {
    mark(`${i} 띄우기`);
    const app = await Promise.race([
      launchApp(dataDir),
      new Promise((_, reject) => setTimeout(reject, 25_000, new Error('25초 안에 뜨지 않음')).unref()),
    ]);
    mark(`${i} 떴음`);
    // 짝수 번은 실패한 시험처럼 창을 먼저 닫는다.
    if (i % 2 === 0) {
      await app.driver.sleep(300);
      run('taskkill', '/IM', 'moon-page.exe');
      await waitForNoApp();
      mark(`${i} 창 닫힘`);
      await app.close().catch(() => {});
    } else await app.close();
    mark(`${i} close 끝`);
    if (driverLeft()) leftAfterClose++;
  } catch (error) {
    failed = `${i}번째: ${error.message}`;
    mark(`실패 ${failed}`);
  }
}
sampler.kill();
const lines = readFileSync(log, 'utf8').split('\n');
console.log((failed ? lines.slice(-260) : lines.slice(0, 80)).join('\n'));
console.log(failed ?? `${count}번 모두 떴음`, `/ close 직후 msedgedriver가 남은 횟수: ${leftAfterClose}`);
if (failed) for (const name of ['tauri-driver', 'msedgedriver', 'moon-page']) run('taskkill', '/F', '/T', '/IM', `${name}.exe`);
else removeDataDir(dataDir);
process.exit(failed ? 1 : 0);
