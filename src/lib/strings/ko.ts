import type { Action } from '../keys/key-map';

/**
 * 화면 문구 전부. 화면에 보이는 글자는 이 파일에만 둔다(APP-01).
 *
 * 키 이름: `<화면이나 영역>.<대상>[.<상태나 역할>]`. 영문 소문자, 숫자, 밑줄만 쓰고 점으로 나눈다.
 * 오류 문구는 `error.<오류 코드>.title`과 `error.<오류 코드>.action`이다(docs/architecture.md 3.5절).
 * 바뀌는 값은 `{이름}`으로 적고 `text(key, { 이름: 값 })`으로 채운다.
 */
export const ko = {
  'app.name': 'Moon Page',
  'start.version.loading': '버전 확인 중',
  'start.version.failed': '버전을 불러오지 못했습니다.',

  'library.title': '서재',
  'library.count': '{count}권',
  'library.loading': '서재를 불러오는 중입니다.',
  'library.failed': '서재를 불러오지 못했습니다.',
  'library.sort': '정렬',
  'library.sort.recent': '최근 읽은 순',
  'library.sort.title': '제목 순',
  'library.sort.added': '추가한 순',
  'library.continue': '이어 읽기',
  'library.continue.key': 'Enter',
  'library.continue.book': '{title} 이어 읽기',
  'library.read': '읽기',
  'library.read.book': '{title} 읽기',
  'library.details': '고른 책',
  'library.details.toggle': '고른 책 보기',
  'library.details.close': '고른 책 닫기',
  'library.details.empty':
    '책을 고르면 언제 어디까지 읽었는지 여기에 나옵니다. 두 번 누르거나 Enter를 누르면 책이 열립니다.',
  'library.details.read_at': '마지막으로 읽은 때',
  'library.details.chapter': '읽던 장',
  'library.all': '모든 책',
  'library.status.new': '새 책',
  'library.status.done': '다 읽음',
  'library.status.reading': '{percent}% · {when}',
  'library.status.done_at': '다 읽음 · {when}',
  'library.status.missing': '파일을 찾을 수 없음',
  'library.read_at': '{when}에 읽음',
  'library.relocate': '다시 찾기',
  'library.relocate.book': '{title} 다시 찾기',
  'library.empty.title': '아직 서재에 책이 없습니다',
  'library.empty.note': 'TXT 파일을 열면 서재에 들어가고, 다음에 열 때 읽던 곳에서 이어집니다.',
  'library.empty.drop': 'TXT 파일을 여기로 끌어다 놓으세요.',

  'book.info': '책 정보',
  'book.info.tip': '{name} Alt+Enter',
  'book.info.of': '{title} 책 정보',
  'book.title': '제목',
  'book.author': '작가',
  'book.save': '저장',
  'book.title.required': '제목을 입력하세요.',
  'book.too_long': '제목과 작가는 500자까지 쓸 수 있습니다.',
  'book.remove': '서재에서 빼기',
  'book.remove.title': '이 책을 서재에서 뺄까요?',
  'book.remove.note': '원본 TXT 파일은 지우지 않습니다.',
  'book.remove.history': '읽기 기록도 지우기',
  'book.remove.history.note':
    '읽던 위치와 북마크가 사라지고 되돌릴 수 없습니다. 지우지 않으면 같은 파일을 다시 넣었을 때 이어서 읽습니다.',
  'book.remove.confirm': '빼기',

  'work.badge': '작품',
  'work.place': '{position}/{count} 파일',
  'work.files': '파일 {count}개',
  'work.info': '작품 정보',
  'work.info.of': '{title} 작품 정보',
  'work.order': '파일 순서',
  'work.order.note':
    '처음 순서는 파일 이름 순입니다. 손잡이를 끌거나 {keys} 순서를 바꿉니다. 파일 이름을 두 번 누르면 책이 열립니다. 이어 읽기는 작품 단위로 기억합니다.',
  'work.moved': '{position}번째로 옮김',
  'work.up': '{name} 위로',
  'work.down': '{name} 아래로',
  'work.open': '{name} 열기',
  'work.size.mb': '{size}MB',
  'work.size.kb': '{size}KB',
  'work.volume.done': '다 읽음',
  'work.volume.unread': '안 읽음',
  'work.volume.reading': '읽는 중 · {percent}%',
  'work.add': '파일 더하기',
  'work.dissolve': '묶음 풀기',
  'work.dissolve.title': '작품 묶음을 풀까요?',
  'work.dissolve.note': '책과 읽던 위치, 북마크는 서재에 그대로 남습니다.',
  'work.group': '작품으로 묶기',
  'work.group.note': '여러 파일로 나뉜 작품을 하나로 묶어 이어 읽습니다.',
  'work.pick': '작품으로 묶을 책을 고르세요.',
  'work.pick.add': '"{title}"에 더할 책을 고르세요.',
  'work.picked': '{count}권 고름',
  'work.pick.group': '묶기',
  'work.pick.add.confirm': '더하기',
  'work.group.title': '작품 제목',
  'work.group.order': '파일 이름 순으로 놓습니다. 순서는 묶은 뒤에 바꿀 수 있습니다.',
  'work.group.moves':
    '이미 다른 작품에 든 책이 있습니다. "{title}"의 파일 {count}개가 옮겨 오고, "{title}" 묶음은 없어집니다.',
  'work.group.moves.removed':
    '서재에서 뺀 파일 {removed}개는 다시 넣어도 이 작품으로 돌아오지 않습니다.',
  'work.group.moves.kept':
    '이미 다른 작품에 든 책이 있습니다. "{title}"의 파일 {count}개가 옮겨 옵니다. 서재에서 뺀 파일 {removed}개는 "{title}" 묶음에 남습니다.',
  'work.title.too_long': '작품 제목은 500자까지 쓸 수 있습니다.',

  'next.finished': '{name} 파일을 다 읽었습니다.',
  'next.file': '다음 파일: {name}',
  'next.missing': '다음 파일을 찾을 수 없습니다. 옮겼다면 다시 찾아 주세요.',
  'next.open': '이어 읽기',
  'next.key': 'Enter',
  'next.hint': '또는 다음 쪽 키',
  'next.hint.scroll': '다음 쪽 키로도 넘어갑니다.',
  'next.label': '다음 파일 이어 읽기',

  'when.today': '오늘',
  'when.yesterday': '어제',
  'when.days': '{days}일 전',
  'when.last_week': '지난주',
  'when.date': '{month}월 {day}일',
  'when.date.year': '{year}년 {month}월 {day}일',
  'when.time': '{day} {part} {hour}:{minute}',
  'when.time.dawn': '새벽',
  'when.time.morning': '오전',
  'when.time.afternoon': '오후',
  'when.time.evening': '저녁',
  'when.time.night': '밤',

  'reader.opening': '책을 여는 중입니다.',
  'reader.body': '본문',
  'reader.toolbar': '도구 막대',
  'reader.back': '서재',
  'reader.return': '원래 자리로',
  'reader.toc': '목차',
  'reader.bookmark': '북마크',
  'reader.fullscreen.on': '전체 화면',
  'reader.fullscreen.off': '전체 화면 끝내기',
  'reader.separator': ' · ',
  'reader.pending': '준비 중',
  'reader.percent': '{percent}%',
  'reader.guide': '위쪽으로 포인터를 옮기거나 {key} 누르면 도구가 나옵니다. 오른쪽 클릭도 됩니다.',
  'reader.guide.close': '알겠습니다',

  'toc.pending': '목차를 만드는 중입니다.',
  'toc.failed': '목차를 만들지 못했습니다. 책을 다시 열면 다시 만듭니다.',
  'toc.current': '읽는 중',
  'toc.chapters': '장 {count}개 · 자동으로 찾음',
  'toc.parts': '부분 {count}개 · 글자 수로 나눔',

  'search.tab': '검색',
  'search.query': '찾을 말',
  'search.start': '찾기',
  'search.required': '찾을 말을 입력하세요.',
  'search.too_long': '검색어는 1,000자까지 쓸 수 있습니다.',
  'search.searching': '찾는 중…',
  'search.count': '{count}개',
  'search.done': '{count}개를 찾았습니다.',
  'search.none': '찾은 곳이 없습니다.',
  'search.stopped': '끝까지 찾지 않았습니다. 지금까지 {count}개를 찾았습니다.',
  'search.truncated': '결과가 너무 많습니다. 검색어를 더 길게 써 보세요.',
  'search.prev': '이전 결과',
  'search.next': '다음 결과',
  'search.position': '결과 {count}개 가운데 {index}번째',
  'bookmark.tab': '북마크 {count}',
  'bookmark.empty': '북마크가 없습니다. {key} 누르면 지금 보는 곳이 여기에 모입니다.',
  'bookmark.empty.no_key':
    '북마크가 없습니다. 도구 막대의 북마크 단추를 누르면 지금 보는 곳이 여기에 모입니다.',
  'bookmark.remove': '북마크 지우기: {snippet}',
  'bookmark.remove.short': '북마크 지우기',
  'bookmark.added': '북마크를 넣었습니다.',
  'bookmark.removed': '북마크를 지웠습니다.',

  'choose.title': '어느 책에서 이어 읽을까요?',
  'choose.note':
    '방금 연 파일과 앞부분이 같은 책이 서재에 {count}권 있습니다. 고른 책의 읽던 곳에서 이어 읽습니다.',
  'choose.new': '새 책으로 넣기',
  'choose.new.note': '처음부터 읽습니다.',
  'choose.cancel': '취소',
  'choose.confirm': '이어 읽기',

  'encoding.suspect': '글자가 깨져 보이나요?',
  'encoding.label': '인코딩',
  'encoding.change': '인코딩 바꾸기',
  'encoding.change.short': '바꾸기',
  'encoding.title': '어떤 글이 바르게 보이나요?',
  'encoding.note': '바르게 보이는 것을 고르세요. 파일은 바뀌지 않습니다.',
  'encoding.current': '지금',
  'encoding.empty': '보여 줄 글이 없습니다.',
  'encoding.confirm': '이 인코딩으로 읽기',
  'encoding.changed': '인코딩을 바꿨습니다.',

  'edition.new': '내용이 바뀐 새 판일 수 있습니다. 읽던 곳에서 이어 읽습니다.',
  'edition.restart': '처음부터',
  'merged.elsewhere': '이미 서재에 있던 책입니다. 전에 읽던 곳이 따로 있습니다.',
  'merged.go': '읽던 곳으로',
  'left_work.message':
    '서재에 같은 파일이 있어 한 권으로 합쳤습니다. 작품 "{work}"에서 "{title}" 한 권이 빠졌고, 책은 작품 "{kept}"에 있습니다.',

  'position_not_saved.title': '파일을 확인하지 못해 지금 읽는 곳은 저장되지 않습니다.',
  'position_not_saved.action': '"다시 열기"를 누르세요.',

  'font_unusable.title': '고른 글꼴을 쓸 수 없어 마루 부리로 보입니다.',
  'font_unusable.action': '설정에서 글꼴 파일을 다시 불러오세요.',

  'keys_reverted.title': '앞의 키를 저장하지 못해 이어서 바꾼 키도 되돌렸습니다.',
  'keys_reverted.action': '지금 키를 확인하고 다시 바꾸세요.',

  'files.open': '파일 열기',
  'files.drop': '놓으면 서재에 넣습니다.',
  'files.added': '{count}권을 넣었습니다.',
  'files.existing': '{count}권은 이미 있어 뺐습니다.',
  'files.failed': '{count}개는 열 수 없어 뺐습니다.',

  'folder.add': '폴더 추가',
  'folder.adding': '폴더에서 TXT 파일을 찾아 넣는 중입니다.',
  'folder.progress': '파일 {scanned}개를 확인했고 {added}권을 넣었습니다.',
  'folder.cancelled': '폴더 추가를 멈췄습니다.',
  'folder.empty': '폴더에 넣을 TXT 파일이 없습니다.',
  'folder.unreadable': '열 수 없는 파일이나 폴더 {count}개는 건너뛰었습니다.',
  'folder.limit.depth': '8단계보다 깊은 폴더는 건너뛰었습니다.',
  'folder.limit.count': '폴더가 커서 10,000권까지만 넣었습니다.',

  'settings.title': '보기 설정',
  'settings.note': '모든 책에 똑같이 적용됩니다.',
  'settings.open': '설정',
  'settings.loading': '설정을 불러오는 중입니다.',
  'settings.failed': '설정을 불러오지 못했습니다.',
  'settings.instant': '바꾸면 본문에 바로 보입니다.',
  'settings.reset': '기본값으로 되돌리기',
  'settings.font': '글꼴',
  'settings.size': '크기와 간격',
  'settings.theme': '테마',
  'settings.advanced': '고급 설정',
  'settings.book': '이 책에만 적용',
  'settings.unwrap': '끊긴 줄 이어 붙이기',
  'settings.app': '앱',
  'settings.update': '업데이트 확인',
  'settings.shortcuts': '단축키 보기',
  'settings.data_folder.note': '데이터를 복사해 두려면 앱을 닫고 이 폴더를 통째로 복사하세요.',

  'about.title': '앱 정보',
  'about.webview': 'WebView2',
  'about.webview.unknown': '알 수 없음',
  'about.repository': '저장소 열기',
  'about.notices': '라이선스 고지',
  'about.notices.none': '라이선스 고지는 설치 파일로 설치한 앱에만 들어 있습니다.',

  'notices.loading': '라이선스 고지를 불러오는 중입니다.',
  'notices.failed': '라이선스 고지를 불러오지 못했습니다.',

  'font.maru_buri': '마루 부리',
  'font.maru_buri.note': '기본',
  'font.malgun_gothic': '맑은 고딕',
  'font.malgun_gothic.note': 'Windows 글꼴',
  'font.unusable': '쓸 수 없음',
  'font.import': '글꼴 파일 불러오기(ttf, otf)',

  'typo.size': '글자 크기',
  'typo.size.smaller': '글자 작게',
  'typo.size.larger': '글자 크게',
  'typo.line_height': '줄 간격',
  'typo.mode': '읽기 방식',
  'typo.mode.page': '페이지',
  'typo.mode.scroll': '스크롤',
  'typo.columns': '단',
  'typo.columns.auto': '자동',
  'typo.columns.1': '1단',
  'typo.columns.2': '2단',
  'typo.columns.note': '설정이 열려 있는 동안에는 1단으로 보입니다.',
  'typo.max_line': '최대 줄 길이',
  'typo.max_line.value': '{count}자',
  'typo.margin': '여백',
  'typo.margin.narrow': '좁게',
  'typo.margin.normal': '보통',
  'typo.margin.wide': '넓게',
  'typo.paragraph_spacing': '문단 간격',
  'typo.paragraph_spacing.none': '없음',
  'typo.paragraph_spacing.value': '{em}자',
  'typo.align': '정렬',
  'typo.align.left': '왼쪽',
  'typo.align.justify': '양쪽',
  'typo.indent': '첫 줄 들여쓰기',
  'reader.turn_animation': '넘김 애니메이션',

  'theme.light': '밝게',
  'theme.dark': '어둡게',
  'theme.sepia': '세피아',
  'theme.custom': '사용자 색',
  'theme.sample': '가',
  'theme.follow_os': 'OS 따르기',
  'theme.light_pair': '밝을 때',
  'theme.dark_pair': '어두울 때',
  'theme.background': '바탕색',
  'theme.text': '글자색',
  'theme.contrast': '대비',
  'theme.contrast.value': '{ratio}:1',
  'theme.contrast.low': '글자와 바탕의 대비가 낮아 읽기 어려울 수 있습니다.',
  'theme.custom.reset': '기본 색으로 되돌리기',

  'keys.title': '단축키',
  'keys.note': '한 글자 단축키는 쓰지 않습니다.',
  'keys.none': '없음',
  'keys.section.read': '읽기',
  'keys.section.move': '이동',
  'keys.section.find': '찾기·북마크',
  'keys.section.window': '창',
  'keys.section.work': '작품 상세',
  'keys.section.shelf': '서재',
  'keys.shelf.move': '책 옮기기',
  'keys.shelf.open': '책 열기',
  'keys.shelf.info': '책 정보',
  'keys.next': '다음 쪽',
  'keys.prev': '이전 쪽',
  'keys.mode': '페이지·스크롤 모드 바꾸기',
  'keys.larger': '글자 크기 키우기',
  'keys.smaller': '줄이기',
  'keys.default_size': '글자 크기 기본',
  'keys.next_chapter': '다음 장',
  'keys.prev_chapter': '이전 장',
  'keys.chapter_start': '장 처음',
  'keys.chapter_end': '장 끝',
  'keys.book_start': '책 처음',
  'keys.book_end': '책 끝',
  'keys.back': '원래 자리로',
  'keys.toc': '목차',
  'keys.search': '본문 검색',
  'keys.next_result': '다음 결과',
  'keys.prev_result': '이전 결과',
  'keys.bookmark': '북마크 추가',
  'keys.bookmarks': '북마크 목록',
  'keys.open_bar': '도구 막대 열고 닫기',
  'keys.close': '열린 것 닫기',
  'keys.settings': '설정',
  'keys.open_files': '파일 열기',
  'keys.library': '책 닫고 서재로',
  'keys.fullscreen': '전체 화면',
  'keys.shortcuts': '단축키 목록',
  'keys.volume_up': '고른 파일을 위로',
  'keys.volume_down': '아래로 옮기기',
  // 한 줄에 동작 하나만 적을 때의 이름. 없으면 위의 이름이다.
  'keys.smaller.alone': '글자 크기 줄이기',
  'keys.volume_up.alone': '고른 파일을 위로 옮기기',
  'keys.volume_down.alone': '고른 파일을 아래로 옮기기',

  'change_keys.open': '키 바꾸기',
  'change_keys.title': '단축키 바꾸기',
  'change_keys.of': '{action} 키 바꾸기',
  'change_keys.changed': '바꿈',
  'change_keys.fixed': '바꿀 수 없음',
  'change_keys.done': '완료',
  'change_keys.change': '바꾸기',
  'change_keys.change.key': '{key} 바꾸기',
  'change_keys.remove': '빼기',
  'change_keys.remove.key': '{key} 빼기',
  'change_keys.add': '키 더하기',
  'change_keys.reset': '기본값으로 되돌리기',
  'change_keys.stop': '그만두기',
  'change_keys.move': '옮기기',
  'change_keys.waiting': '새 키를 누르세요',
  'change_keys.waiting.note':
    '새 키를 누르세요. 그만두려면 Esc를 누르세요. 아무 반응이 없으면 Windows나 다른 프로그램이 쓰는 키입니다.',
  'change_keys.taken': '{key} {action}에서 쓰고 있습니다.',
  'change_keys.taken.ask': '이 기능으로 옮길까요?',
  'change_keys.result.changed': '{key} 바꿨습니다.',
  'change_keys.result.added': '{key} 더했습니다.',
  'change_keys.result.removed': '{key} 뺐습니다.',
  'change_keys.result.reset': '기본값으로 되돌렸습니다.',
  'change_keys.result.same': '키를 바꾸지 않았습니다.',
  'change_keys.refused.leave':
    'Esc와 Tab은 창을 닫거나 단추 사이를 옮겨 다니는 데 쓰므로 다른 키를 누르세요.',
  'change_keys.refused.system': 'Windows나 화면 읽기 프로그램이 쓰는 키이므로 다른 키를 누르세요.',
  'change_keys.refused.ime': '한글이나 특수 문자를 입력할 때 쓰는 키이므로 다른 키를 누르세요.',
  'change_keys.refused.edit': '글을 고치거나 고를 때 쓰는 키이므로 다른 키를 누르세요.',
  'change_keys.refused.single':
    '글을 쓸 때 누르는 키이므로 Ctrl과 함께 누르거나 F2 같은 F 키를 누르세요.',
  'change_keys.refused.move':
    '쪽을 넘기거나 자리를 옮기는 기능에만 쓸 수 있는 키이므로 다른 키를 누르세요.',
  'change_keys.refused.enter': '단추를 누를 때 쓰는 키이므로 다른 키를 누르세요.',
  'change_keys.refused.other':
    '단축키로 쓸 수 없는 키이므로 Ctrl과 글자를 함께 누르거나 F2 같은 F 키를 누르세요.',
  'change_keys.refused.already': '이 기능에 이미 있는 키이므로 다른 키를 누르세요.',
  'change_keys.refused.stuck':
    '{key} {action}의 하나뿐인 키이므로 먼저 {action}에 다른 키를 더하세요.',
  'change_keys.refused.last': '이 기능에는 키가 하나는 있어야 하므로 먼저 다른 키를 더하세요.',
  'change_keys.refused.full': '키는 {count}개까지 넣을 수 있으므로 먼저 하나를 빼세요.',
  'change_keys.reset_all': '모두 기본값으로',
  'change_keys.reset_all.title': '단축키를 모두 기본값으로 되돌릴까요?',
  'change_keys.reset_all.note': '직접 바꾼 키가 모두 사라집니다.',
  'change_keys.reset_all.yes': '모두 되돌리기',
  'change_keys.reset_all.result': '모두 기본값으로 되돌렸습니다.',

  'action.close': '닫기',
  'action.cancel': '취소',
  'action.retry': '다시 시도',
  'action.relocate': '파일 다시 찾기',
  'action.reopen': '다시 열기',
  'action.open_data_folder': '데이터 폴더 열기',

  'report.copy': '문제 보고서 복사',
  'report.copied': '복사했습니다. 내용을 확인하고 열린 페이지에 붙여 넣으세요.',
  'report.copied_only':
    '복사했지만 페이지를 열지 못했습니다. GitHub의 moon-page 저장소에서 새 이슈를 만들어 붙여 넣으세요.',
  'report.failed': '문제 보고서를 복사하지 못했습니다. 다시 시도하세요.',

  'recovered.title': '지난번에 앱이 예기치 않게 종료되었습니다.',

  'update.ask.title': '업데이트 확인을 할까요?',
  'update.ask.note':
    '하루 한 번 GitHub에서 새 버전이 있는지 확인합니다. 앱 이름과 버전 말고는 보내지 않습니다.',
  'update.ask.yes': '확인하기',
  'update.ask.no': '확인하지 않기',
  'update.available': '새로운 {version} 버전이 있습니다.',
  'update.open': '내려받기 페이지 열기',

  'error.file_not_found.title': '파일을 찾을 수 없습니다.',
  'error.file_not_found.action': '옮겼다면 "파일 다시 찾기"를 누르세요.',
  'error.file_permission.title': '파일을 읽을 권한이 없습니다.',
  'error.file_permission.action': '파일 속성에서 권한을 확인하세요.',
  'error.file_locked.title': '다른 프로그램이 파일을 쓰고 있습니다.',
  'error.file_locked.action': '그 프로그램을 닫고 다시 시도하세요.',
  'error.empty_file.title': '빈 파일입니다.',
  'error.empty_file.action': '내용이 있는 파일을 여세요.',
  'error.not_text.title': '텍스트 파일이 아닌 것 같습니다.',
  'error.not_text.action': 'TXT 파일인지 확인하세요.',
  'error.file_in_library.title': '이미 서재에 있는 다른 책의 파일입니다.',
  'error.file_in_library.action': '다른 파일을 고르세요.',
  'error.file_changed.title': '읽는 동안 파일이 바뀌었습니다.',
  'error.file_changed.action': '"다시 열기"를 누르세요.',
  'error.io.title': '파일을 읽지 못했습니다.',
  'error.io.action': '다시 시도하고, 계속되면 문제 보고서를 보내 주세요.',
  'error.font_invalid.title': '이 글꼴 파일은 쓸 수 없습니다.',
  'error.font_invalid.action': 'ttf·otf 파일인지 확인하세요.',
  'error.font_too_large.title': '글꼴 파일이 너무 큽니다.',
  'error.font_too_large.action': '50MB 이하의 글꼴 파일을 고르세요.',
  'error.input_too_long.title': '입력이 너무 깁니다.',
  'error.input_too_long.action': '제목은 500자, 검색어는 1,000자까지 쓸 수 있습니다.',
  'error.db_newer.title': '더 새 버전의 앱에서 만든 데이터입니다.',
  'error.db_newer.action': '앱을 최신 버전으로 올리세요.',
  'error.db_migration_failed.title': '데이터를 새 형식으로 바꾸지 못해 이전 상태로 되돌렸습니다.',
  'error.db_migration_failed.action': '문제 보고서를 보내 주세요.',
  'error.db_restore_failed.title':
    '데이터를 새 형식으로 바꾸지 못했고 이전 상태로 되돌리지도 못했습니다.',
  'error.db_restore_failed.action': '데이터 폴더를 열어 백업으로 되돌리세요.',
  'error.db_corrupt.title': '저장된 데이터가 손상되었습니다.',
  'error.db_corrupt.action': '데이터 폴더를 열어 백업으로 되돌리세요.',
  'error.network_unavailable.title': '업데이트를 확인하지 못했습니다.',
  'error.network_unavailable.action': '나중에 다시 시도하세요.',
  'error.data_folder_missing.title': '데이터 폴더를 찾지 못했습니다.',
  'error.data_folder_missing.action': '앱을 다시 시작하세요.',
  'error.data_folder_failed.title': '데이터 폴더를 열지 못했습니다.',
  'error.data_folder_failed.action': '다시 시도하세요.',
  'error.invalid_input.title': '요청을 처리하지 못했습니다.',
  'error.invalid_input.action': '문제 보고서를 보내 주세요.',
  'error.internal.title': '예상하지 못한 문제가 생겼습니다.',
  'error.internal.action': '문제 보고서를 보내 주세요.',
} as const;

