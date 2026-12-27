#!/usr/bin/env node
// 실제 앱의 성능을 잰다(docs/architecture.md 9장). 기준 PC에서 하는 순서는 docs/perf/reference-pc.md에 있다.
// 통과·실패를 판정하지 않고 값만 적는다. 연기 시험(tests/smoke/launch.mjs)처럼 tauri-driver로 앱을 띄운다.
//
// 사용: npm run perf:app -- --prepare   계측 빌드와 시험 자료를 만든다. 재기 전에 한 번 한다
//       npm run perf:app                캐시가 데워진 상태로 모두 잰다
//       npm run perf:app -- --cold      재부팅한 직후에 한 번씩만 잰다
// 결과는 target/perf/results/에 JSON으로 쓰고 요약을 찍는다. 이름과 시각, 크기만 있다.
// 종료 코드: 0 잼, 1 재지 못함, 2 사용법.

import './node-version.mjs';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem, uptime } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { powershell } from '../tests/smoke/connections.mjs';
import { launchApp, waitForNoApp } from '../tests/smoke/launch.mjs';
import { describe, describeFrames, scrollDown, turnPages } from './perf-stats.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const app = join(root, 'target/release/moon-page.exe');
const files = join(root, 'target/perf/files');
/** 앱이 쓸 데이터 폴더. 잴 때마다 달라지므로 끝나면 `files/data`에서 다시 만든다. */
const dataDir = join(root, 'target/perf/data');
const results = join(root, 'target/perf/results');

/** 앱을 켜는 횟수와, 책마다 여는 횟수. */
const LAUNCHES = 10;
const OPENS = 10;
/** 100MB 책에서 넘길 쪽과 내릴 프레임. */
const TURNS = 300;
const FRAMES = 2_000;

/** NF-PERF-02·03은 50MB, NF-PERF-04는 10MB와 100MB를 견준다. */
const COLD_BOOKS = ['utf8-start-50', 'cp949-start-50', 'utf8-saved-50', 'cp949-saved-50'];
const WARM_BOOKS = [
  ...COLD_BOOKS,
  ...['utf8-start-10', 'utf8-start-100', 'cp949-start-10', 'cp949-start-100'],
];

/** @typedef {{ name: string, at: number }} Mark 이름과 유닉스 시각(ms) */

/** `from` 뒤에 처음 나온 `to`까지의 시간(ms). 없으면 `null`이다. @param {Mark[]} marks */
export function between(marks, from, to) {
  const start = marks.find(({ name }) => name === from);
  const end = start && marks.find(({ name, at }) => name === to && at >= start.at);
  return end ? end.at - start.at : null;
}

/** 차례로 짝지은 구간의 길이(ms). @param {Mark[]} marks @param {string} name */
export function spans(marks, name) {
  const times = (/** @type {string} */ side) =>
    marks.filter((mark) => mark.name === `${name}_${side}`).map(({ at }) => at);
  const ends = times('end');
  return times('start')
    .slice(0, ends.length)
    .map((at, i) => ends[i] - at);
}

/**
 * 조각을 IPC로 넘기는 데 든 시간(ms). 웹뷰가 기다린 시간에서 Rust가 읽은 시간을 뺀다.
 * 시계가 서로 달라도 되게 길이끼리 견준다. 짝이 맞지 않으면 재지 못한 것이다.
 *
 * @param {Mark[]} web @param {Mark[]} rust
 */
export function transfers(web, rust) {
  const [waited, read] = [spans(web, 'segment'), spans(rust, 'segment')];
  if (waited.length !== read.length) return [];
  return waited.map((time, i) => time - read[i]);
}

/** 앱이 남긴 기록(src-tauri/src/perf.rs). 쓰는 중인 마지막 줄은 뺀다. @returns {Mark[]} */
export function parseMarks(/** @type {string} */ text) {
  return text
    .split('\n')
    .slice(0, -1)
    .map((line) => JSON.parse(line));
}

