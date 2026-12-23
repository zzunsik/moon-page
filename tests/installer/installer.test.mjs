// 만든 설치 파일로 설치 → 앱 띄우기 → 위에 다시 설치 → 지우기(앱을 켜 둔 채로도)를 차례로 해 본다(#12).
// 실제 앱 데이터 폴더와 레지스트리를 쓰므로 CI의 Windows 러너에서만 돈다(.github/workflows/installer.yml).
// 배포 빌드는 MOON_PAGE_DATA_DIR을 보지 않는다. 화면이 떴는지는 로그로 안다. 웹뷰가 그려지고 IPC로
// app_subscribe를 불러야 명령줄로 받은 파일을 넣고 로그를 남긴다(src-tauri/src/files.rs).

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32' || !process.env.CI) {
  throw new Error('이 PC에 설치하고 앱 데이터를 바꾸는 시험이라 CI의 Windows에서만 돌립니다.');
}

const root = fileURLToPath(new URL('../../', import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const setup = join(root, `target/release/bundle/nsis/Moon Page_${version}_x64-setup.exe`);
const installDir = join(process.env.LOCALAPPDATA, 'Moon Page');
const app = join(installDir, 'moon-page.exe');
const dataDir = join(process.env.LOCALAPPDATA, 'io.github.zzunsik.moonpage');
const shortcuts = [
  join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/Moon Page.lnk'),
  join(process.env.USERPROFILE, 'Desktop/Moon Page.lnk'),
];
const uninstallKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Moon Page';
const progId = 'HKCU:\\Software\\Classes\\MoonPage.txt';
const openWith = 'HKCU:\\Software\\Classes\\.txt\\OpenWithProgids';

function powershell(script) {
  const command = `$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`;
  const { status, stdout, stderr } = spawnSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', command],
    { encoding: 'utf8' },
  );
  assert.equal(status, 0, stderr);
  return stdout.trim();
}

/** 레지스트리 값. 키나 값이 없으면 null이다. 이름이 비면 기본값이다. */
const registry = (key, name = '') =>
  JSON.parse(
    powershell(
      `$key = Get-Item -LiteralPath '${key}' -ErrorAction SilentlyContinue; ` +
        `ConvertTo-Json $(if ($key) { $key.GetValue('${name}') } else { $null })`,
    ) || 'null',
  );

/** 탐색기에서 `.txt`를 두 번 눌렀을 때 뜨는 앱과, 그 밑에 있는 설정들. */
const txtDefault = () =>
  powershell(`
    Add-Type -Namespace Win32 -Name Shell -MemberDefinition '
      [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
      public static extern int AssocQueryString(int flags, int str, string assoc, string extra,
        System.Text.StringBuilder result, ref int length);'
    $length = 1024
    $exe = New-Object Text.StringBuilder $length
    $code = [Win32.Shell]::AssocQueryString(0, 2, '.txt', 'open', $exe, [ref]$length)
    $class = (Get-Item -LiteralPath 'Registry::HKEY_CLASSES_ROOT\\.txt').GetValue('')
    $user = Get-Item -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.txt\\UserChoice' -ErrorAction SilentlyContinue
    "$code|$exe|$class|$(if ($user) { $user.GetValue('ProgId') })"`);

async function waitFor(what, check, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (!check()) {
    assert.ok(Date.now() < deadline, `${timeout / 1000}초 동안 기다렸지만 ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const appIsRunning = () =>
  spawnSync('tasklist', ['/NH', '/FI', 'IMAGENAME eq moon-page.exe'], {
    encoding: 'utf8',
  }).stdout.includes('moon-page.exe');

function install() {
  const { status, error } = spawnSync(setup, ['/S'], { timeout: 180_000 });
  assert.equal(error, undefined);
  assert.equal(status, 0, '설치기가 실패했다');
}

/** 지우기 프로그램은 자기를 임시 폴더에 옮겨 실행하고 바로 끝난다. 다 지울 때까지 기다린다. */
async function uninstall(...args) {
  assert.equal(spawnSync(join(installDir, 'uninstall.exe'), ['/S', ...args]).status, 0);
  await waitFor('다 지우지 않았다', () => !existsSync(installDir));
  // 등록을 지우는 일이 맨 끝이다.
  await waitFor('등록이 남아 있다', () => registry(`${progId}\\shell\\open\\command`) === null);
}

const log = () => {
  const path = join(dataDir, 'logs/moon-page.log');
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
};
const count = (text, part) => text.split(part).length - 1;

/** "연결 프로그램"에서 고른 것처럼 등록된 명령으로 파일을 열고, 서재에 들어갈 때까지 기다린다. */
async function openWithRegisteredCommand(path) {
  const command = registry(`${progId}\\shell\\open\\command`);
  assert.equal(command, `"${app}" "%1"`);
  const added = count(log(), '파일 1개를 넣었다: OpenRequested');
  spawn(app, [path], { detached: true, stdio: 'ignore' }).unref();
  await waitFor(
    '책이 열리지 않았다',
    () => count(log(), '파일 1개를 넣었다: OpenRequested') > added,
  );
}

async function closeApp() {
  await waitFor(
    '창을 닫지 못했다',
    () => powershell('(Get-Process moon-page).CloseMainWindow()') === 'True',
  );
  await waitFor('앱이 끝나지 않았다', () => !appIsRunning());
}

/** 서재의 책. 앱을 닫은 뒤에 읽는다. */
function books() {
  const db = new DatabaseSync(join(dataDir, 'library.db'), { readOnly: true });
  try {
    return db
      .prepare('SELECT id, title, added_at FROM book WHERE last_opened_at IS NOT NULL ORDER BY id')
      .all()
      .map((row) => ({ ...row }));
  } finally {
    db.close();
  }
}

let defaultApp;
let first;
let second;
let saved;

before(() => {
  assert.ok(!existsSync(installDir) && !existsSync(dataDir), '앞서 설치한 흔적이 있다');
  defaultApp = txtDefault();
  const dir = mkdtempSync(join(tmpdir(), 'moon page 시험-'));
  first = join(dir, '달 이야기.txt');
  second = join(dir, '별 이야기.txt');
  writeFileSync(first, '달이 떴다.\n\n모두 잠들었다.\n');
  writeFileSync(second, '별이 떴다.\n\n아무도 보지 않았다.\n');
});

after(() => {
  if (appIsRunning()) spawnSync('taskkill', ['/F', '/IM', 'moon-page.exe']);
});

test('배포 빌드에 계측과 시험용 데이터 폴더가 들어 있지 않다', () => {
  const binary = readFileSync(join(root, 'target/release/moon-page.exe'));
  // 찾는 방법이 맞는지 배포 빌드에도 있는 글로 먼저 본다. 짧은 글은 컴파일러가 명령어 안에 나눠 넣어
  // 찾지 못할 수 있어, 표로 들어가는 자원 이름을 쓴다. 고지가 실행 파일에 들어갔는지도 함께 본다.
  assert.ok(binary.includes('/licenses/third-party.txt'), '실행 파일에 라이선스 고지가 없다');
  const found = ['perf.jsonl', 'MOON_PAGE_DATA_DIR'].filter((text) => binary.includes(text));
  assert.deepEqual(found, [], '실행 파일에 계측이 들어 있다');
  const assets = join(root, 'dist/assets');
  const scripts = readdirSync(assets).filter((name) => name.endsWith('.js'));
  assert.ok(scripts.length > 0);
  for (const name of scripts) {
    const code = readFileSync(join(assets, name), 'utf8');
    assert.doesNotMatch(code, /library_shown|page_shown|segment_start/, name);
  }
});

test('앱에 넣은 라이선스 고지에 크레이트, 패키지, 글꼴이 있다', () => {
  const notices = readFileSync(join(root, 'dist/licenses/third-party.txt'), 'utf8');
  for (const name of ['- tauri 2.', '- webview2-com ', '- svelte 5.', 'MaruBuri-OFL.txt']) {
    assert.ok(notices.includes(name), `고지에 ${name}이 없다`);
  }
});

test('설치하면 "연결 프로그램" 목록에만 들어가고 기본 앱은 그대로다', () => {
  install();
  assert.ok(existsSync(app));
  for (const path of shortcuts) assert.ok(existsSync(path), path);
  assert.equal(registry(uninstallKey, 'DisplayVersion'), version);
  assert.equal(registry(uninstallKey, 'Publisher'), 'zzunsik');
  assert.equal(registry(openWith, 'MoonPage.txt'), '');
  assert.equal(registry(progId), '텍스트 문서');
  assert.equal(txtDefault(), defaultApp);
});

test('등록된 명령으로 TXT를 열면 앱이 뜨고 서재에 들어간다', async () => {
  await openWithRegisteredCommand(first);
  assert.ok(log().includes(`시작 ${version}`));
  await closeApp();
  saved = books();
  assert.deepEqual(
    saved.map(({ title }) => title),
    ['달 이야기'],
  );
});

test('앱을 켜 둔 채 위에 다시 설치해도 책 기록이 남는다', async () => {
  await openWithRegisteredCommand(second);
  install();
  assert.ok(!appIsRunning(), '설치기가 켜진 앱을 닫지 않았다');
  assert.equal(txtDefault(), defaultApp);
  await openWithRegisteredCommand(first);
  await closeApp();
  const now = books();
  assert.deepEqual(now[0], saved[0]);
  assert.deepEqual(
    now.map(({ title }) => title),
    ['달 이야기', '별 이야기'],
  );
  saved = now;
});

test('지우면 앱과 등록이 없어지고 책 기록은 남는다', async () => {
  await uninstall();
  for (const path of shortcuts) assert.ok(!existsSync(path), path);
  assert.equal(registry(uninstallKey, 'DisplayVersion'), null);
  assert.equal(registry(openWith, 'MoonPage.txt'), null);
  assert.equal(registry(progId), null);
  assert.equal(txtDefault(), defaultApp);
  assert.deepEqual(books(), saved);
});

test('앱을 켜 둔 채 지워도 앱을 닫고 지우며 책 기록은 남는다', async () => {
  install();
  await openWithRegisteredCommand(first);
  assert.ok(appIsRunning());
  await uninstall();
  assert.ok(!appIsRunning(), '지우기 프로그램이 켜진 앱을 닫지 않았다');
  assert.equal(registry(uninstallKey, 'DisplayVersion'), null);
  assert.deepEqual(books(), saved);
});

test('다시 설치하면 읽던 책이 그대로 있고, 데이터까지 지우면 남지 않는다', async () => {
  install();
  await openWithRegisteredCommand(first);
  await closeApp();
  assert.deepEqual(books(), saved);
  await uninstall('/DELETEAPPDATA');
  assert.ok(!existsSync(dataDir), '데이터 폴더가 남았다');
  assert.ok(existsSync(first), '원본 파일을 지웠다');
});