export type StringKey = keyof typeof ko;

/** 키에 맞는 화면 문구를 돌려준다. 채울 값을 빠뜨리면 예외를 던진다. */
export function text(key: StringKey, values: Record<string, string | number> = {}): string {
  return ko[key].replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`문구 ${key}에 넣을 값이 없습니다: ${name}`);
    }
    return String(value);
  });
}

/** 키 이름을 읽을 때의 받침. 엘, 알, 일, 칠, 팔은 ㄹ이고, 엠, 엔, 영, 삼, 육, 세미콜론, 업, 다운, 홈은 다른 받침이다. */
const rieul = /[LR178]$/;
const closed = /(?:[MN036;]|PgUp|PgDn|Home)$/;

/** 키 이름에 "을"이나 "를"을 붙인다: "Enter를", "Ctrl+M을". */
export const keyAsObject = (key: string): string =>
  key + (rieul.test(key) || closed.test(key) ? '을' : '를');

/** 키 이름에 "은"이나 "는"을 붙인다: "Enter는", "Ctrl+M은". */
export const keyAsTopic = (key: string): string =>
  key + (rieul.test(key) || closed.test(key) ? '은' : '는');

/** 키 이름에 "로"나 "으로"를 붙인다: "Alt+↑로", "F8로", "F3으로". */
export const keyAsMeans = (key: string): string => key + (closed.test(key) ? '으로' : '로');

/** 동작 하나만 적을 때의 이름. 목록의 "줄이기"처럼 앞의 이름에 기댄 것은 온전한 이름으로 바꾼다. */
export function actionName(action: Action): string {
  const alone = `keys.${action}.alone`;
  return text(alone in ko ? (alone as StringKey) : `keys.${action}`);
}

/** 인코딩의 이름. 목록에 없는 것은 표준 이름 그대로 보인다. */
const encodings: Record<string, string> = {
  'UTF-8': '유니코드(UTF-8)',
  'EUC-KR': '한국어(CP949, EUC-KR)',
  'UTF-16LE': '유니코드(UTF-16 LE)',
  'UTF-16BE': '유니코드(UTF-16 BE)',
  Shift_JIS: '일본어(Shift_JIS)',
  GBK: '중국어 간체(GBK)',
  Big5: '중국어 번체(Big5)',
};

export const encodingName = (encoding: string): string => encodings[encoding] ?? encoding;
