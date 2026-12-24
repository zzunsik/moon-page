// 앱을 켤 때 창에 나오는 바탕색(#135). Windows의 앱 밝기와 WebView2의 정책을 바꾸므로 CI에서만 돈다.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import { powershell } from './connections.mjs';
import { application, makeDataDir, removeDataDir, waitForNoApp } from './launch.mjs';
import { watchColors } from './window-colors.mjs';

const ci = Boolean(process.env.CI) && process.platform === 'win32';

/** 설정 앱의 "앱 모드". 1이면 밝게, 0이면 어둡게다. */
const lightApps = {
  key: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize',
  name: 'AppsUseLightTheme',
  type: 'DWord',
};
/** 앱의 WebView2에 넘길 인자. 관리자 권한으로 도는 러너에서는 환경 변수로 넘길 수 없다(ci.yml의 smoke). */
const webviewArguments = {
  key: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments',
  name: 'moon-page.exe',
  type: 'String',
};

/** 레지스트리 값. 없으면 빈 문자열이다. */
const read = ({ key, name }) =>
  powershell('(Get-ItemProperty -Path $env:KEY -ErrorAction SilentlyContinue).($env:NAME)', {
    KEY: key,
    NAME: name,
  });
/** 레지스트리 값을 바꾼다. 빈 문자열이면 지운다. */
const write = ({ key, name, type }, value) =>
  powershell(
    `$ErrorActionPreference = 'Stop'
    if (-not (Test-Path $env:KEY)) { New-Item -Path $env:KEY -Force | Out-Null }
    if ($env:VALUE) { New-ItemProperty -Path $env:KEY -Name $env:NAME -Value $env:VALUE -PropertyType $env:TYPE -Force | Out-Null }
    else { Remove-ItemProperty -Path $env:KEY -Name $env:NAME -ErrorAction SilentlyContinue }
    exit 0 # 없는 값을 지우면 실패로 끝난다`,
    { KEY: key, NAME: name, TYPE: type, VALUE: String(value) },
  );

// docs/DESIGN.md 3.1절의 --bg
const [light, dark, sepia] = ['#fbf8f1', '#1e1b17', '#f1e7d0'];
const fixed = (name) => ({ 'theme.follow_os': false, 'theme.name': name });

