import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Builder, Capabilities } from 'selenium-webdriver';
import { binaryPaths } from 'selenium-webdriver/common/seleniumManager.js';

const windows = process.platform === 'win32';
export const application = fileURLToPath(
  new URL(`../../target/debug/moon-page${windows ? '.exe' : ''}`, import.meta.url),
);

// 찍은 화면을 두는 곳. git이 무시하고 CI의 smoke job이 아티팩트로 올린다. 시험 파일마다 이 모듈을 따로
// 불러오므로 여기서 비우지 않는다. scripts/smoke.mjs가 시험을 시작할 때 한 번 비운다.
const screens = new URL('../../test-results/smoke/', import.meta.url);

/** 설치된 WebView2 런타임과 버전이 같은 msedgedriver를 찾거나 받는다. */
function edgeDriverPath() {
  // PATH에 있는 드라이버(GitHub 러너)는 Edge 버전이라 WebView2와 다를 수 있다. 사용 통계는 보내지 않는다.
  const args = ['--browser', 'webview2', '--skip-driver-in-path', '--avoid-stats'];
  return binaryPaths([...args, '--output', 'json']).driverPath;
}

/** tauri-driver와 msedgedriver가 듣는 포트. tauri-driver의 기본값이다. */
const driverPort = 4444;
const nativeDriverPort = 4445;

const appName = 'moon-page';
const driverNames = ['tauri-driver', windows ? 'msedgedriver' : 'WebKitWebDriver'];

/** `check`가 참이 될 때까지 기다린다. 시간이 지나면 false를 돌려준다. */
async function waitFor(check, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}

/**
 * 지금 화면을 test-results/smoke/<name>.png로 저장한다. 화면이 쓰는 글꼴이 다 온 뒤에 찍는다.
 * 글자나 IPC 응답은 화면마다 다르므로 부르는 시험이 먼저 기다린다.
 */
async function capture(driver, name) {
  const fonts = await driver.executeAsyncScript(`
    const done = arguments[arguments.length - 1];
    document.body.getBoundingClientRect(); // 레이아웃을 끝내 필요한 글꼴을 모두 부르게 한다
    document.fonts.ready.then(() => done([...document.fonts]
      .filter((font) => font.status !== 'unloaded')
      .map((font) => [font.family, font.weight, font.status].join(' '))), (e) => done([String(e)]));
  `);
  assert.ok(fonts.length > 0, '화면이 묶은 글꼴을 하나도 부르지 않았다');
  assert.deepEqual(
    fonts.filter((font) => !font.endsWith(' loaded')),
    [],
    '불러오지 못한 글꼴이 있다',
  );
  const png = await driver.takeScreenshot();
  mkdirSync(screens, { recursive: true });
  writeFileSync(new URL(`${name}.png`, screens), png, 'base64');
}

function isRunning(name) {
  const [command, ...args] = windows
    ? ['tasklist', '/NH', '/FI', `IMAGENAME eq ${name}.exe`]
    : ['pgrep', '-lx', name];
  return spawnSync(command, args, { encoding: 'utf8' }).stdout.includes(name);
}

/** 떠 있는 앱과 드라이버의 프로세스 이름. */
export function runningProcesses() {
  return [appName, ...driverNames].filter(isRunning);
}

/** 앱은 하나만 뜬다. 앞의 앱이 남아 있으면 새로 띄운 앱은 그 앱에 인자를 넘기고 바로 끝난다. */
export async function waitForNoApp() {
  if (await waitFor(() => !isRunning(appName))) return;
  throw new Error('Moon Page가 이미 떠 있습니다. 닫고 다시 돌리세요.');
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host: '127.0.0.1' }, () => server.close(() => resolve(true)));
  });
}

/** 드라이버가 쓸 포트가 비기를 기다린다. 차 있으면 msedgedriver가 뜨지 못한다. */
export async function waitForFreePorts(timeout) {
  for (const port of [driverPort, nativeDriverPort]) {
    if (await waitFor(() => portIsFree(port), timeout)) continue;
    throw new Error(
      `드라이버를 띄우지 못했습니다(앱은 띄우지 않았습니다). 다른 프로세스가 ${port} 포트를 쓰고 있습니다.`,
    );
  }
}

/** tauri-driver가 msedgedriver의 응답을 전해 줄 때까지 기다린다. */
async function waitForDriver(url, exited) {
  let exit;
  exited.then(
    ([code, signal]) => (exit = `tauri-driver가 끝났습니다(${code ?? signal})`),
    (error) => (exit = `tauri-driver를 실행하지 못했습니다(${error.message})`),
  );
  const answers = () =>
    fetch(url, { signal: AbortSignal.timeout(5_000) }).then(
      () => true,
      () => false,
    );
  if ((await waitFor(async () => (await answers()) || exit)) && !exit) return;
  throw new Error(
    `드라이버를 띄우지 못했습니다(앱은 띄우지 않았습니다). ${exit ?? '15초 안에 응답하지 않았습니다'}.`,
  );
}

