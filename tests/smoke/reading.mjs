// 실제 앱에서 지어낸 책을 여는 도구(#66).

import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { application } from './launch.mjs';

/** 장마다 `lines`문단인 책을 만든다. 내용이 같으면 같은 책으로 보므로 문단에 제목을 넣는다. */
export function writeBook(folder, title, { chapters = 3, lines = 40 } = {}) {
  const path = join(folder, `${title}.txt`);
  const parts = Array.from({ length: chapters }, (_, chapter) => {
    const body = Array.from(
      { length: lines },
      (_, i) => `${chapter * lines + i + 1}번째 등불이 ${title}에 켜졌다.`,
    );
    return [`제${chapter + 1}화 ${title}의 밤`, ...body].join('\n\n');
  });
  writeFileSync(path, `${parts.join('\n\n\n')}\n`);
  return path;
}

const button = (key, values) => By.xpath(`//button[normalize-space()='${text(key, values)}']`);

export async function click(driver, key) {
  const found = until.elementLocated(button(key));
  await (await driver.wait(found, 15_000, `단추가 없다: ${text(key)}`)).click();
}

/** 지금 화면에 온전히 보이는 문단의 번호. */
export const shown = (driver) =>
  driver.executeScript(`
    return [...document.querySelectorAll('main [data-p]')]
      .filter((each) => {
        const { left, right, top, bottom } = each.getBoundingClientRect();
        return !each.closest('.clip.hidden') && each.checkVisibility({ visibilityProperty: true })
          && left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
      })
      .map((each) => parseInt(each.textContent, 10))
      .filter(Boolean);
  `);

/** 앱이 떠 있을 때 탐색기에서 파일을 연 것처럼 책을 연다. */
export async function openBook(driver, dataDir, path) {
  await promisify(execFile)(application, [path], {
    timeout: 15_000,
    env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
  });
  const title = basename(path, '.txt');
  const opened = async () =>
    (await driver.executeScript(`return document.querySelector('main h1')?.textContent`)) ===
      title && (await shown(driver)).length > 0;
  await driver.wait(opened, 15_000, `책이 열리지 않았다: ${title}`);
  await driver.executeAsyncScript(
    'const done = arguments[0]; document.fonts.ready.then(() => done());',
  );
}

/** 웹뷰에서 명령을 부른다. */
export async function invoke(driver, command, args = {}) {
  const { value, error } = await driver.executeAsyncScript(
    `const [command, args, done] = arguments;
     window.__TAURI_INTERNALS__.invoke(command, args)
       .then((value) => done({ value }), (error) => done({ error }));`,
    command,
    args,
  );
  if (error !== undefined) throw new Error(`${command}: ${JSON.stringify(error)}`);
  return value;
}