const rustMarks = () => parseMarks(readFileSync(join(dataDir, 'perf.jsonl'), 'utf8'));

/** 웹뷰의 mark를 Rust와 같은 시계(유닉스 시각)로 바꿔 읽는다. */
const webMarks = (driver) =>
  driver.executeScript(`
    const now = Date.now() - performance.now();
    return performance.getEntriesByType('mark')
      .map(({ name, startTime }) => ({ name, at: now + startTime }));
  `);

async function waitForMark(driver, name) {
  let marks = [];
  await driver.wait(
    async () => (marks = await webMarks(driver)).some((mark) => mark.name === name),
    60_000,
    `${name} 표시가 오지 않았다`,
    20,
  );
  return marks;
}

/** 화면 안에서 `run(limit)`을 돌리고 결과를 받는다. */
const inPage = (driver, run, limit) =>
  driver
    .executeAsyncScript(
      `const done = arguments[1];
     (${run})(arguments[0]).then((value) => done({ value }), (error) => done({ error: String(error) }));`,
      limit,
    )
    .then(({ value, error }) => {
      if (error) throw new Error(error);
      return value;
    });

/** 읽기 화면의 단축키를 누른다. */
const press = (driver, code, key) =>
  driver.executeScript(
    `document.body.dispatchEvent(new KeyboardEvent('keydown',
       { code: arguments[0], key: arguments[1], ctrlKey: true, bubbles: true, cancelable: true }));`,
    code,
    key,
  );

/** 창을 닫고 끝나기를 기다린다. 정상 종료해야 다음 실행이 복구를 알리지 않는다. */
async function closeWindow() {
  powershell('$null = (Get-Process moon-page).CloseMainWindow()');
  await waitForNoApp();
}

async function closeApp({ close }) {
  await closeWindow();
  await close().catch(() => {}); // 앱이 먼저 끝나 드라이버가 세션을 잃는다
}

/** 앱의 프로세스가 생긴 때(유닉스 시각, ms). */
const createdAt = () =>
  Number(
    powershell(`([DateTimeOffset](Get-Process moon-page).StartTime).ToUnixTimeMilliseconds()`),
  );

/**
 * 드라이버 없이 띄워 서재 목록을 다 읽을 때까지 잰다. 웹뷰를 보지 못해 화면에 그린 때는 알 수 없다.
 * CI에서 드라이버가 앱 시작을 1초 넘게 늦췄으므로 NF-PERF-11은 이 값에 그리는 시간을 더해 본다.
 */
async function startAlone() {
  rmSync(join(dataDir, 'perf.jsonl'), { force: true });
  await waitForNoApp();
  const child = spawn(app, [], {
    stdio: 'ignore',
    env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
  });
  const limit = Date.now() + 60_000;
  for (;;) {
    const listed =
      existsSync(join(dataDir, 'perf.jsonl')) &&
      rustMarks().find(({ name }) => name === 'library_list_end');
    if (listed) {
      const time = listed.at - createdAt();
      await closeWindow();
      return time;
    }
    if (child.exitCode !== null || Date.now() > limit) throw new Error('앱이 서재를 읽지 않았다');
    await sleep(50);
  }
}

async function launch() {
  const opened = await launchApp(dataDir, { app });
  await opened.driver.manage().setTimeouts({ script: 300_000 });
  return opened;
}

/** 앱을 켜서 서재가 보일 때까지. 프로세스가 생긴 때부터 센다(NF-PERF-11). */
async function start() {
  const opened = await launch();
  const marks = await waitForMark(opened.driver, 'library_shown');
  const origin = await opened.driver.executeScript('return performance.timeOrigin;');
  const created = createdAt();
  const shown = marks.find(({ name }) => name === 'library_shown').at;
  const rust = rustMarks();
  const listed = rust.find(({ name }) => name === 'library_list_end').at;
  // 서재는 화면 근처의 칸만 그린다. 모두 몇 칸인지는 칸마다 적혀 있다.
  const books = await opened.driver.executeScript(
    `return Number(document.querySelector('main li')?.getAttribute('aria-setsize') ?? 0);`,
  );
  return {
    opened,
    time: {
      total: shown - created,
      // 프로세스 생성 → Rust의 run → 웹뷰가 화면을 받기 시작 → 서재 목록을 다 읽음 → 그림
      before_run: rust[0].at - created,
      webview: origin - rust[0].at,
      page: listed - origin,
      draw: shown - listed,
      // 그 가운데 Rust가 목록을 읽는 시간
      list: spans(rust, 'library_list')[0],
    },
    books,
  };
}

