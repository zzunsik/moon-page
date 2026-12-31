import { invoke, type Channel } from '@tauri-apps/api/core';
import { markSegment } from '../perf';
import type { AppEvent } from './types/AppEvent';
import type { AppInfo } from './types/AppInfo';
import type { BookEvent } from './types/BookEvent';
import type { Bookmark } from './types/Bookmark';
import type { Direction } from './types/Direction';
import type { EncodingPreview } from './types/EncodingPreview';
import type { ExternalPage } from './types/ExternalPage';
import type { FolderAnswer } from './types/FolderAnswer';
import type { FolderCheck } from './types/FolderCheck';
import type { FolderProgress } from './types/FolderProgress';
import type { FolderResult } from './types/FolderResult';
import type { FontInfo } from './types/FontInfo';
import type { LibrarySort } from './types/LibrarySort';
import type { LibraryView } from './types/LibraryView';
import type { MovedFolder } from './types/MovedFolder';
import type { NextFile } from './types/NextFile';
import type { OpenResult } from './types/OpenResult';
import type { ProblemReport } from './types/ProblemReport';
import type { ReadyBook } from './types/ReadyBook';
import type { SearchEvent } from './types/SearchEvent';
import type { SeekTo } from './types/SeekTo';
import type { Segment } from './types/Segment';
import type { SegmentAt } from './types/SegmentAt';
import type { Toc } from './types/Toc';
import type { UiErrorCode } from './types/UiErrorCode';
import type { UpdateStatus } from './types/UpdateStatus';
import type { Settings } from './types/Settings';
import type { ViewPos } from './types/ViewPos';

// `@tauri-apps/api/core`는 이 파일에서만 가져온다(ESLint가 막는다). 채널은 channels.ts가 쓴다.
export { Channel } from '@tauri-apps/api/core';

/** 앱과 웹뷰 버전, 라이선스 고지 유무를 받는다. */
export function appInfo(): Promise<AppInfo> {
  return invoke<AppInfo>('app_info');
}

/** 앱이 보내는 알림을 받기 시작한다. 시작할 때 한 번 부른다. */
export function appSubscribe(events: Channel<AppEvent>): Promise<void> {
  return invoke('app_subscribe', { events });
}

/** 창을 닫아도 된다고 알린다. `close_requested`를 받고 읽던 위치와 바꾼 설정을 다 보낸 뒤에 부른다. */
export function appCloseReady(): Promise<void> {
  return invoke('app_close_ready');
}

/** 문제 보고서를 클립보드에 넣고 새 이슈 쓰기 페이지를 시스템 브라우저로 연다. */
export function appCopyProblemReport(): Promise<ProblemReport> {
  return invoke<ProblemReport>('app_copy_problem_report');
}

/** 웹뷰에서 난 오류의 종류를 로그에 남긴다. 예외 문구에는 본문이 섞일 수 있어 보내지 않는다. */
export function appReportUiError(code: UiErrorCode): Promise<void> {
  return invoke('app_report_ui_error', { code });
}

/** 간격과 상관없이 바로 업데이트를 확인한다. 실패하면 `network_unavailable`로 거절된다. */
export function appUpdateCheckNow(): Promise<UpdateStatus> {
  return invoke<UpdateStatus>('app_update_check_now');
}

/** 앱이 정한 페이지를 시스템 브라우저로 연다. 주소는 Rust에 있다. */
export function appOpenExternal(target: ExternalPage): Promise<void> {
  return invoke('app_open_external', { target });
}

/** 앱 데이터 폴더를 파일 탐색기로 연다. 실패하면 `data_folder_missing`이나 `data_folder_failed`다. */
export function appOpenDataFolder(): Promise<void> {
  return invoke('app_open_data_folder');
}

/** 라이선스 고지의 글. `app_info`의 `notices_available`이 `true`일 때만 부른다. */
export function appNotices(): Promise<string> {
  return invoke<string>('app_notices');
}

/** 읽기 화면의 첫 실행 안내를 보일지. 앱을 통틀어 처음 부를 때만 `true`다. */
export function appTakeReaderGuide(): Promise<boolean> {
  return invoke<boolean>('app_take_reader_guide');
}

/** 서재의 책을 `sort` 순서로 받는다. 이어 읽기 카드의 책도 목록에 있다. */
export function libraryList(sort: LibrarySort): Promise<LibraryView> {
  return invoke<LibraryView>('library_list', { sort });
}

