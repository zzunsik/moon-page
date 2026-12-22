import { libraryPickFiles } from '../ipc/commands';
import type { AppError } from '../ipc/types/AppError';
import type { AppEvent } from '../ipc/types/AppEvent';
import { alerts } from './alerts.svelte';

export type AddedFiles = Extract<AppEvent, { type: 'files_added' }>;

/** 파일 열기(OPEN-03~05). 어느 길로 고르든 결과는 Rust가 `AppEvent`로 알린다. */
class Files {
  /** 파일을 창 위로 끌고 있는지. */
  dragging = $state(false);
  /** 여러 파일을 넣은 마지막 결과. 닫으면 `null`이다. */
  added = $state.raw<AddedFiles | null>(null);

  #picking = false;

  /** 파일 열기 대화상자를 띄운다. 이미 떠 있으면 아무것도 하지 않는다. */
  pick = async (): Promise<void> => {
    if (this.#picking) return;
    this.#picking = true;
    try {
      await libraryPickFiles();
    } catch (reason) {
      // 고르지 않고 닫은 것(cancelled)은 alerts가 알리지 않는다.
      alerts.show(reason);
    } finally {
      this.#picking = false;
    }
  };

  /** 고른 파일을 하나도 넣지 못했다. */
  fail(error: AppError): void {
    alerts.show(error, { on: { relocate: () => void this.pick() } });
  }

  dismiss = (): void => {
    this.added = null;
  };
}

export const files = new Files();