/** 탐색기에서 연 것처럼 파일을 열어 첫 화면까지 잰다(NF-PERF-02·03). 앱은 서재에 있어야 한다. */
async function openBook(driver, name) {
  await driver.executeScript('performance.clearMarks();');
  const seen = rustMarks().length;
  const path = join(files, 'books', `${name}.txt`);
  await promisify(execFile)(app, [path], {
    timeout: 60_000,
    env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
  });
  const web = await waitForMark(driver, 'page_shown');
  const rust = rustMarks().slice(seen);
  return {
    total: between([...rust, ...web], 'file_open', 'page_shown'),
    // 파일을 열고 첫 조각을 읽는 Rust의 몫
    rust: spans(rust, 'reader_open')[0],
  };
}

async function backToLibrary(driver) {
  await driver.executeScript('performance.clearMarks();');
  await press(driver, 'KeyW', 'w');
  await waitForMark(driver, 'library_shown');
}

/**
 * 앱과 WebView2 프로세스의 메모리(MB). private이 요구사항의 근거 측정(docs/tech-stack.md 3절)과 같다.
 * peak_private은 프로세스가 뜬 뒤로 private이 가장 컸던 값이다. 재는 사이에 끝난 장 색인의 몫도 남는다.
 */
function memory() {
  const read = powershell(`
    $all = Get-CimInstance Win32_Process
    $app = @($all | Where-Object Name -eq 'moon-page.exe')
    $browser = @($all | Where-Object { $app.ProcessId -contains $_.ParentProcessId -and $_.Name -eq 'msedgewebview2.exe' })
    $children = @($all | Where-Object { $browser.ProcessId -contains $_.ParentProcessId })
    $renderer = @($children | Where-Object CommandLine -match '--type=renderer')
    function Size($processes) {
      $found = @(Get-Process -Id $processes.ProcessId)
      [ordered]@{
        count = $found.Count
        private = [math]::Round(($found | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB, 1)
        peak_private = [math]::Round(($found | Measure-Object PeakPagedMemorySize64 -Sum).Sum / 1MB, 1)
        working = [math]::Round(($found | Measure-Object WorkingSet64 -Sum).Sum / 1MB, 1)
        peak_working = [math]::Round(($found | Measure-Object PeakWorkingSet64 -Sum).Sum / 1MB, 1)
      }
    }
    [ordered]@{ rust = Size $app; renderer = Size $renderer; all = Size ($app + $browser + $children) } | ConvertTo-Json -Compress`);
  return JSON.parse(read);
}

/** 100MB 책을 열어 색인하는 동안 쪽을 넘기고, 스크롤로 바꿔 내리며 메모리를 본다(NF-PERF-05~08). */
async function readLongBook() {
  const { opened } = await start();
  const { driver } = opened;
  try {
    const before = memory();
    const first = await openBook(driver, 'utf8-start-100');
    const turns = await inPage(driver, turnPages, TURNS);
    const afterTurns = memory();
    const [web, rust] = [await webMarks(driver), rustMarks()];
    await press(driver, 'KeyM', 'm');
    await driver.wait(
      () => driver.executeScript(`return document.querySelector('.scroller [data-seg]') !== null;`),
      15_000,
      '스크롤 모드로 바뀌지 않았다',
    );
    const frames = await inPage(driver, scrollDown, FRAMES);
    return {
      first,
      index: between(rust, 'reader_open_start', 'index_ready'),
      segment: { rust: spans(rust, 'segment'), transfer: transfers(web, rust) },
      turns,
      frames,
      memory: { before, after_turns: afterTurns, after_scroll: memory() },
    };
  } finally {
    await closeApp(opened);
  }
}

