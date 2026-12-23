import { windowSetFullscreen } from '../ipc/commands';
import { alerts } from './alerts.svelte';

/** 창이 전체 화면인지. 화면을 새로 불러오면 Rust가 보통 창으로 되돌리므로 늘 꺼진 채로 시작한다. */
class Fullscreen {
  on = $state(false);
  #last: Promise<unknown> = Promise.resolve();

  toggle = (): void => {
    const on = !this.on;
    this.on = on;
    // 빠르게 눌러도 차례대로 바뀌게 앞의 것을 기다린다.
    this.#last = this.#last.then(async () => {
      try {
        await windowSetFullscreen(on);
      } catch (reason) {
        this.on = !on;
        alerts.show(reason);
      }
    });
  };
}

export const fullscreen = new Fullscreen();
