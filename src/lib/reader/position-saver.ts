import type { ViewPos } from '../ipc/types/ViewPos';

/**
 * 읽던 위치를 차례대로 저장한다. 화면은 기다리지 않는다.
 *
 * 명령은 여러 스레드에서 돌아 함께 보내면 옛 위치가 나중에 저장될 수 있다. 그래서 앞의 응답이 온
 * 뒤에 보내고, 그사이 여러 번 넘겼으면 마지막 것만 보낸다.
 */
export class PositionSaver {
  #next: ViewPos | null = null;
  #sending: Promise<void> | null = null;

  constructor(
    private readonly send: (at: ViewPos) => Promise<void>,
    private readonly onerror: (reason: unknown) => void,
  ) {}

  save(at: ViewPos): void {
    this.#next = at;
    this.#sending ??= this.#drain();
  }

  /** 보낼 것을 다 보낼 때까지 기다린다. */
  async finish(): Promise<void> {
    await this.#sending;
  }

  async #drain(): Promise<void> {
    while (this.#next) {
      const at = this.#next;
      this.#next = null;
      try {
        await this.send(at);
      } catch (reason) {
        this.onerror(reason);
      }
    }
    this.#sending = null;
  }
}
