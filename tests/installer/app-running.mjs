// 앱이 켜져 있을 때 묻는 창의 글을 보는 도우미(#181). 문장은 정하지 않고 갖춰야 할 것만 본다. 실제 창은
// installer.test.mjs가, 저장소의 언어 파일은 scripts/installer-text.test.mjs가 이것으로 본다.

import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);

/** 이 창에 쓰는 문구의 이름. 설치와 제거가 같은 것을 쓴다(Tauri의 `CheckIfAppIsRunning`). */
export const QUESTION = 'appRunningOkKill';

/** 묻는 창의 단추. 글자는 설치 파일이 아니라 Windows의 언어를 따른다. */
const buttons = { OK: /\bok(ay)?\b/i, Cancel: /\bcancel\b/i, 확인: /확인/, 취소: /취소/ };

/** 글이 부르는 단추 이름. `shown`은 실제 창에 보이는 단추의 글자다. */
export function namedButtons(text, shown = []) {
  const known = Object.keys(buttons).filter((name) => buttons[name].test(text));
  return [...new Set([...known, ...shown.filter((name) => text.includes(name))])];
}

const sentences = (text) => text.split(/[.!?\n]+/);

/** 앱이 닫힌다고 알리는가. "이 창을 닫으세요"나 "먼저 닫아 주세요"는 앱이 닫힌다는 말이 아니다. */
export const saysAppCloses = (text) =>
  sentences(text.replace(/창을?\s*닫[가-힣]*/g, '')).some(
    (each) => /닫|종료|끕|끄|꺼/.test(each) && !/지 않|(세요|시오)\s*$/.test(each),
  );

/** 그만두는 방법을 알리는가. 단추 이름을 빼면 창을 닫거나 Esc를 누르는 것뿐이다. */
export const saysHowToStop = (text) =>
  sentences(text).some(
    (each) => /그만|중단|멈추|않으려면|싶지 않|원하지 않/.test(each) && /창|esc/i.test(each),
  );

/** NSIS 언어 파일의 `LangString`. 같은 이름이 두 번 나오면 오류다. */
export function parseStrings(source, language) {
  const line = /^[ \t]*LangString[ \t]+(\w+)[ \t]+\$\{LANG_(\w+)\}[ \t]+"((?:\$\\"|[^"\r\n])*)"/gm;
  const strings = {};
  for (const [, name, id, text] of source.matchAll(line)) {
    if (id !== language.toUpperCase()) throw new Error(`${name}의 언어가 ${language}가 아니다`);
    if (name in strings) throw new Error(`${name}이 두 번 나온다`);
    strings[name] = text;
  }
  return strings;
}

/** 깔린 Tauri CLI에 든 언어 파일의 문구. 설치 파일을 만들 때 쓰는 바로 그 글이라 버전을 올리면 따라 바뀐다. */
export function pinnedStrings(language) {
  const scope = new URL('node_modules/@tauri-apps/', root);
  const folder = readdirSync(scope).find((name) => name.startsWith('cli-'));
  const dir = new URL(`${folder}/`, scope);
  const { version } = JSON.parse(readFileSync(new URL('package.json', dir), 'utf8'));
  const file = readdirSync(dir).find((name) => name.endsWith('.node'));
  // latin1은 바이트를 그대로 두므로 실행 파일에서 자리를 찾을 수 있다.
  const binary = readFileSync(new URL(file, dir)).toString('latin1');
  const line = `LangString \\w+ \\$\\{LANG_${language.toUpperCase()}\\} "(?:\\$\\\\"|[^"\\r\\n])*"\\s*`;
  const found = binary.match(new RegExp(`(?:${line})+`, 'g')) ?? [];
  if (found.length !== 1) {
    throw new Error(`Tauri CLI ${version}에서 ${language} 문구를 ${found.length}곳에서 찾았다`);
  }
  return { version, strings: parseStrings(Buffer.from(found[0], 'latin1').toString(), language) };
}

/** 창에 보이는 글. `values`는 설치기가 채우는 `${이름}`의 값이다. */
export const shownText = (source, values) =>
  source
    .replace(/\{\{product_name\}\}/g, values.PRODUCTNAME)
    .replace(/\$\{(\w+)\}/g, (whole, name) => values[name] ?? whole)
    .replace(/\$\\r/g, '')
    .replace(/\$\\n/g, '\n');
