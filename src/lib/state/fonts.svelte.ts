import { fontBytes, fontImport, fontList, fontRemove } from '../ipc/commands';
import type { AppError } from '../ipc/types/AppError';
import type { Font } from '../ipc/types/Font';
import type { FontInfo } from '../ipc/types/FontInfo';
import { toAppError } from '../errors';
import { alerts } from './alerts.svelte';
import { settings } from './settings.svelte';

const nameOf = (id: number) => `user-font-${id}`;

/** 본문 글꼴. 사용자 글꼴은 바이트를 받아 `FontFace`로 넣는다(docs/architecture.md 7.3절). */
class Fonts {
  /** 불러온 글꼴. */
  list = $state.raw<FontInfo[]>([]);
  /** 불러 보니 쓸 수 없던 글꼴. */
  broken = $state.raw<number[]>([]);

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

  /** 글꼴 파일을 고르게 하고, 쓸 수 있으면 본문 글꼴로 고른다. 거절되면 그 까닭을 돌려준다. */
  async import(): Promise<AppError | null> {
    try {
      const { id } = await fontImport();
      const refused = await this.#load(id);
      if (refused) {
        // Rust는 해석했지만 웹뷰가 받지 않는 글꼴이다. 다시 해도 같으므로 목록에 두지 않는다.
        if (refused.code === 'font_invalid') await fontRemove(id);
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
