import { appOpenExternal, appUpdateCheckNow } from '../ipc/commands';
import { alerts } from './alerts.svelte';
import { settings } from './settings.svelte';

/** 업데이트 확인 질문과 새 버전 알림(APP-02). 확인할지는 Rust가 정한다. */
export class Updates {
  /** 업데이트 확인을 할지 묻는 중인지. 답할 때까지 Rust는 요청하지 않는다. */
  asking = $state(false);
  /** 알릴 새 버전. 없으면 `null`이다. */
  available = $state<string | null>(null);

  #saving = false;

  /** 질문 띠의 답. 저장하는 동안 다시 누른 것은 무시한다. */
  async answer(enabled: boolean): Promise<void> {
    if (this.#saving) return;
    this.#saving = true;
    try {
      await this.setEnabled(enabled);
    } finally {
      this.#saving = false;
    }
  }

  /**
   * 업데이트 확인을 켜거나 끈다. 저장하지 못하면 질문을 남겨 둔다.
   *
   * 질문의 답으로 켰을 때만 바로 한 번 확인한다. 설정에서 켜고 끌 때마다 확인하면 하루 한 번을 넘는다.
   */
  async setEnabled(enabled: boolean): Promise<void> {
    if (!(await settings.save({ 'update.enabled': enabled }))) return;
    const answered = this.asking;
    this.asking = false;
    if (answered && enabled) await this.check();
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