describe('실제 앱을 켤 때의 바탕색', { skip: !ci }, () => {
  let dataDir;
  let originalOs;
  let originalArguments;
  before(async () => {
    originalOs = read(lightApps);
    originalArguments = read(webviewArguments);
    dataDir = makeDataDir();
    watchColors(application, dataDir, 300); // 저장소를 만든다
    await waitForNoApp();
  });
  after(() => {
    write(lightApps, originalOs);
    write(webviewArguments, originalArguments);
    removeDataDir(dataDir);
  });

  /** 앱이 꺼진 동안 테마와 창 상태를 저장하고, 앱을 켜서 창의 색을 잰다. */
  const start = async (os, settings, { length = 1_500, ...how } = {}) => {
    write(lightApps, os === 'light' ? 1 : 0);
    const db = new DatabaseSync(join(dataDir, 'library.db'));
    try {
      db.exec(`DELETE FROM setting WHERE key LIKE 'theme.%' OR key = 'window.state'`);
      const insert = db.prepare('INSERT INTO setting (key, value) VALUES (?, ?)');
      for (const [key, value] of Object.entries(settings)) insert.run(key, JSON.stringify(value));
    } finally {
      db.close();
    }
    const watched = watchColors(application, dataDir, length, how);
    await waitForNoApp();
    return watched;
  };
  /** 색이 바뀐 때마다 가장 넓은 색이 `expected`인지 본다. */
  const staysOn = ({ frames, changes }, expected) => {
    const seen = JSON.stringify(changes);
    assert.ok(frames >= 50, `${frames}번밖에 재지 못했다`);
    assert.deepEqual(
      changes[0].colors,
      [[expected, 100]],
      `뜰 때부터 ${expected}여야 한다: ${seen}`,
    );
    for (const { at, colors } of changes) {
      assert.equal(colors[0]?.[0], expected, `${at}ms에 다른 바탕이 나왔다: ${seen}`);
    }
  };

  for (const [name, os, settings, expected] of [
    ['밝게', 'dark', fixed('light'), light],
    ['어둡게', 'light', fixed('dark'), dark],
    ['세피아', 'dark', fixed('sepia'), sepia],
    ['세피아', 'light', fixed('sepia'), sepia],
    [
      '사용자 색',
      'dark',
      { ...fixed('custom'), 'theme.custom': { background: '#c8dcf0', text: '#102030' } },
      '#c8dcf0',
    ],
    ['저장한 테마 없음', 'dark', {}, dark],
    ['저장한 테마 없음', 'light', {}, light],
    ['OS를 따르고 어두울 때 세피아', 'dark', { 'theme.dark_pair': 'sepia' }, sepia],
  ]) {
    test(`창이 뜰 때부터 고른 바탕색만 나온다: ${name}, Windows ${os}`, async () => {
      const watched = await start(os, settings);
      staysOn(watched, expected);
      assert.ok(watched.changes.length > 1, '서재가 그려지지 않았다');
      assert.equal(watched.inPlace, true);
    });
  }

  test('최대화한 창으로 켜도 고른 바탕색만 나온다', async () => {
    const maximized = { x: 40, y: 30, width: 820, height: 620, maximized: true };
    const watched = await start('dark', { ...fixed('light'), 'window.state': maximized });
    assert.ok(watched.width > 820, `최대화하지 않았다: ${watched.width}`);
    staysOn(watched, light);
    assert.ok(watched.changes.length > 1, '서재가 그려지지 않았다');
    assert.equal(watched.inPlace, true);
  });

  test('마우스로 누르지 않아도 키보드를 쓸 수 있다: F1을 누르면 단축키 목록이 뜬다', async () => {
    const { changes } = await start('light', fixed('light'), { length: 3_000, key: 0x70 });
    const seen = JSON.stringify(changes);
    const last = changes.at(-1);
    assert.ok(last.at > 1_500, `키를 누른 뒤 달라지지 않았다: ${seen}`);
    assert.notEqual(last.colors[0][0], light, `목록 뒤의 서재가 어두워지지 않았다: ${seen}`);
  });

  test('화면의 스크립트가 돌지 않아도 창은 고른 바탕색으로 뜨고 닫힌다', async () => {
    write(webviewArguments, `${originalArguments} --blink-settings=scriptEnabled=false`);
    try {
      // 화면이 알리지 않아도 2초 뒤에는 웹뷰가 제자리로 온다.
      const watched = await start('dark', fixed('sepia'), { length: 2_500 });
      assert.equal(watched.visible, true);
      staysOn(watched, sepia);
      assert.equal(watched.changes.length, 1, '화면이 그려져 실패를 흉내 내지 못했다');
      assert.equal(watched.inPlace, true);
    } finally {
      write(webviewArguments, originalArguments);
    }
  });

  test('화면을 그리기 전에 웹뷰가 죽어도 창은 고른 바탕색으로 남고 닫힌다', async () => {
    const watched = await start('dark', fixed('sepia'), { length: 2_500, killWebview: true });
    assert.equal(watched.visible, true);
    staysOn(watched, sepia);
    assert.equal(watched.changes.length, 1, '화면이 그려져 실패를 흉내 내지 못했다');
  });

  test('저장소를 열지 못하면 Windows의 밝기를 따른 바탕색으로 뜬다', async () => {
    const broken = makeDataDir();
    try {
      writeFileSync(join(broken, 'library.db'), 'SQLite 파일이 아니다');
      write(lightApps, 0);
      const { changes } = watchColors(application, broken, 1_500);
      await waitForNoApp();
      assert.deepEqual(changes[0].colors, [[dark, 100]], JSON.stringify(changes));
    } finally {
      removeDataDir(broken);
    }
  });
});
