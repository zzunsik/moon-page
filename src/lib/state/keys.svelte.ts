import type { Changes } from '../keys/change-keys';
import { mergeKeys, type KeyMap } from '../keys/key-map';
import { alerts } from './alerts.svelte';
import { settings } from './settings.svelte';

/** 지금 듣는 키(KEY-04, docs/architecture.md 6.3절). 설정을 읽기 전이거나 읽지 못했으면 기본 키다. */
class Keys {
  readonly #custom = $derived(settings.current?.['keys.custom']);
  readonly current: KeyMap = $derived(mergeKeys(this.#custom ?? {}));

  /**
   * 동작의 키를 바꿔 한 번에 저장한다. `null`은 기본 키로 되돌린다. 저장했는지를 돌려준다.
   *
   * 지금 키에서 만든 변경은 함수로 넘긴다. 앞의 저장이 실패하면 그때 저장된 키로 다시 만든다. 만들 수 없으면
   * (`null`) 저장하지 않고 알린다.
   *
   * 나머지는 저장된 그대로 보낸다. 모르는 동작은 더 새 버전에서 고른 키일 수 있어 지우지 않는다.
   */
  change(change: Changes | ((map: KeyMap) => Changes | null)): Promise<boolean> {
    // 읽지 못한 값을 덮어쓰지 않는다.
    if (!settings.current) return Promise.resolve(false);
    return settings.save(
      ({ 'keys.custom': saved }) => {
        const changes = typeof change === 'function' ? change(mergeKeys(saved)) : change;
        if (!changes) return null;
        const custom = { ...saved };
        for (const [action, keys] of Object.entries(changes)) {
          if (keys === null) delete custom[action];
          else custom[action] = [...keys];
        }
        return { 'keys.custom': custom };
      },
      () => alerts.showKeysReverted(),
    );
  }

  /** 바꾼 키를 모두 지운다. 모르는 동작의 것도 지운다. 저장했는지를 돌려준다. */
  reset(): Promise<boolean> {
    if (!settings.current) return Promise.resolve(false);
    // null로 보내면 답을 기다리는 동안 바꾼 키가 그대로 보인다. Rust는 기본값과 같은 값도 지운다.
    return settings.save({ 'keys.custom': {} });
  }
}

export const keys = new Keys();
