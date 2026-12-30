import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { SettingsPatch } from '../ipc/commands';
import { mockSaveSettings, mockSettings } from '../ipc/mock/settings';
import type { Settings } from '../ipc/types/Settings';
import { ComposedKey } from '../keys/composed-key';
import { editsText, moveKey, turnKey, winsOverControl, yieldsToControl } from '../reader/keys';
import { sections } from '../keys/key-map';
import { alerts } from './alerts.svelte';
import { keys } from './keys.svelte';
import { settings } from './settings.svelte';

let stored: Settings;
let sent: SettingsPatch[];
let fails: boolean;

const start = async (custom: Settings['keys.custom'] = {}) => {
  stored = { ...mockSettings, 'keys.custom': custom };
  await settings.load();
};
beforeEach(() => {
  sent = [];
  fails = false;
  settings.current = null;
  mockIPC(async (cmd, args) => {
    if (cmd === 'settings_get') return stored;
    const { patch } = args as { patch: SettingsPatch };
    sent.push(patch);
    await new Promise((resolve) => setTimeout(resolve));
    if (fails) throw { code: 'internal', retry: false };
    return (stored = mockSaveSettings(stored, patch, []));
  });
});
afterEach(() => {
  for (const alert of alerts.dialogs) alerts.close(alert);
  clearMocks();
});

const press = (key: string, code: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key, code, cancelable: true, ...init });
const ctrlD = press('ㅇ', 'KeyD', { ctrlKey: true });
const ctrlB = press('ㅠ', 'KeyB', { ctrlKey: true });

it('설정을 읽기 전에는 기본 키로, 읽은 뒤에는 바꾼 키로 듣는다', async () => {
  expect(keys.current.actionOf(ctrlB)).toBe('bookmark');
  await start({ bookmark: ['Ctrl+D'] });
  expect(keys.current.actionOf(ctrlD)).toBe('bookmark');
  expect(keys.current.actionOf(ctrlB)).toBeNull();
});

it('바꾸자마자 듣고, 다른 동작의 키는 모르는 것도 그대로 저장한다', async () => {
  await start({ from_the_future: ['F9'], mode: [], toc: ['F7'] });
  const saved = keys.change({ bookmark: ['Ctrl+D'], toc: null });
  expect(keys.current.actionOf(ctrlD)).toBe('bookmark');
  expect(keys.current.keyText('toc')).toBe('Ctrl+T');
  expect(await saved).toBe(true);
  expect(sent).toEqual([
    { 'keys.custom': { from_the_future: ['F9'], mode: [], bookmark: ['Ctrl+D'] } },
  ]);
  expect(stored['keys.custom']).toEqual(sent[0]['keys.custom']);
});

it('이어서 빠르게 바꿔도 앞의 변경이 사라지지 않는다', async () => {
  await start();
  await Promise.all([
    keys.change({ bookmark: ['Ctrl+D'] }),
    keys.change({ mode: ['F8'] }),
    keys.change({ toc: [] }),
  ]);
  expect(stored['keys.custom']).toEqual({ bookmark: ['Ctrl+D'], mode: ['F8'], toc: [] });
});

it('저장하지 못하면 알리고 앞의 키로 돌아간다', async () => {
  await start({ bookmark: ['F8'] });
  fails = true;
  expect(await keys.change({ bookmark: ['Ctrl+D'] })).toBe(false);
  expect(keys.current.keyText('bookmark')).toBe('F8');
  expect(alerts.dialogs).toHaveLength(1);
});

it('설정을 읽지 못했으면 저장하지 않는다', async () => {
  expect(await keys.change({ bookmark: ['Ctrl+D'] })).toBe(false);
  expect(sent).toEqual([]);
});

/** 표기를 이벤트로 바꾼다. */
const eventOf = (combo: string) => {
  const names = combo.split(/\+(?=.)/);
  const name = names.pop()!;
  const key =
    { '→': 'ArrowRight', '←': 'ArrowLeft', '↑': 'ArrowUp', '↓': 'ArrowDown' }[name] ??
    { PgDn: 'PageDown', PgUp: 'PageUp', Space: ' ', Esc: 'Escape' }[name] ??
    name;
  const code = name === ',' ? 'Comma' : /^[A-Z]$/.test(name) ? `Key${name}` : '';
  return press(key, code, {
    ctrlKey: names.includes('Ctrl'),
    altKey: names.includes('Alt'),
    shiftKey: names.includes('Shift'),
  });
};

