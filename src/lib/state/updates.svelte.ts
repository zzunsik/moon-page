import { appOpenExternal, appUpdateCheckNow, settingsSet } from '../ipc/commands';
import { alerts } from './alerts.svelte';

/** 업데이트 확인 질문과 새 버전 알림(APP-02). 확인할지는 Rust가 정한다. */
export class Updates {
  /** 업데이트 확인을 할지 묻는 중인지. 답할 때까지 Rust는 요청하지 않는다. */
  asking = $state(false);
  /** 알릴 새 버전. 없으면 `null`이다. */
  available = $state<string | null>(null);

  #saving = false;

  /** 질문의 답을 저장한다. 켜면 바로 한 번 확인한다. 저장하지 못하면 질문을 남겨 둔다. */
  async answer(enabled: boolean): Promise<void> {
    if (this.#saving) return;
    this.#saving = true;
    try {
      await settingsSet({ 'update.enabled': enabled });
    } catch (reason) {
      alerts.show(reason);
      return;
    } finally {
      this.#saving = false;
    }
    this.asking = false;
    if (enabled) await this.check();
  }

  /** 사용자가 시킨 확인. 시작할 때 하는 확인과 달리 실패를 알린다. */
  check = async (): Promise<void> => {
    try {
      const status = await appUpdateCheckNow();
      if (status.type === 'available') this.available = status.version;
    } catch (reason) {
      alerts.show(reason, { on: { retry: () => void this.check() }, background: true });
    }
  };

  /** 릴리스 페이지를 시스템 브라우저로 열고 알림을 닫는다. */
  openReleases = async (): Promise<void> => {
    try {
      await appOpenExternal('releases');
      this.dismiss();
    } catch (reason) {
      alerts.show(reason);
    }
  };

  dismiss = (): void => {
    this.available = null;
  };
}

export const updates = new Updates();
