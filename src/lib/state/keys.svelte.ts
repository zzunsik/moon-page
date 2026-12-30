import { mergeKeys, type Action, type KeyMap } from '../keys/key-map';
import { settings } from './settings.svelte';

/** 지금 듣는 키(KEY-04, docs/architecture.md 6.3절). 설정을 읽기 전이거나 읽지 못했으면 기본 키다. */
class Keys {
  readonly #custom = $derived(settings.current?.['keys.custom']);
  readonly current: KeyMap = $derived(mergeKeys(this.#custom ?? {}));

  /**
   * 동작의 키를 바꿔 한 번에 저장한다. `null`은 기본 키로 되돌린다. 저장했는지를 돌려준다.
   *
   * 나머지는 저장된 그대로 보낸다. 모르는 동작은 더 새 버전에서 고른 키일 수 있어 지우지 않는다.
   */
  change(changes: Partial<Record<Action, readonly string[] | null>>): Promise<boolean> {
    // 읽지 못한 값을 덮어쓰지 않는다.
    if (!settings.current) return Promise.resolve(false);
    const custom = { ...settings.current['keys.custom'] };
    for (const [action, keys] of Object.entries(changes)) {
      if (keys === null) delete custom[action];
      else custom[action] = [...keys];
    }
    return settings.save({ 'keys.custom': custom });
  }

  /** 바꾼 키를 모두 지운다. 모르는 동작의 것도 지운다. 저장했는지를 돌려준다. */
  reset(): Promise<boolean> {
    if (!settings.current) return Promise.resolve(false);
    // null로 보내면 답을 기다리는 동안 바꾼 키가 그대로 보인다. Rust는 기본값과 같은 값도 지운다.
    return settings.save({ 'keys.custom': {} });
  }
}

export const keys = new Keys();
