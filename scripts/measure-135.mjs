// 임시: #135의 고치기 전과 후를 재는 데만 쓴다. 되돌리는 커밋으로 지운다.
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { powershell } from '../tests/smoke/connections.mjs';
import { makeDataDir, removeDataDir, waitForNoApp } from '../tests/smoke/launch.mjs';
import { watchColors } from '../tests/smoke/window-colors.mjs';

const [app, repeat = '2'] = process.argv.slice(2);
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

for (const os of ['light', 'dark']) {
  setOs(os);
  for (const [name, settings] of Object.entries(themes)) {
    const dataDir = makeDataDir();
    if (name !== 'follow') {
      watchColors(app, dataDir, 300);
      await waitForNoApp();
      const db = new DatabaseSync(join(dataDir, 'library.db'));
      for (const [k, v] of Object.entries(settings)) {
        db.prepare('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)').run(
          k,
          JSON.stringify(v),
        );
      }
      db.close();
    }
    for (let i = 0; i < Number(repeat); i++) {
      const { shown, frames, changes } = watchColors(app, dataDir, 2500);
      await waitForNoApp();
      console.log(`${os} ${name} shown=${shown} frames=${frames}`);
      for (const { at, colors } of changes.slice(0, 14)) {
        console.log(
          `    ${at}ms ${colors
            .slice(0, 4)
            .map(([c, p]) => `${c}:${p}`)
            .join(' ')}`,
        );
      }
    }
    removeDataDir(dataDir);
  }
}
