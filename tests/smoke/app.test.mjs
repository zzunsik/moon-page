// 실제 앱 연기 시험. 실행: npm run test:smoke
// 문구를 src/lib/strings/ko.ts에서 가져와 목이 아닌 화면이 실제로 뜨는지 본다.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { launchApp } from './launch.mjs';

const cargo = readFileSync(new URL('../../Cargo.toml', import.meta.url), 'utf8');
const version = /^version = "([^"]+)"/m.exec(cargo)[1];

describe('실제 앱', () => {
  let app;
  before(async () => {
    app = await launchApp();
  });
  after(() => app?.close());

  test('시작 화면이 뜬다', async () => {
    const heading = await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
    assert.equal(await heading.getText(), text('app.name'));
  });

  test('IPC로 받은 버전이 Cargo.toml의 버전과 같다', async () => {
    const line = await app.driver.findElement(By.css('.version'));
    await app.driver.wait(
      until.elementTextIs(line, text('start.version.ready', { version })),
      15_000,
    );
  });

  test('묶은 글꼴을 웹뷰가 불러온다', async () => {
    const loaded = await app.driver.executeAsyncScript(`
      const done = arguments[arguments.length - 1];
      Promise.all(['MaruBuri', 'Pretendard'].map((name) => document.fonts.load('16px ' + name, '가')))
        .then((fonts) => done(fonts.map(([font]) => font?.status ?? '없음')), (e) => done(String(e)));
    `);
    assert.deepEqual(loaded, ['loaded', 'loaded']);
  });

  test('다 뜬 시작 화면을 찍는다', async () => {
    const line = await app.driver.wait(until.elementLocated(By.css('.version')), 15_000);
    await app.driver.wait(
      until.elementTextIs(line, text('start.version.ready', { version })),
      15_000,
    );
    await app.capture('start');
  });

  test('시험용: 화면을 찍은 뒤 일부러 실패한다', () => {
    assert.equal('실패', '성공');
  });
});
