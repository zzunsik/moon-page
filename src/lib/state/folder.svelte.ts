import { openChannel } from '../ipc/channels';
import { libraryAddFolder, libraryCancelFolder } from '../ipc/commands';
import type { FolderProgress } from '../ipc/types/FolderProgress';
import type { FolderResult } from '../ipc/types/FolderResult';
import { toAppError } from '../errors';
import { alerts } from './alerts.svelte';
import { library } from './library.svelte';
import { view } from './view.svelte';

/** 폴더 추가(LIB-04, LIB-12). 훑는 일은 Rust의 뒤 작업이 한다. */
export class FolderState {
  /** 훑는 중이면 지금까지 한 만큼. 폴더를 고르기 전에는 `null`이다. */
  progress = $state.raw<FolderProgress | null>(null);
  /** 마지막 결과. 닫으면 `null`이다. */
  result = $state.raw<FolderResult | null>(null);

  #adding = false;

  /** 폴더를 고르게 하고 넣는다. 이미 고르거나 넣는 중이면 아무것도 하지 않는다. */
  add = async (): Promise<void> => {
    if (this.#adding) return;
    this.#adding = true;
    const { channel, close } = openChannel<FolderProgress>((progress) => {
      this.result = null;
      this.progress = progress;
    });
    try {
      this.result = await libraryAddFolder(channel);
      this.#reload();
    } catch (reason) {
      // 고르지 않고 닫은 것(cancelled)은 alerts가 알리지 않는다.
      alerts.show(reason, { on: { retry: () => void this.add() } });
      // 넣다가 실패해도 그 앞의 책은 들어가 있다.
      if (toAppError(reason).code !== 'cancelled') this.#reload();
    } finally {
      close();
      this.progress = null;
      this.#adding = false;
    }
  };

  /**
   * 목록을 다시 받는다. 읽는 중이면 서재로 돌아올 때 받는다.
   *
   * 부를지를 진행 알림이 왔는지로 정하지 않는다. 알림은 명령의 응답보다 늦게 올 수 있다.
   */
  #reload(): void {
    if (view.current.name === 'library') void library.load();
  }

  /** 넣는 것을 멈춘다. 그때까지 넣은 책은 남고 결과로 알린다. */
  cancel = async (): Promise<void> => {
    try {
      await libraryCancelFolder();
    } catch (reason) {
      alerts.show(reason);
    }
  };

  dismiss = (): void => {
    this.result = null;
  };
}

export const folder = new FolderState();
