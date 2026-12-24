import { Channel } from './commands';

export interface OpenChannel<T> {
  /** 명령 인자로 넘긴다. */
  channel: Channel<T>;
  /** 이 뒤에 오는 메시지는 버린다. 콜백 등록은 Rust가 채널을 놓을 때 Tauri가 지운다. */
  close: () => void;
}

/** Rust가 차례로 보내는 메시지를 받을 채널을 만든다. */
export function openChannel<T>(onMessage: (message: T) => void): OpenChannel<T> {
  const channel = new Channel<T>(onMessage);
  return {
    channel,
    close: () => {
      channel.onmessage = () => {};
    },
  };
}
