import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Builder, Capabilities } from 'selenium-webdriver';
import { binaryPaths } from 'selenium-webdriver/common/seleniumManager.js';

const windows = process.platform === 'win32';
export const application = fileURLToPath(
  new URL(`../../target/debug/moon-page${windows ? '.exe' : ''}`, import.meta.url),
);

/** 설치된 WebView2 런타임과 버전이 같은 msedgedriver를 찾거나 받는다. */
function edgeDriverPath() {
  // PATH에 있는 드라이버(GitHub 러너)는 Edge 버전이라 WebView2와 다를 수 있다. 사용 통계는 보내지 않는다.
  const args = ['--browser', 'webview2', '--skip-driver-in-path', '--avoid-stats'];
  return binaryPaths([...args, '--output', 'json']).driverPath;
}

async function waitForPort(url) {
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error('tauri-driver가 15초 안에 뜨지 않았습니다.');
}

function appIsRunning() {
  const [command, ...args] = windows
    ? ['tasklist', '/NH', '/FI', 'IMAGENAME eq moon-page.exe']
    : ['pgrep', '-lx', 'moon-page'];
  return spawnSync(command, args, { encoding: 'utf8' }).stdout.includes('moon-page');
}

/** 앱은 하나만 뜬다. 앞의 앱이 남아 있으면 새로 띄운 앱은 그 앱에 인자를 넘기고 바로 끝난다. */
export async function waitForNoApp() {
  for (let i = 0; i < 60; i++) {
    if (!appIsRunning()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Moon Page가 이미 떠 있습니다. 닫고 다시 돌리세요.');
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
 * 실제 앱을 띄우고 WebDriver와 닫는 함수를 돌려준다.
 *
 * 앱은 이 PC의 실제 데이터 폴더 대신 `dataDir`을 쓴다. 넘기지 않으면 새로 만들고 닫을 때 지운다.
 */
export async function launchApp(dataDir) {
  await waitForNoApp();
  const MOON_PAGE_DATA_DIR = dataDir ?? makeDataDir();
  const args = windows ? ['--native-driver', edgeDriverPath()] : [];
  const tauriDriver = spawn('tauri-driver', args, {
    stdio: 'inherit',
    env: { ...process.env, MOON_PAGE_DATA_DIR },
  });
  const exited = once(tauriDriver, 'exit');
  const stop = async () => {
    tauriDriver.kill();
    await exited;
    if (!dataDir) removeDataDir(MOON_PAGE_DATA_DIR);
  };

  try {
    const server = 'http://127.0.0.1:4444/';
    await waitForPort(`${server}status`);
    const capabilities = new Capabilities({ browserName: 'wry', 'tauri:options': { application } });
    const driver = await new Builder().usingServer(server).withCapabilities(capabilities).build();
    return {
      driver,
      close: async () => {
        await driver.quit().finally(stop);
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
