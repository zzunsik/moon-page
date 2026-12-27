// 설치기의 문구를 바꾸는 언어 파일을 Tauri의 것과 견준다(#181). `customLanguageFiles`는 파일을 통째로 바꿔서,
// 빠진 문구는 빈칸으로 나오고 Tauri를 올려도 옛 글이 남는다. 실제 창은 tests/installer/가 CI에서 본다.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  namedButtons,
  parseStrings,
  pinnedStrings,
  QUESTION,
  saysAppCloses,
  saysHowToStop,
  shownText,
} from '../tests/installer/app-running.mjs';

const root = new URL('../', import.meta.url);
const tauri = new URL('src-tauri/', root);
const readJson = (path, base = root) => JSON.parse(readFileSync(new URL(path, base), 'utf8'));

// `build:installer`가 합쳐 쓰는 설정. 뒤의 것이 앞의 것을 덮는다.
const nsis = Object.assign(
  {},
  ...['tauri.conf.json', 'tauri.windows.conf.json', 'windows/installer.conf.json']
    .filter((path) => existsSync(new URL(path, tauri)))
    .map((path) => readJson(path, tauri).bundle?.windows?.nsis),
);
const custom = nsis.customLanguageFiles ?? {};
const ownStrings = (language) =>
  parseStrings(readFileSync(new URL(custom[language], tauri), 'utf8'), language);

const korean = pinnedStrings('Korean');

test('견주는 문구는 package-lock.json에 고정한 Tauri CLI의 것이다', () => {
  const { packages } = readJson('package-lock.json');
  assert.equal(korean.version, packages['node_modules/@tauri-apps/cli'].version);
  assert.equal(korean.strings.dontUninstall, '제거하지 않기');
});

test('앱이 켜져 있을 때 묻는 글은 단추를 부르지 않고, 앱이 닫힌다는 것과 그만두는 방법을 알린다', () => {
  const strings = custom.Korean ? ownStrings('Korean') : korean.strings;
  const text = shownText(strings[QUESTION] ?? '', { PRODUCTNAME: 'Moon Page' });
  assert.deepEqual(
    { named: namedButtons(text), closes: saysAppCloses(text), stop: saysHowToStop(text) },
    { named: [], closes: true, stop: true },
    text,
  );
});

test('그 밖의 설치 화면은 고정한 Tauri의 글과 틀을 그대로 쓴다', () => {
  assert.deepEqual(nsis.languages, ['Korean']);
  assert.equal(nsis.template, undefined);
  // 언어 이름이 `languages`와 다르면 Tauri가 알리지 않고 파일을 버린다.
  assert.deepEqual(
    Object.keys(custom).filter((language) => !nsis.languages.includes(language)),
    [],
  );
  for (const language of Object.keys(custom)) {
    const pinned = pinnedStrings(language);
    const own = ownStrings(language);
    assert.ok(own[QUESTION], `${custom[language]}에 ${QUESTION}이 없다`);
    assert.deepEqual(
      { ...own, [QUESTION]: '' },
      { ...pinned.strings, [QUESTION]: '' },
      `${custom[language]}이 Tauri CLI ${pinned.version}의 문구와 다르다`,
    );
  }
});

test('글을 보는 도우미가 맞는 글과 틀린 글을 가른다', () => {
  const check = (text) => [namedButtons(text), saysAppCloses(text), saysHowToStop(text)];
  for (const text of [
    '계속하면 앱을 닫습니다. 그만두려면 이 창을 닫으세요.',
    '앱이 켜져 있습니다.\n계속하면 앱이 종료됩니다.\n원하지 않으면 Esc를 누르세요.',
  ]) {
    assert.deepEqual(check(text), [[], true, true], text);
  }
  assert.deepEqual(check(pinnedStrings('English').strings[QUESTION])[0], ['OK']);
  assert.deepEqual(namedButtons('확인이나 취소를, Cancel을 누르세요'), ['Cancel', '확인', '취소']);
  assert.deepEqual(namedButtons('Abbrechen을 누르세요', ['Abbrechen', 'Weiter']), ['Abbrechen']);
  assert.deepEqual(check('앱이 켜져 있습니다. 그만두려면 이 창을 닫으세요.'), [[], false, true]);
  assert.deepEqual(check('앱을 먼저 닫아 주세요.'), [[], false, false]);
  assert.deepEqual(check('계속하면 앱을 닫습니다.'), [[], true, false]);
});
