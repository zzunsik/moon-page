import { settingsGet, settingsSet, type SettingsPatch } from '../ipc/commands';
import type { Settings } from '../ipc/types/Settings';
import { alerts } from './alerts.svelte';

/** 설정의 화면용 사본. 주인은 Rust의 저장소다(docs/architecture.md 2.4절). */
export class SettingsState {
  /** 화면에 적용할 설정. 아직 읽지 못했으면 `null`이다. */
  current = $state.raw<Settings | null>(null);
  /** 시작할 때 읽지 못했는지. */
  failed = $state(false);

  #saved: Settings | null = null;
  #last: Promise<unknown> = Promise.resolve();

  /** 저장된 설정을 읽는다. 시작할 때 한 번 부른다. 실패하면 알린다. */
  async load(): Promise<void> {
    try {
      this.#accept(await settingsGet());
    } catch (reason) {
      this.failed = true;
      alerts.show(reason);
    }
  }

  /** 저장하지 않고 화면에만 보인다. 색을 끌어서 고르는 동안 쓴다. */
  preview(change: Partial<Settings>): void {
    if (this.current) this.current = { ...this.current, ...change };
  }

  /**
   * 저장하고, 돌아온 값을 화면에 적용한다. 실패하면 알리고 마지막으로 저장된 값으로 돌아간다.
   * 저장했는지를 돌려준다.
   *
   * 앞의 저장이 끝난 뒤에 보낸다. 응답 순서가 뒤바뀌면 옛 설정이 화면에 남는다.
   */
  save(patch: SettingsPatch): Promise<boolean> {
    const saved = this.#last.then(async () => {
      try {
        this.#accept(await settingsSet(patch));
        return true;
      } catch (reason) {
        // 새 객체로 바꿔야 먼저 움직인 컨트롤도 저장된 값으로 돌아간다.
        this.current = this.#saved && { ...this.#saved };
        alerts.show(reason);
        return false;
      }
    });
    this.#last = saved;
    return saved;
  }

  #accept(settings: Settings): void {
    this.#saved = settings;
    this.current = settings;
  }
}

export const settings = new SettingsState();