/** 서재에 있는 책의 읽던 장. 읽은 적이 없거나 장 색인이 없으면 `null`이다. */
export function libraryBookChapter(book: number): Promise<string | null> {
  return invoke<string | null>('library_book_chapter', { book });
}

/** 책을 서재에서 뺀다. 원본 파일은 그대로다. `deleteHistory`면 읽던 위치와 북마크도 지운다. */
export function libraryRemove(book: number, deleteHistory: boolean): Promise<void> {
  return invoke('library_remove', { book, deleteHistory });
}

/** 옮긴 파일을 고르는 창을 띄우고 책에 잇는다. 고르지 않으면 `cancelled`로 거절된다. */
export function libraryRelocate(book: number): Promise<void> {
  return invoke('library_relocate', { book });
}

/** 제목과 작가를 고친다. 500자를 넘으면 `input_too_long`으로 거절된다. */
export function libraryUpdateMeta(
  book: number,
  title: string,
  author: string | null,
): Promise<void> {
  return invoke('library_update_meta', { book, title, author });
}

/**
 * 파일 열기 대화상자를 띄운다. 고른 파일의 결과는 `appSubscribe`의 채널로 온다.
 * 고르지 않고 닫으면 `cancelled`로 거절된다.
 */
export function libraryPickFiles(): Promise<void> {
  return invoke('library_pick_files');
}

/**
 * 폴더를 고르는 창을 띄우고 그 아래의 TXT를 서재에 넣는다. 고르면 `progress`가 바로 한 번 온다.
 * 고르지 않고 닫으면 `cancelled`로 거절된다. 넣는 도중 취소하면 거절되지 않고 결과가 온다.
 */
export function libraryAddFolder(progress: Channel<FolderProgress>): Promise<FolderResult> {
  return invoke<FolderResult>('library_add_folder', { progress });
}

/** 폴더 추가를 멈춘다. 결과는 `libraryAddFolder`로 온다. 돌고 있지 않으면 아무 일도 없다. */
export function libraryCancelFolder(): Promise<void> {
  return invoke('library_cancel_folder');
}

/**
 * 등록한 폴더가 제자리에 있는지 보고, 없으면 가까운 곳에서 찾는다. 오래 걸릴 수 있다. 이미 찾는 중이거나 그사이 책을
 * 열어 그만두었으면 `null`이다.
 */
export function libraryCheckFolders(): Promise<FolderCheck | null> {
  return invoke<FolderCheck | null>('library_check_folders');
}

/** 바뀐 폴더마다 고른 답을 서재에 적고, 적은 폴더의 수를 받는다. 그사이 또 바뀐 폴더는 적지 않는다. */
export function libraryResolveFolders(answers: FolderAnswer[]): Promise<number> {
  return invoke<number>('library_resolve_folders', { answers });
}

/**
 * 묶음의 폴더를 고르는 창을 띄우고, 고른 폴더가 맞는지 견준다. 서재는 `libraryResolveFolders`를 불러야 바뀐다.
 * 고르지 않고 닫으면 `cancelled`로 거절된다. 폴더가 제자리에 돌아와 있으면 `null`이다.
 */
export function libraryFindFolder(group: number): Promise<MovedFolder | null> {
  return invoke<MovedFolder | null>('library_find_folder', { group });
}

/** 책 두 권 이상을 작품으로 묶고 작품 번호를 받는다. 처음 순서는 파일 이름 순이다. 원본은 그대로다. */
export function workCreate(title: string, books: number[]): Promise<number> {
  return invoke<number>('work_create', { title, books });
}

/** 작품의 끝에 책을 더한다. 다른 작품에 있던 책은 옮겨 온다. */
export function workAdd(work: number, books: number[]): Promise<void> {
  return invoke('work_add', { work, books });
}

/** 작품의 순서를 바꾼다. `books`에는 서재에 보이는 책이 빠짐없이 있어야 한다. */
export function workReorder(work: number, books: number[]): Promise<void> {
  return invoke('work_reorder', { work, books });
}

/** 묶음을 푼다. 책과 읽기 기록은 그대로 남는다. */
export function workDissolve(work: number): Promise<void> {
  return invoke('work_dissolve', { work });
}

/** 서재에 묶음을 만들어 책을 넣고 묶음 번호를 받는다. 다른 묶음에 있던 책은 옮겨 온다. */
export function groupCreate(title: string, books: number[]): Promise<number> {
  return invoke<number>('group_create', { title, books });
}

/** 묶음에 책을 넣는다. 다른 묶음에 있던 책은 옮겨 온다. 작품에 든 책이면 작품이 통째로 들어간다. */
export function groupPut(group: number, books: number[]): Promise<void> {
  return invoke('group_put', { group, books });
}