/** 시험용 데이터 폴더를 만든다. */
export function makeDataDir() {
  return mkdtempSync(join(tmpdir(), 'moon-page-smoke-'));
}

/** 시험용 데이터 폴더를 지운다. Windows에서는 앱이 끝난 직후에 파일이 잠겨 있을 수 있어 잠시 다시 해 본다. */
export function removeDataDir(dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}

/**
 * WebView2의 데이터 폴더를 만든다. 정해 주지 않으면 msedgedriver가 C:에 만드는데, GitHub 러너의 C:는 이따금 느려져
 * 첫 화면이 15초를 넘기기도 한다. `RUNNER_TEMP`는 다른 드라이브에 있다(#145).
 */
function makeWebviewDir() {
  return mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'moon-page-webview-'));
}

/**
 * WebView2의 데이터 폴더를 지운다. 앱이 끝난 뒤에도 WebView2의 프로세스가 잠시 파일을 쥐고 있을 수 있다. 끝내
 * 지우지 못한 것은 앱의 잘못이 아니므로 시험을 실패시키지 않고 알리기만 한다.
 */
export function removeWebviewDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    console.error(`WebView2 데이터 폴더를 지우지 못했습니다(${error.code}): ${dir}`);
  }
}

/**
 * 실제 앱을 띄우고 WebDriver, 화면을 찍는 함수, 닫는 함수, WebView2의 데이터 폴더를 돌려준다.
 *
 * 앱은 이 PC의 실제 데이터 폴더 대신 `dataDir`을 쓴다. 넘기지 않으면 새로 만들고 닫을 때 지운다.
 * WebView2의 데이터 폴더는 켤 때마다 새로 만들고 닫을 때 지운다. `dataDir`로 다시 켰을 때 이어지는 것은 앱이
 * 저장한 것뿐이다.
 * `portTimeout`은 드라이버의 포트가 비기를 기다리는 시간(ms)이다. `app`은 띄울 실행 파일이다. 성능
 * 측정(scripts/perf-app.mjs)은 연기 시험의 디버그 빌드 대신 계측 빌드를 띄운다.
 */
export async function launchApp(dataDir, { portTimeout, app = application } = {}) {
  await waitForNoApp();
  await waitForFreePorts(portTimeout);
  const args = windows ? ['--native-driver', edgeDriverPath()] : [];
  // 데이터 폴더보다 먼저 만든다. 만들지 못해도 남는 폴더가 없다.
  const webviewDir = makeWebviewDir();
  const MOON_PAGE_DATA_DIR = dataDir ?? makeDataDir();
  const tauriDriver = spawn('tauri-driver', args, {
    stdio: 'inherit',
    env: { ...process.env, MOON_PAGE_DATA_DIR },
  });
  const exited = once(tauriDriver, 'exit');
  const stop = async () => {
    let failure;
    try {
      tauriDriver.kill();
      await exited;
      // msedgedriver와 앱은 tauri-driver가 끝난 뒤에 따로 끝난다. 남아 있으면 포트를 쥐고 있어 다음 드라이버가 뜨지 못한다.
      if (!(await waitFor(() => runningProcesses().length === 0))) {
        throw new Error(`닫은 뒤에도 프로세스가 남았습니다: ${runningProcesses().join(', ')}`);
      }
    } catch (error) {
      failure = error;
    }
    removeWebviewDir(webviewDir);
    try {
      if (!dataDir) removeDataDir(MOON_PAGE_DATA_DIR);
    } catch (error) {
      failure ??= error; // 남은 프로세스가 파일을 쥐고 있으면 지우지 못한다. 앞의 까닭을 가리지 않는다
    }
    if (failure) throw failure;
  };

  try {
    const server = `http://127.0.0.1:${driverPort}/`;
    await waitForDriver(`${server}status`, exited);
    const capabilities = new Capabilities({
      browserName: 'wry',
      // Linux의 tauri-driver는 webviewOptions를 무시한다.
      'tauri:options': { application: app, webviewOptions: { userDataFolder: webviewDir } },
    });
    const driver = await new Builder()
      .usingServer(server)
      .withCapabilities(capabilities)
      .build()
      .catch((cause) => {
        throw new Error(`드라이버는 떴지만 앱을 열지 못했습니다: ${cause.message}`, { cause });
      });
    return {
      driver,
      capture: (name) => capture(driver, name),
      webviewDir,
      close: async () => {
        await driver.quit().finally(stop);
      },
    };
  } catch (error) {
    await stop().catch((left) => console.error(left)); // 처음 난 오류를 가리지 않는다
    throw error;
  }
}