function conditions(mode) {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();
  const webview = `(Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}').pv`;
  return {
    mode,
    at: new Date().toISOString(),
    commit: git('rev-parse', 'HEAD'),
    changed: git('status', '--porcelain') !== '',
    cpu: cpus()[0].model.trim(),
    threads: cpus().length,
    memory_gb: Math.round(totalmem() / 2 ** 30),
    windows: release(),
    webview2: powershell(webview),
    minutes_since_boot: Math.round(uptime() / 60),
    build: 'release, --features perf',
  };
}

function prepare() {
  const run = (command, args, env = {}) => {
    const { status } = spawnSync(command, args, {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, ...env },
    });
    if (status !== 0) throw new Error(`실패했습니다: ${command} ${args.join(' ')}`);
  };
  const tauri = join(root, 'node_modules/@tauri-apps/cli/tauri.js');
  run(process.execPath, [tauri, 'build', '--no-bundle', '--features', 'perf'], { VITE_PERF: '1' });
  rmSync(files, { recursive: true, force: true });
  const example = ['run', '--release', '--locked', '-p', 'moon-library', '--example', 'perf_data'];
  run('cargo', [...example, '--', files]);
  restore();
}

/** 다음에 잴 수 있게 데이터 폴더를 처음으로 되돌린다. */
function restore() {
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  cpSync(join(files, 'data'), dataDir, { recursive: true });
}

/** @returns 잰 값. 재부팅한 직후에는 책마다 처음 여는 한 번만 뜻이 있다. */
async function measureCold() {
  const alone = [await startAlone()];
  const { opened, time, books } = await start();
  try {
    const opens = {};
    for (const name of COLD_BOOKS) {
      opens[name] = [await openBook(opened.driver, name)];
      await backToLibrary(opened.driver);
    }
    return { books, alone, starts: [time], opens };
  } finally {
    await closeApp(opened);
  }
}

async function measureWarm() {
  await startAlone(); // 처음 켤 때는 디스크 캐시가 비어 있다. 버린다
  const alone = [];
  for (let i = 0; i < LAUNCHES; i++) alone.push(await startAlone());

  const starts = [];
  let books = 0;
  for (let i = 0; i < LAUNCHES; i++) {
    const launched = await start();
    starts.push(launched.time);
    books = launched.books;
    await closeApp(launched.opened);
  }

  const opens = Object.fromEntries(WARM_BOOKS.map((name) => [name, []]));
  const { opened } = await start();
  try {
    // 처음 여는 책은 장 색인과 전체 해시가 함께 돈다. 한 번씩 열고 나서 잰다.
    for (let i = 0; i <= OPENS; i++) {
      for (const name of WARM_BOOKS) {
        const time = await openBook(opened.driver, name);
        if (i > 0) opens[name].push(time);
        await backToLibrary(opened.driver);
      }
    }
  } finally {
    await closeApp(opened);
  }
  restore();
  return { books, alone, starts, opens, reading: await readLongBook() };
}

