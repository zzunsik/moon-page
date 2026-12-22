import { appCopyProblemReport } from '../ipc/commands';
import { text } from '../strings/ko';

/** "문제 보고서 복사" 단추 하나의 결과. */
export class ProblemReportCopy {
  /** 결과와 다음 할 일. 아직 누르지 않았으면 비어 있다. */
  message = $state('');
  #busy = false;

  copy = async (): Promise<void> => {
    if (this.#busy) return;
    this.#busy = true;
    // 다시 눌러 결과가 같아도 화면 읽기 프로그램이 새로 읽게 먼저 비운다.
    this.message = '';
    try {
      const { page_opened } = await appCopyProblemReport();
      this.message = text(page_opened ? 'report.copied' : 'report.copied_only');
    } catch {
      this.message = text('report.failed');
    } finally {
      this.#busy = false;
    }
  };
}
