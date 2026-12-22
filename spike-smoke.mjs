import { spawn, spawnSync, execSync } from 'node:child_process';
import { Builder, Capabilities } from 'selenium-webdriver';
import { binaryPaths } from 'selenium-webdriver/common/seleniumManager.js';
const mode = process.argv[2];
const application = process.cwd() + '\\target\\debug\\moon-page.exe';
const edge = binaryPaths(['--browser', 'webview2', '--output', 'json']).driverPath;
const td = execSync('where tauri-driver').toString().split(/\r?\n/)[0];
console.log(mode, edge, td);
if (mode === 'runas')
  console.log(spawnSync('runas', ['/trustlevel:0x20000', `"\\"${td}\\" --native-driver \\"${edge}\\""`], { windowsVerbatimArguments: true, encoding: 'utf8' }));
else spawn(td, ['--native-driver', edge], { stdio: 'inherit' });
for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:4444/status'); console.log('up'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
const timer = setTimeout(() => {
  console.log(spawnSync('powershell', ['-c', "Get-CimInstance Win32_Process | ? Name -match 'moon-page|msedgewebview2|tauri-driver|msedgedriver' | % { $_.Name + ' :: ' + $_.CommandLine.Substring(0,[Math]::Min(700,$_.CommandLine.Length)) }"], { encoding: 'utf8' }).stdout);
}, 15000);
try {
  const d = await new Builder().usingServer('http://127.0.0.1:4444/').withCapabilities(new Capabilities({ browserName: 'wry', 'tauri:options': { application } })).build();
  await new Promise((r) => setTimeout(r, 3000));
  console.log('RESULT', mode, await d.executeScript('return document.body.innerText'));
  await d.quit();
} catch (e) { console.log('RESULT', mode, 'FAIL', String(e).slice(0, 200)); }
clearTimeout(timer);
spawnSync('taskkill', ['/F', '/T', '/IM', 'tauri-driver.exe']);
process.exit(0);
