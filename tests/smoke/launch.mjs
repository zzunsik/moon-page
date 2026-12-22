import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Builder, Capabilities } from 'selenium-webdriver';
import { binaryPaths } from 'selenium-webdriver/common/seleniumManager.js';

const windows = process.platform === 'win32';
const application = fileURLToPath(
  new URL(`../../target/debug/moon-page${windows ? '.exe' : ''}`, import.meta.url),
);

/** 설치된 WebView2 런타임과 버전이 같은 msedgedriver를 찾거나 받는다. */
function edgeDriverPath() {
  return binaryPaths(['--browser', 'webview2', '--output', 'json']).driverPath;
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

/** 실제 앱을 띄우고 WebDriver와 닫는 함수를 돌려준다. */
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
      close: async () => {
        await driver.quit().finally(stop);
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
