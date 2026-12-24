#!/usr/bin/env node
// 고정한 Linux 이미지 안의 브라우저로 스크린샷을 찍어 기준 이미지와 비교한다(#11).
// 사용: node scripts/ui-shots.mjs [--update]
//   --update는 기준 이미지를 다시 만든다. 화면을 일부러 바꾼 PR에서만 쓴다(AGENTS.md "화면 작업").
// 화면 서버와 시험은 이 컴퓨터에서 돌고 브라우저만 이미지 안에서 돈다. 그래서 어느 OS에서든 CI와 같은 그림이 나온다.
// 종료 코드: 0 통과(CI가 아닌 곳에서 Docker가 없어 건너뛴 것 포함), 1 실패.

import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

// package.json의 @playwright/test와 같은 버전이어야 한다(scripts/ci-workflow.test.mjs가 확인).
export const IMAGE =
  'mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199';

const root = fileURLToPath(new URL('../', import.meta.url));
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

async function waitForServer(url) {
  for (let i = 0; i < 120; i++) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error('브라우저 서버가 60초 안에 뜨지 않았습니다.');
}

async function main() {
  const update = process.argv.includes('--update');
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
    const required = update || process.env.CI;
    console.error(
      `Docker가 없거나 꺼져 있어 스크린샷을 비교하지 않았습니다.${required ? '' : ' CI가 같은 비교를 합니다.'}`,
    );
    return required ? 1 : 0;
  }

  // 이미지에는 브라우저만 있어 저장소의 playwright-core로 서버를 띄운다.
  // --unsafe가 없으면 서버가 playwright.config.ts의 브라우저 인자(launchOptions.args)를 말없이 버린다(#99).
  // --unsafe인 서버에 붙으면 컨테이너 안의 아무 프로그램이나 실행할 수 있다. 이 컴퓨터에서만 붙을 수 있는
  // 주소로 열고, 브라우저에 열린 다른 사이트가 붙지 못하게 경로를 매번 새로 정한다. 경로가 다르면 거절된다.
  const path = `/${randomUUID()}`;
  const container = docker(
    ...['run', '--detach', '--rm', '--init', '--ipc=host', '--platform=linux/amd64'],
    ...['--publish=127.0.0.1::3000', '--user=pwuser'],
    `--volume=${root}node_modules/playwright-core:/playwright-core:ro`,
    ...[IMAGE, 'node', '/playwright-core/cli.js', 'run-server', '--port=3000', '--host=0.0.0.0'],
    ...['--unsafe', `--path=${path}`],
  );
  try {
    const address = docker('port', container, '3000').split('\n')[0];
    await waitForServer(`http://${address}`);
    const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'));
    const args = [cli, 'test', ...(update ? ['--update-snapshots=changed'] : [])];
    const env = { ...process.env, UI_SHOTS_WS_ENDPOINT: `ws://${address}${path}` };
    return spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' }).status ?? 1;
  } finally {
    docker('rm', '--force', container);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main();
}