/** 책을 묶음에서 뺀다. 책은 서재에 남는다. */
export function groupTakeOut(books: number[]): Promise<void> {
  return invoke('group_take_out', { books });
}

/** 책을 파일이 있는 폴더의 묶음으로 되돌린다. 작품에 든 책이면 작품이 통째로 움직인다. */
export function groupPutBack(books: number[]): Promise<void> {
  return invoke('group_put_back', { books });
}

/** 묶음의 이름을 고친다. 500자를 넘으면 `input_too_long`으로 거절된다. */
export function groupRename(group: number, title: string): Promise<void> {
  return invoke('group_rename', { group, title });
}

/** 묶음을 푼다. 책과 읽기 기록은 그대로 남는다. */
export function groupDissolve(group: number): Promise<void> {
  return invoke('group_dissolve', { group });
}

/**
 * 책을 읽던 곳에서 연다. 같은 파일을 읽던 다른 책이 있으면 그 책으로 열린다. 어느 책인지 모르면
 * `choose`가 오고, `readerChoose`로 고를 때까지 서재는 그대로다.
 *
 * `events`의 알림은 이 응답보다 먼저 올 수 있다. `identity`가 왔으면 그 `book`이 세션의 책이다.
 */
export function readerOpen(
  book: number,
  events: Channel<BookEvent>,
  resume: number | null,
): Promise<OpenResult> {
  return invoke<OpenResult>('reader_open', { book, events, resume });
}

/** `choose`로 받은 후보에서 고른다. `null`은 "새 책"이다. 알림은 `readerOpen`의 채널로 온다. */
export function readerChoose(session: number, pick: number | null): Promise<ReadyBook> {
  return invoke<ReadyBook>('reader_choose', { session, pick });
}

/** `from`에서 이어지는 조각. 앞으로는 조각의 `end`, 뒤로는 `start`를 넘긴다. 책의 끝이면 `null`이다. */
export function readerSegment(
  session: number,
  from: number,
  dir: Direction,
): Promise<Segment | null> {
  return markSegment(invoke<Segment | null>('reader_segment', { session, from, dir }));
}

/** 옮겨 갈 곳의 조각과 자리. 장 색인이 끝나기 전에 장으로 가면 `index_pending`으로 거절된다. */
export function readerSeek(session: number, to: SeekTo): Promise<SegmentAt> {
  return invoke<SegmentAt>('reader_seek', { session, to });
}

/** 목차. 장 색인이 끝나기 전이면 `pending`이고, `index_ready`가 온 뒤에 다시 받는다. */
export function readerToc(session: number): Promise<Toc> {
  return invoke<Toc>('reader_toc', { session });
}

/**
 * 읽던 위치를 저장하고 그 자리의 원본 바이트를 받는다. 차례를 지키려고 앞의 응답이 온 뒤에 다음 것을
 * 보낸다.
 */
export function readerSavePosition(session: number, at: ViewPos): Promise<number> {
  return invoke<number>('reader_save_position', { session, at });
}

/**
 * `end`에서 끝나는 조각의 마지막 글자까지 보였다고 알린다. 책의 마지막 글이면 참이고, `finish`면 다 읽은
 * 것으로 적는다.
 */
export function readerSeenEnd(session: number, end: number, finish: boolean): Promise<boolean> {
  return invoke<boolean>('reader_seen_end', { session, end, finish });
}

/** 작품에서 지금 읽는 책 다음의 파일. 작품에 들지 않았거나 마지막 권이면 `null`이다. */
export function readerNextFile(session: number): Promise<NextFile | null> {
  return invoke<NextFile | null>('reader_next_file', { session });
}

/** 원본 바이트마다 조각 안의 자리. 모두 `segment`에서 시작하는 조각 안의 바이트여야 한다. */
export function readerPlaces(
  session: number,
  segment: number,
  bytes: number[],
): Promise<ViewPos[]> {
  return invoke<ViewPos[]>('reader_places', { session, segment, bytes });
}

/** 고를 수 있는 인코딩마다 첫 몇 줄. 아무것도 저장하지 않는다. */
export function readerEncodingPreview(session: number): Promise<EncodingPreview[]> {
  return invoke<EncodingPreview[]>('reader_encoding_preview', { session });
}

