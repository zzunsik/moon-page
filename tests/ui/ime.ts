// Windows의 한국어 입력기가 보내는 순서를 그대로 보낸다(#126).
import type { CDPSession, Page } from '@playwright/test';

/** `KeyboardEvent.code`와 keyCode. Space와 글자를 빼면 `key`도 같다. */
const keyCodes = { Enter: 13, Escape: 27, Space: 32, KeyD: 68, F1: 112, F8: 119, F11: 122 };
type Key = keyof typeof keyCodes;
/** 함께 누르고 있는 키. */
interface Held {
  ctrl?: boolean;
}

export class KoreanIme {
  #cdp: CDPSession;
  #composing = '';

  private constructor(cdp: CDPSession) {
    this.#cdp = cdp;
  }

  static async on(page: Page): Promise<KoreanIme> {
    return new KoreanIme(await page.context().newCDPSession(page));
  }

  /** 초점이 있는 칸에서 한 글자를 조합하는 중으로 둔다. */
  async compose(...steps: string[]): Promise<void> {
    for (const text of steps) {
      await this.#cdp.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
      this.#composing = text;
    }
  }

  /**
   * 조합하는 중에 키를 누르고 있는다. 조합 중의 keydown → compositionend → 같은 키의 keydown 순서이고 그 사이에
   * keyup은 없다.
   */
  async down(code: Key, held: Held = {}): Promise<void> {
    await this.end(code, held);
    await this.#keydown(code, false, held);
  }

  /** 조합 중의 keydown과 compositionend까지만 보낸다. 맥에서는 둘째 keydown이 오지 않는다. */
  async end(code: Key, held: Held = {}): Promise<void> {
    await this.#cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'Process',
      code,
      modifiers: modifiers(held),
      windowsVirtualKeyCode: 229,
    });
    await this.#cdp.send('Input.insertText', { text: this.#composing });
  }

  /** 누르고 있어 되풀이된 키. */
  repeat(code: Key): Promise<void> {
    return this.#keydown(code, true);
  }

  async up(code: Key): Promise<void> {
    await this.#cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...named(code) });
  }

  async press(code: Key, held: Held = {}): Promise<void> {
    await this.down(code, held);
    await this.up(code);
  }

  async #keydown(code: Key, autoRepeat: boolean, held: Held = {}): Promise<void> {
    const text = { Enter: '\r', Space: ' ' }[code as string];
    const type = text ? 'keyDown' : 'rawKeyDown';
    await this.#cdp.send('Input.dispatchKeyEvent', {
      type,
      text,
      autoRepeat,
      modifiers: modifiers(held),
      ...named(code),
    });
  }
}

const modifiers = ({ ctrl = false }: Held) => (ctrl ? 2 : 0);
const named = (code: Key) => ({
  key: { Space: ' ', KeyD: 'ㅇ' }[code as string] ?? code,
  code,
  windowsVirtualKeyCode: keyCodes[code],
});