it('기본 키에서는 초점이 있는 부품에 넘기는 키가 옛 규칙과 같다', async () => {
  await start();
  document.body.innerHTML = `
    <button></button><a href="/"></a><input type="range"><input type="search"><textarea></textarea>
    <aside><p></p><button></button></aside><div role="toolbar"><button></button></div><main></main>`;
  // #227 앞의 Reader.svelte와 keys.ts를 그대로 옮긴 것이다.
  const belongs = (target: Element, key: string) =>
    target.closest('aside, dialog, input, select, textarea, [role="toolbar"]') !== null ||
    ((key === ' ' || key === 'Enter') && target.closest('button, a') !== null);
  const typing = 'input:is([type="text"], [type="search"], :not([type])), textarea';
  let compared = 0;
  for (const { action, keys: combos } of sections.flatMap(({ rows }) => rows.flat())) {
    for (const event of combos.map(eventOf)) {
      expect(keys.current.actionOf(event), action).toBe(action);
      for (const target of document.body.querySelectorAll('*')) {
        const { key } = event;
        const label = `${action} ${key} ${target.outerHTML}`;
        if (moveKey(event) || turnKey(event) || action === 'open_bar') {
          const plain = moveKey(event) === null || (!event.ctrlKey && !event.altKey);
          expect(yieldsToControl(target, event), label).toBe(plain && belongs(target, key));
          compared += 1;
        }
        // 글자 칸의 화살표와 빈칸은 전에는 뒤에서 `belongsToControl`이 넘겼다. 결과는 같다.
        const edits = target.matches(typing) && (key === 'Home' || key === 'End');
        const moves = moveKey(event) ?? turnKey(event);
        const yielded = edits || (moves !== null && yieldsToControl(target, event));
        expect(editsText(target, event) || yielded, label).toBe(yielded);
        if (edits) expect(editsText(target, event), label).toBe(true);
      }
      // 검색 칸의 ↓는 전처럼 결과로 간다.
      if (key(event) === 'ArrowDown') expect(winsOverControl(event), action).toBe(false);
    }
  }
  expect(compared).toBeGreaterThan(100);
});
const key = (event: KeyboardEvent) => event.key;

it('Ctrl·Alt 조합과 F 키는 초점이 어디에 있어도 듣고, 혼자 누르는 키는 부품에 넘긴다', async () => {
  await start({
    next: ['F8', 'Ctrl+J', 'Ctrl+↓', '→'],
    chapter_start: ['F7'],
    chapter_end: ['PgDn'],
    back: ['Alt+Home'],
  });
  document.body.innerHTML = '<aside><input type="search"></aside>';
  const field = document.querySelector('input');
  for (const combo of ['F8', 'Ctrl+J', 'Ctrl+↓', 'F7', 'Alt+Home']) {
    expect(yieldsToControl(field, eventOf(combo)), combo).toBe(false);
    expect(editsText(field, eventOf(combo)), combo).toBe(false);
    expect(winsOverControl(eventOf(combo)), combo).toBe(true);
  }
  for (const combo of ['→', 'PgDn', 'Home', 'Space', 'Ctrl+Home', 'Ctrl+End']) {
    expect(editsText(field, eventOf(combo)), combo).toBe(true);
    if (!combo.startsWith('Ctrl')) expect(winsOverControl(eventOf(combo)), combo).toBe(false);
  }
});

it('조합을 끝낸 키는 동작이 아니라 키의 종류로 가른다', async () => {
  await start({ next: ['F8', 'Ctrl+J'], chapter_start: ['F7'], bookmark: ['Ctrl+D'] });
  /** 조합을 끝낸 뒤 다시 온 같은 키가 막혔는지. */
  const blocked = (combo: string, code: string) => {
    const composed = new ComposedKey();
    composed.keydown(press('Process', code, { isComposing: true }));
    const { key, ctrlKey } = eventOf(combo);
    const again = press(key, code, { ctrlKey });
    composed.keydown(again);
    return again.defaultPrevented;
  };
  // 쪽 넘김과 이동에 쓴 키라도 글을 고치는 키가 아니면 막는다.
  expect(blocked('F8', 'F8')).toBe(true);
  expect(blocked('Ctrl+J', 'KeyJ')).toBe(true);
  expect(blocked('F7', 'F7')).toBe(true);
  expect(blocked('Ctrl+D', 'KeyD')).toBe(true);
  for (const [combo, code] of [
    ['Space', 'Space'],
    ['Home', 'Home'],
    ['←', 'ArrowLeft'],
    ['Ctrl+Home', 'Home'],
    ['Ctrl+B', 'KeyB'],
  ]) {
    expect(blocked(combo, code), combo).toBe(false);
  }
});

it('모두 되돌리면 모르는 동작의 것까지 지우고, 답을 기다리는 동안에도 기본 키로 듣는다', async () => {
  await start({ bookmark: ['Ctrl+D'], from_the_future: ['F9'] });
  const saved = keys.reset();
  expect(keys.current.actionOf(ctrlB)).toBe('bookmark');
  expect(await saved).toBe(true);
  expect(stored['keys.custom']).toEqual({});
  settings.current = null;
  expect(await keys.reset()).toBe(false);
});
