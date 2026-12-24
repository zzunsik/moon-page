// 시안 캡처와 대비 측정.
// 사용: node docs/design/drafts/tools/capture.mjs [필터]
//   CHROME 환경 변수로 Chrome 실행 파일을 바꿀 수 있다. 창을 띄우지 않는 헤드리스(--headless=new)로만 돈다.
// 결과: captures/*.png, captures/contrast.json
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const drafts = resolve(here, '..');
const out = join(drafts, 'captures');
mkdirSync(out, { recursive: true });

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = mkdtempSync(join(tmpdir(), 'mp-cap-'));
const filter = process.argv[2] || '';

const THEMES = ['light', 'dark', 'sepia'];
const DIRS = [
  { id: 'a', file: 'a-paper.html', alt: 'reading-bar', altTheme: 'light' },
  { id: 'b', file: 'b-workbench.html', alt: 'reading-alt', altTheme: 'light' },
  { id: 'c', file: 'c-moonlight.html', alt: 'reading-alt', altTheme: 'dark' },
  { id: 'd', file: 'd-scroll.html', alt: 'reading-alt', altTheme: 'light' },
];
const jobs = [];
for (const d of DIRS) {
  for (const s of ['reading', 'library', 'settings', 'toc']) {
    for (const t of THEMES) jobs.push({ name: `${d.id}-${s}-${t}`, file: d.file, s, t });
  }
  jobs.push({ name: `${d.id}-${d.alt}-${d.altTheme}`, file: d.file, s: d.alt, t: d.altTheme });
}
for (const s of ['d91-coach', 'd92-keys', 'd93-work', 'd93-detail', 'd93-next', 'd94-theme', 'd95-empty', 'd95-added', 'd96-edition', 'd96-cands', 'd98-update', 'd99-error']) {
  jobs.push({ name: `a-${s}-light`, file: 'a-paper.html', s, t: 'light' });
}
// 9.14 창 크기 세 단계
jobs.push({ name: 'a-d914-800x600', file: 'a-paper.html', s: 'settings', t: 'light', w: 800, h: 600 });
jobs.push({ name: 'a-d914-1280x800', file: 'a-paper.html', s: 'reading', t: 'light', w: 1280, h: 800 });
jobs.push({ name: 'a-d914-1920x1080', file: 'a-paper.html', s: 'reading', t: 'light', w: 1920, h: 1080 });

function chrome(args) {
  return execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--virtual-time-budget=2500', ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
}

const results = {};
for (const j of jobs) {
  if (filter && !j.name.includes(filter)) continue;
  const w = j.w || 1440, h = j.h || 900;
  const url = pathToFileURL(join(drafts, j.file)).href + `?cap=1#s=${j.s}&t=${j.t}`;
  chrome([`--window-size=${w},${h}`, `--screenshot=${join(out, j.name + '.png')}`, url]);
  let list = [];
  for (let k = 0; k < 3 && !list.length; k++) {
    const dom = chrome([`--window-size=${w},${h}`, '--dump-dom', url]);
    const m = dom.match(/<script type="application\/json" id="contrast-out">([^<]*)<\/script>/);
    list = m ? JSON.parse(m[1]) : [];
  }
  if (!list.length) console.error(`대비 측정 실패: ${j.name}`);
  results[j.name] = list;
  process.stdout.write(`${j.name}\n`);
}
rmSync(profile, { recursive: true, force: true });
const path = join(out, 'contrast.json');
let prev = {};
if (filter) { try { prev = JSON.parse((await import('node:fs')).readFileSync(path, 'utf8')); } catch { prev = {}; } }
writeFileSync(path, JSON.stringify({ ...prev, ...results }, null, 1) + '\n');