/** 인코딩을 바꾸고 그 책에 저장한다. 읽던 바이트가 있는 조각이 온다. */
export function readerSetEncoding(session: number, encoding: string): Promise<SegmentAt> {
  return invoke<SegmentAt>('reader_set_encoding', { session, encoding });
}

/** 하드 랩을 풀지 정하고 그 책에 저장한다. 읽던 바이트가 있는 조각이 온다. */
export function readerSetUnwrap(session: number, unwrap: boolean): Promise<SegmentAt> {
  return invoke<SegmentAt>('reader_set_unwrap', { session, unwrap });
}

/** 화면의 자리에 북마크를 더한다. 같은 바이트에 이미 있으면 그것이 온다. */
export function bookmarkAdd(session: number, at: ViewPos): Promise<Bookmark> {
  return invoke<Bookmark>('bookmark_add', { session, at });
}

/** 책의 북마크. 책에 나오는 차례다. */
export function bookmarkList(book: number): Promise<Bookmark[]> {
  return invoke<Bookmark[]>('bookmark_list', { book });
}

/** 북마크를 지운다. 이미 없으면 아무 일도 없다. */
export function bookmarkRemove(bookmark: number): Promise<void> {
  return invoke('bookmark_remove', { bookmark });
}

/** 책을 닫고 끝나지 않은 뒤 작업을 취소한다. 읽던 위치는 바로 쓴다. 고르지 않고 그만둘 때도 부른다. */
export function readerClose(session: number): Promise<void> {
  return invoke('reader_close', { session });
}

/**
 * 책에서 찾고 검색의 번호를 받는다. 같은 책의 앞 검색은 취소된다. 결과는 `results`로 오고 이 응답보다
 * 먼저 올 수 있다. 빈칸뿐이면 `invalid_input`, 앞뒤 빈칸을 뺀 글이 1,000자를 넘으면 `input_too_long`으로
 * 거절된다.
 *
 * `order`는 세션 안에서 누른 차례대로 1부터 매긴 순번이다. 요청이 뒤바뀌어 도착해도 나중에 누른 검색이
 * 남고, 늦게 온 앞 검색에는 `cancelled`만 온다.
 */
export function searchStart(
  session: number,
  query: string,
  order: number,
  results: Channel<SearchEvent>,
): Promise<number> {
  return invoke<number>('search_start', { session, query, order, results });
}

/** 검색을 멈춘다. `results`로 `cancelled`가 온다. 이미 끝났으면 아무 일도 없다. */
export function searchCancel(search: number): Promise<void> {
  return invoke('search_cancel', { search });
}

/** 바꿀 설정만 담는다. `null`은 기본값으로 되돌린다. */
export type SettingsPatch = { [Key in keyof Settings]?: Settings[Key] | null };

/** 기본값을 채운 설정 전체를 받는다. 저장소를 열지 못했으면 `db_*` 코드의 `AppError`로 거절된다. */
export function settingsGet(): Promise<Settings> {
  return invoke<Settings>('settings_get');
}

/** 설정을 바꾸고 바뀐 뒤의 전체를 받는다. 하나라도 잘못됐으면 아무것도 바꾸지 않고 거절된다. */
export function settingsSet(patch: SettingsPatch): Promise<Settings> {
  return invoke<Settings>('settings_set', { patch });
}

/** 글꼴 파일을 고르는 창을 띄우고 데이터 폴더로 복사한다. 고르지 않으면 `cancelled`로 거절된다. */
export function fontImport(): Promise<FontInfo> {
  return invoke<FontInfo>('font_import');
}

/** 불러온 글꼴을 받는다. */
export function fontList(): Promise<FontInfo[]> {
  return invoke<FontInfo[]>('font_list');
}

/** 글꼴을 목록에서 빼고 복사본을 지운다. 쓰던 글꼴이면 저장된 설정도 기본 글꼴로 돌아간다. */
export function fontRemove(font: number): Promise<void> {
  return invoke('font_remove', { font });
}

/** 글꼴 파일의 바이트. 복사본이 없거나 바뀌었으면 `font_invalid`로 거절된다. */
export function fontBytes(font: number): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>('font_bytes', { font });
}

/** 전체 화면을 켜거나 끈다. 끄면 앞의 크기와 최대화 상태로 돌아간다. */
export function windowSetFullscreen(on: boolean): Promise<void> {
  return invoke('window_set_fullscreen', { on });
}

/** 고른 테마로 첫 화면을 그렸다고 알린다. Rust가 켤 때 비켜 둔 웹뷰를 제자리로 옮긴다. */
export function windowShowPage(): Promise<void> {
  return invoke('window_show_page');
}
