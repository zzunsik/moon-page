// 임시: #135의 고치기 전과 후를 재는 데만 쓴다. 되돌리는 커밋으로 지운다.
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { powershell } from '../tests/smoke/connections.mjs';
import { makeDataDir, removeDataDir, waitForNoApp } from '../tests/smoke/launch.mjs';
import { watchColors } from '../tests/smoke/window-colors.mjs';

const apps = { before: process.argv[2], after: process.argv[3] };
const key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
const setOs = (os) =>
  powershell(`if (-not (Test-Path '${key}')) { New-Item -Path '${key}' -Force | Out-Null }
    New-ItemProperty -Path '${key}' -Name AppsUseLightTheme -Value ${os === 'light' ? 1 : 0} -PropertyType DWord -Force | Out-Null`);
const fixed = (name, more = {}) => ({ 'theme.follow_os': false, 'theme.name': name, ...more });
const themes = {
  light: fixed('light'),
  dark: fixed('dark'),
  sepia: fixed('sepia'),
  custom: fixed('custom', { 'theme.custom': { background: '#123a5c', text: '#f0f0f0' } }),
  follow: {},
};
const shownAt = { before: [], after: [] };
const settledAt = { before: [], after: [] };
const drawnAt = { before: [], after: [] };
const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];

for (const os of ['light', 'dark']) {
  setOs(os);
  for (const [name, settings] of Object.entries(themes)) {
    const dataDir = makeDataDir();
    watchColors(apps.before, dataDir, 300);
    await waitForNoApp();
    const db = new DatabaseSync(join(dataDir, 'library.db'));
    for (const [k, v] of Object.entries(settings)) {
      db.prepare('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)').run(
        k,
        JSON.stringify(v),
      );
    }
    db.close();
    for (const code of ['before', 'after', 'after', 'before']) {
      const { shown, drawn, inPlace, frames, changes } = watchColors(apps[code], dataDir, 1000);
      await waitForNoApp();
      shownAt[code].push(shown);
      drawnAt[code].push(shown + drawn);
      settledAt[code].push(shown + changes.at(-1).at);
      const line = changes.map(({ at, colors }) => `${at}ms ${colors[0]?.join(':')}`).join(' | ');
      console.log(
        `${code} os=${os} ${name} shown=${shown} drawn=${drawn} inPlace=${inPlace} frames=${frames} | ${line}`,
      );
    }
    removeDataDir(dataDir);
  }
}
for (const code of ['before', 'after']) {
  console.log(
    `median ${code}: shown=${median(shownAt[code])} drawn=${median(drawnAt[code])} settled=${median(settledAt[code])} n=${shownAt[code].length}`,
  );
}
