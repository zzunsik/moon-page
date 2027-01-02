// 빌드할 때 앱에 들어가 네트워크 없이 보인다.
import changelog from '../../../CHANGELOG.md?raw';
import { appReleaseNotesSeen } from '../ipc/commands';
import { parseChangelog, releasesSince, type Release } from '../release-notes';

/** 모든 버전. 새것부터다. */
export const allReleases: readonly Release[] = parseChangelog(changelog);

/** 업데이트한 뒤 처음 켰을 때 보일 새로워진 점(APP-06). 어디까지 확인했는지는 Rust가 기억한다. */
export class ReleaseNotes {
  /** 사용자가 아직 확인하지 않은 버전. 새것부터고, 없으면 비어 있다. */
  unseen = $state.raw<readonly Release[]>([]);

  readonly #all: readonly Release[];

  constructor(all: readonly Release[] = allReleases) {
    this.#all = all;
  }

  /** 업데이트한 뒤 처음 켰다. 그 구간이 변경 기록에 없으면(개발 빌드, 시험판) 보일 것도 없다. */
  updated(version: string, since: string | null): void {
    this.unseen = releasesSince(this.#all, version, since);
  }

  /** 사용자가 닫았다. 적지 못하면 다음에 켤 때 다시 보일 뿐이라 알리지 않는다. 까닭은 Rust가 로그에 남긴다. */
  seen = (): void => {
    this.unseen = [];
    appReleaseNotesSeen().catch(() => {});
  };
}

export const releaseNotes = new ReleaseNotes();