/** 결과를 사람이 읽을 줄로 바꾼다. */
export function report({ conditions, books, alone, starts, opens, reading }) {
  const pick = (list, key) => list.map((each) => each[key]);
  const worst = Math.max(...alone) + Math.max(...pick(starts, 'draw'));
  const lines = [
    Object.entries(conditions)
      .map(([name, value]) => `${name}=${value}`)
      .join(', '),
    `서재의 칸 ${books}개`,
    `앱 시작 → 서재(NF-PERF-11), 가장 느린 값: ${worst.toFixed(1)}ms`,
    describe('  드라이버 없이 앱 시작 → 서재 목록을 다 읽음', alone),
    describe('  서재 목록을 다 읽음 → 그림', pick(starts, 'draw')),
    describe('드라이버로 띄운 앱 시작 → 서재', pick(starts, 'total')),
    describe('  프로세스 생성 → Rust 시작', pick(starts, 'before_run')),
    describe('  Rust 시작 → 웹뷰가 화면을 받기 시작', pick(starts, 'webview')),
    describe('  화면을 받기 시작 → 서재 목록을 다 읽음', pick(starts, 'page')),
    describe('  그 가운데 서재 목록 읽기(Rust)', pick(starts, 'list')),
  ];
  for (const [name, times] of Object.entries(opens)) {
    lines.push(describe(`파일 고름 → 첫 화면, ${name}`, pick(times, 'total')));
    lines.push(describe(`  열기(Rust)`, pick(times, 'rust')));
  }
  if (reading) {
    const { first, index, segment, turns, frames, memory } = reading;
    lines.push(
      `100MB 처음 열기: ${first.total.toFixed(1)}ms, 장 색인 ${index?.toFixed(0) ?? '끝나지 않음'}ms`,
      describe('조각 읽기(Rust)', segment.rust),
      describe('조각 넘기기(IPC)', segment.transfer),
      describe('쪽 넘김, 장 안', turns.inside),
      describe('쪽 넘김, 장 경계', turns.across),
      ...describeFrames('', frames),
      '메모리(MB)         Rust private / 최대 private / working / 최대 working | 렌더러 private / working | 모두 private / working',
    );
    for (const [when, { rust, renderer, all }] of Object.entries(memory)) {
      lines.push(
        `  ${when}: ${rust.private} / ${rust.peak_private} / ${rust.working} / ${rust.peak_working} | ${renderer.private} / ${renderer.working} | ${all.private} / ${all.working}`,
      );
    }
    const { before, ...later } = memory;
    const peak = Math.max(...Object.values(later).map(({ rust }) => rust.peak_private));
    lines.push(
      `Rust 메모리가 가장 늘었을 때(NF-PERF-08, 색인하는 동안 포함): +${(peak - before.rust.private).toFixed(1)}MB`,
    );
  }
  return lines;
}

async function main(args) {
  const [mode = '--warm'] = args;
  if (args.length > 1 || !['--prepare', '--cold', '--warm'].includes(mode)) {
    console.error('사용: npm run perf:app -- [--prepare | --cold]');
    return 2;
  }
  if (process.platform !== 'win32') {
    console.error('실제 앱은 Windows에서만 잽니다.');
    return 1;
  }
  if (mode === '--prepare') {
    prepare();
    await startAlone(); // WebView2가 처음 뜰 때 프로필을 만드는 시간을 재지 않는다
    // msedgedriver를 받아 둔다. 재부팅한 뒤에 받다가 실패하면 재부팅부터 다시 해야 한다.
    await closeApp(await launch());
    restore();
    console.log('준비했습니다. 재부팅 직후 값은 재부팅한 뒤 npm run perf:app -- --cold로 잽니다.');
    return 0;
  }
  if (!existsSync(app) || !existsSync(dataDir)) {
    console.error('먼저 npm run perf:app -- --prepare를 돌리세요.');
    return 1;
  }
  const cold = mode === '--cold';
  const about = conditions(cold ? 'cold' : 'warm');
  // 앞에서 재다가 멈췄으면 데이터 폴더가 처음 상태가 아니다. 콜드에서는 파일을 미리 읽지 않게 두고 잰다.
  if (!cold) restore();
  const measured = await (cold ? measureCold() : measureWarm());
  restore();

  const result = { conditions: about, ...measured };
  mkdirSync(results, { recursive: true });
  const path = join(results, `${about.mode}-${about.at.replace(/[:.]/g, '-')}.json`);
  writeFileSync(path, JSON.stringify(result, null, 2) + '\n');
  for (const line of report(result)) console.log(line);
  if (cold && about.minutes_since_boot > 15) {
    console.log(
      `재부팅한 지 ${about.minutes_since_boot}분이 지났습니다. 콜드 캐시로 볼 수 없습니다.`,
    );
  }
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
