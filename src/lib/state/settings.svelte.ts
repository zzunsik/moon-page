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
  /** 저장하지 않고 화면에만 보이는 값. */
  #previewed: Partial<Settings> = {};
  /** 보냈거나 보낼 차례를 기다리는 저장. 먼저 부른 것부터다. */
  #sending: SettingsPatch[] = [];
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

  /** Rust가 설정을 스스로 바꿨을 때 다시 읽는다. 앞의 저장이 끝난 뒤에 읽는다. 실패하면 알린다. */
  reload(): Promise<void> {
    const read = this.#last.then(async () => {
      try {
        this.#accept(await settingsGet());
      } catch (reason) {
        alerts.show(reason);
      }
    });
    this.#last = read;
    return read;
  }

  /** 저장하지 않고 화면에만 보인다. 색을 끌어서 고르는 동안 쓴다. */
  preview(change: Partial<Settings>): void {
    this.#previewed = { ...this.#previewed, ...change };
    this.#show();
  }

  /**
   * 화면에 바로 적용하고 저장한다. 실패하면 알리고 그 값만 마지막으로 저장된 것으로 되돌린다.
   * 저장했는지를 돌려준다. 기본값(`null`)은 Rust가 알므로 저장한 뒤에 보인다.
   *
   * 앞의 저장이 끝난 뒤에 보낸다. 응답 순서가 뒤바뀌면 옛 설정이 화면에 남는다.
   */
  save(patch: SettingsPatch): Promise<boolean> {
    this.#previewed = without(this.#previewed, patch);
    this.#sending = [...this.#sending, patch];
    this.#show();
    const done = () => (this.#sending = this.#sending.filter((each) => each !== patch));
    const saved = this.#last.then(async () => {
      try {
        const settings = await settingsSet(patch);
        done();
        this.#accept(settings);
        return true;
      } catch (reason) {
        done();
        this.#show();
        alerts.show(reason);
        return false;
      }
    });
    this.#last = saved;
    return saved;
  }

  /** 지금까지 부른 저장이 모두 끝날 때까지 기다린다. 저장하지 못한 것도 끝난 것이다. */
  async sent(): Promise<void> {
    await this.#last;
  }

  #accept(settings: Settings): void {
    this.#saved = settings;
    this.#show();
  }

  /**
   * 저장된 값에 아직 답이 오지 않은 것과 미리 보는 것을 얹는다. 이어서 바꾸는 동안 앞의 응답이 와도
   * 옛 값이 보이지 않는다. 늘 새 객체라 먼저 움직인 컨트롤도 이 값으로 돌아온다.
   */
  #show(): void {
    if (!this.#saved) return;
    let shown = { ...this.#saved };
    for (const patch of this.#sending) shown = { ...shown, ...withoutNull(patch) };
    this.current = { ...shown, ...this.#previewed };
  }
}

function without(settings: Partial<Settings>, keys: object): Partial<Settings> {
  return Object.fromEntries(Object.entries(settings).filter(([key]) => !(key in keys)));
}

function withoutNull(patch: SettingsPatch): Partial<Settings> {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== null),
  ) as Partial<Settings>;
}

export const settings = new SettingsState();
