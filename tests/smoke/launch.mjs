import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Builder, Capabilities } from 'selenium-webdriver';
import { binaryPaths } from 'selenium-webdriver/common/seleniumManager.js';

const windows = process.platform === 'win32';
const application = fileURLToPath(
  new URL(`../../target/debug/moon-page${windows ? '.exe' : ''}`, import.meta.url),
);

// 찍은 화면을 두는 곳. git이 무시하고 CI의 smoke job이 아티팩트로 올린다.
// 지난 실행의 화면을 이번 것으로 잘못 보지 않게 시작할 때 비운다. 앱을 다시 띄우는 시험이 앞서 찍은 것을
// 지우지 않도록 launchApp이 아니라 여기서 한 번만 한다.
const screens = new URL('../../test-results/smoke/', import.meta.url);
rmSync(screens, { recursive: true, force: true });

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

/** 실제 앱을 띄우고 WebDriver, 화면을 찍는 함수, 닫는 함수를 돌려준다. */
export async function launchApp() {
  const args = windows ? ['--native-driver', edgeDriverPath()] : [];
  const tauriDriver = spawn('tauri-driver', args, { stdio: 'inherit' });
  const exited = once(tauriDriver, 'exit');
  const stop = async () => {
    tauriDriver.kill();
    await exited;
  };

  try {
    const server = 'http://127.0.0.1:4444/';
    await waitForPort(`${server}status`);
    const capabilities = new Capabilities({ browserName: 'wry', 'tauri:options': { application } });
    const driver = await new Builder().usingServer(server).withCapabilities(capabilities).build();
    return {
      driver,
      capture: (name) => capture(driver, name),
      close: async () => {
        await driver.quit().finally(stop);
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
