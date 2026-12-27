import { fontBytes, fontImport, fontList, fontRemove } from '../ipc/commands';
import type { AppError } from '../ipc/types/AppError';
import type { Font } from '../ipc/types/Font';
import type { FontInfo } from '../ipc/types/FontInfo';
import { isShown, toAppError, type ShownCode } from '../errors';
import { alerts } from './alerts.svelte';
import { settings } from './settings.svelte';

const nameOf = (id: number) => `user-font-${id}`;

/** 본문 글꼴. 사용자 글꼴은 바이트를 받아 `FontFace`로 넣는다(docs/architecture.md 7.3절). */
class Fonts {
  /** 불러온 글꼴. */
  list = $state.raw<FontInfo[]>([]);
  /** 불러 보니 쓸 수 없던 글꼴. */
  broken = $state.raw<number[]>([]);

  /** 고른 파일을 불러오는 중인지. 설정 시트를 닫아도 이어진다. */
  importing = $state(false);
  /** 고른 파일을 거절한 까닭. 시트가 닫혀 있었으면 다시 열 때 보인다. */
  refused = $state<ShownCode | null>(null);

  /** 글자를 그릴 수 있는 글꼴. */
  #ready = $state.raw<number[]>([]);
  #loading = new Map<number, Promise<AppError | null>>();
  #using: number | null = null;
  #closeAlert = () => {};

  /** CSS의 `font-family`. 사용자 글꼴이 아직 오지 않았거나 쓸 수 없으면 기본 글꼴이다. */
  family(font: Font): string {
    if (font === 'malgun_gothic') return "'Malgun Gothic', sans-serif";
    if (font === 'maru_buri' || !this.#ready.includes(font.user)) return 'var(--font-body)';
    return `${nameOf(font.user)}, var(--font-body)`;
  }

  /** 고른 사용자 글꼴을 준비한다. 쓸 수 없으면 알린다. 사용자 글꼴이 아니면 `null`을 넘긴다. */
  async use(id: number | null): Promise<void> {
    this.#using = id;
    this.#closeAlert();
    // 기다리는 동안 다른 글꼴을 골랐으면 알릴 것이 없다.
    if (id !== null && (await this.#load(id)) && this.#using === id) {
      this.#closeAlert = alerts.showFontUnusable();
    }
  }

  /** 불러온 글꼴의 목록을 받는다. */
  async refresh(): Promise<void> {
    try {
      this.list = await fontList();
    } catch (reason) {
      alerts.show(reason);
    }
  }

  /** 글꼴 파일을 고르게 하고, 쓸 수 있으면 본문 글꼴로 고른다. 이미 고르는 중이면 아무것도 하지 않는다. */
  async import(): Promise<void> {
    if (this.importing) return;
    this.importing = true;
    this.refused = null;
    const error = await this.#import();
    this.importing = false;
    if (!error || !isShown(error)) return;
    // 파일 탓이 아닌 것은 글꼴을 고르는 곳에서 고칠 수 없다.
    if (error.code === 'font_invalid' || error.code === 'font_too_large') this.refused = error.code;
    else alerts.show(error);
  }

  /** 못 불러왔으면 그 까닭을 돌려준다. */
  async #import(): Promise<AppError | null> {
    try {
      const { id } = await fontImport();
      const refused = await this.#load(id);
      if (refused) {
        // Rust는 해석했지만 웹뷰가 받지 않는 글꼴이다. 다시 해도 같으므로 목록에 두지 않는다.
        if (refused.code === 'font_invalid') {
          await fontRemove(id);
          // 전에 불러와 쓰던 글꼴이면 Rust가 고른 글꼴도 기본으로 되돌린다.
          await Promise.all([this.refresh(), settings.reload()]);
        }
        return refused;
      }
      this.#closeAlert();
      await this.refresh();
      await settings.save({ 'typo.font': { user: id } });
      return null;
    } catch (reason) {
      return toAppError(reason);
    }
  }

  /** 웹뷰에 글꼴을 넣는다. 못 넣었으면 그 까닭을 돌려준다. 못 넣은 것은 다음에 다시 해 본다. */
  #load(id: number): Promise<AppError | null> {
    if (this.#ready.includes(id)) return Promise.resolve(null);
    const loading = this.#loading.get(id) ?? this.#add(id).finally(() => this.#loading.delete(id));
    this.#loading.set(id, loading);
    return loading;
  }

  async #add(id: number): Promise<AppError | null> {
    try {
      const face = new FontFace(nameOf(id), await fontBytes(id));
      await face.load().catch(() => {
        throw { code: 'font_invalid', retry: false } satisfies AppError;
      });
      document.fonts.add(face);
      this.#ready = [...this.#ready, id];
      this.broken = this.broken.filter((each) => each !== id);
      return null;
    } catch (reason) {
      this.broken = [...this.broken.filter((each) => each !== id), id];
      return toAppError(reason);
    }
  }
}

export const fonts = new Fonts();
