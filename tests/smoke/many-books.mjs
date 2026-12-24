// 서재가 화면 근처의 칸만 그릴 만큼 책을 넣는다(#132). 100칸까지는 모두 그린다.

import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { application } from './launch.mjs';

/** 떠 있는 앱에 책 110권을 한꺼번에 넣는다. 서재가 떠 있어야 한다. 서재의 전체 권수를 돌려준다. */
export async function addManyBooks(driver, dataDir, folder) {
  const before = await driver.executeScript(`return document.querySelectorAll('main li').length`);
  const paths = Array.from({ length: 110 }, (_, i) => {
    const path = join(folder, `외딴섬 ${101 + i}.txt`);
    writeFileSync(path, `${101 + i}번째 섬에는 등대가 하나 있었다.\n\n밤마다 배가 지나갔다.`);
    return path;
  });
  await promisify(execFile)(application, paths, {
    timeout: 15_000,
    env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
  });
  const count = before + paths.length;
  await driver.wait(
    async () => (await drawnBooks(driver))[0]?.count === count,
    30_000,
    `서재가 ${count}권이 되지 않았다`,
  );
  return count;
}

/** 그려 둔 칸의 번호, 전체 수, 제목을 차례대로 준다. */
export const drawnBooks = (driver) =>
  driver.executeScript(`
    return [...document.querySelectorAll('main li')].map((cell) => ({
      position: Number(cell.getAttribute('aria-posinset')),
      count: Number(cell.getAttribute('aria-setsize')),
      title: cell.querySelector('.open > .title').textContent,
    }));`);

/** `position`번째 칸이 창 가운데에 올 때까지 내린다. 그리지 않은 칸은 자리를 어림해 두었다가 그리면서 맞춘다. */
export const scrollToBook = (driver, position) =>
  driver.wait(
    () =>
      driver.executeScript(
        `
        const cell = document.querySelector('main li[aria-posinset="' + arguments[0] + '"]');
        if (!cell) {
          scrollBy(0, innerHeight / 2);
          return false;
        }
        const { top, bottom } = cell.getBoundingClientRect();
        if (top >= 0 && bottom <= innerHeight) return true;
        cell.scrollIntoView({ block: 'center' });
        return false;`,
        position,
      ),
    15_000,
    `${position}번째 칸이 보이지 않는다`,
  );
