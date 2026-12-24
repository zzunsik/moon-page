/* moon-page 디자인 시안 공용 스크립트.
 * - 본문·서재 데이터는 이 시안을 위해 지어낸 것이다(실제 소설 본문 아님).
 * - 화면은 주소의 해시로 고른다: #s=<화면>&t=<테마>. ?cap=1이면 고르기 막대를 숨긴다.
 * - 캡처할 때 [data-c] 요소의 글자색과 실제 바탕색으로 대비를 계산해 #contrast-out에 적는다.
 * 외부 리소스를 쓰지 않는다. */
(function () {
  'use strict';

  const BOOK = {
    title: '달빛 정류장',
    author: '한여울',
    chapter: '제12화 마지막 버스',
    nextChapter: '제13화 비 그친 새벽',
    percent: 42,
  };

  // 지어낸 본문. 이 시안을 위해 새로 쓴 문장이다.
  const PARAS = [
    '정류장 표지판은 비에 젖어 글자가 반쯤 지워져 있었다. 서하는 우산을 접고 처마 밑으로 들어가 손목시계를 보았다. 열한 시 사십 분. 시간표대로라면 마지막 버스는 이미 지나간 뒤였다.',
    '그래도 그녀는 기다렸다. 이 정류장에서는 시간표가 맞은 적이 한 번도 없었다. 버스는 늘 조금 늦거나 조금 일렀고, 어떤 밤에는 아예 오지 않았다. 그런데도 동네 사람들은 이곳을 떠나지 않았다.',
    '“아직 안 갔어요?”',
    '목소리가 들린 쪽을 돌아보니 편의점 앞에서 담배를 끄던 청년이 이쪽을 보고 있었다. 회색 점퍼에 낡은 운동화. 낮에 본 적이 있는 얼굴이었다.',
    '“버스 기다려요.”',
    '“막차는 끊겼을 텐데.”',
    '“여기 버스는 시간표를 안 보잖아요.”',
    '청년이 웃었다. 웃음소리가 빗소리에 섞여 금방 흩어졌다. 그는 주머니에서 동전 몇 개를 꺼내 손바닥 위에서 굴리더니, 자판기에서 따뜻한 보리차 두 캔을 뽑아 하나를 내밀었다.',
    '서하는 잠깐 망설이다 캔을 받았다. 손끝이 녹으면서 그제야 자기가 얼마나 오래 서 있었는지 알 수 있었다. 길 건너 세탁소 간판의 불이 하나씩 꺼졌고, 골목 끝 가로등만 남았다.',
    '“이 동네 사람들은 버스가 늦어도 화를 안 내요. 왜 그런지 알아요?”',
    '“글쎄요.”',
    '“기다리는 동안 하는 얘기가 있거든요. 버스가 늦을수록 얘기가 길어지고, 얘기가 길어질수록 내일이 조금 덜 무서워진대요.”',
    '서하는 대꾸하지 않고 보리차를 한 모금 마셨다. 미지근하고 달았다. 멀리서 낮은 엔진 소리가 들렸다. 젖은 아스팔트 위로 노란 불빛 두 개가 천천히 커졌다.',
    '버스였다. 앞 유리 위의 행선지 판에는 어디에도 없는 정류장 이름이 적혀 있었다. 달빛 정류장. 서하는 그 이름을 소리 내지 않고 입 모양으로만 따라 읽었다.',
    '문이 열리자 운전석의 노인이 고개를 끄덕였다. 요금함은 비어 있었고, 좌석에는 아무도 없었다. 청년은 정류장에 그대로 선 채 손을 흔들었다.',
    '“안 타요?”',
    '“저는 내일 거 타요. 오늘은 그쪽 차례예요.”',
    '버스가 출발했다. 창밖으로 정류장이 멀어지고, 편의점 불빛이 작아지고, 마침내 골목 끝의 가로등까지 어둠에 잠겼다. 그 뒤로는 달빛뿐이었다. 길은 보이지 않는데 바퀴는 무언가를 단단히 딛고 있었다.',
    '서하는 창에 이마를 대고 눈을 감았다. 오래전에 잊었다고 생각한 목소리가 하나 떠올랐다. 기다리는 사람이 있으면 버스는 반드시 온다고, 어릴 때 할머니가 몇 번이나 말해 주던 목소리였다.',
    '얼마나 달렸을까. 버스가 속도를 줄이더니 소리 없이 멈추었다. 운전석의 노인이 처음으로 입을 열었다.',
    '“다 왔습니다. 내리실 곳은 손님이 정하시는 겁니다.”',
    '서하는 대답 대신 창밖을 보았다. 거기에는 아까 떠나온 것과 똑같이 생긴 정류장이 서 있었다. 다만 표지판의 글자는 젖지 않았고, 처마 밑에는 누군가 두고 간 우산 하나가 기대어 있었다.',
    '그녀는 가방끈을 고쳐 메고 일어섰다. 발밑의 계단이 한 칸씩 삐걱거렸다. 마지막 계단에서 내려서는 순간, 등 뒤에서 문이 닫히는 소리가 아주 작게 들렸다.',
  ];

  const PARAS_NEXT = [
    '비는 새벽이 되어서야 그쳤다. 정류장 지붕 끝에 매달린 물방울이 하나씩 떨어질 때마다 웅덩이에 작은 달이 생겼다가 사라졌다.',
    '서하는 벤치에 앉아 우산을 무릎 위에 올려 두었다. 손잡이에는 이름표가 붙어 있었다. 반쯤 지워진 글씨였지만, 그녀는 그것이 누구의 이름인지 금방 알아보았다.',
    '“결국 왔네.”',
    '뒤에서 들린 목소리는 놀랄 만큼 가까웠다.',
  ];

  const CHAPTERS = [
    '프롤로그', '제1화 비 오는 금요일', '제2화 편의점 청년', '제3화 늦은 시간표', '제4화 할머니의 우산',
    '제5화 세탁소 간판', '제6화 첫 번째 승객', '제7화 젖지 않는 표지판', '제8화 동전 세 개', '제9화 골목 끝 가로등',
    '제10화 보리차', '제11화 어디에도 없는 노선', '제12화 마지막 버스', '제13화 비 그친 새벽', '제14화 이름표',
    '제15화 돌아가는 길', '제16화 두 번째 정류장', '제17화 운전석의 노인', '제18화 내일 거 타요', '외전 1 청년의 밤',
  ];
  const CURRENT_CH = 12;

  // 서재 데이터(지어낸 제목·작가).
  const BOOKS = [
    { title: '달빛 정류장', author: '한여울', pct: 42, when: '어제', ch: '제12화 마지막 버스', hue: 28 },
    { title: '소금바람 연대기', author: '도윤재', pct: 41, when: '2일 전', ch: '128화 등대지기', work: '2/3 파일', hue: 200 },
    { title: '검은 숲의 기록관', author: '마서린', pct: 78, when: '3일 전', ch: '제31장 봉인된 서가', hue: 140 },
    { title: '백 번째 겨울', author: '윤하담', pct: 5, when: '지난주', ch: '1부 3장', hue: 215 },
    { title: '회귀한 서점 주인', author: '설지호', pct: 100, when: '지난주', ch: '완결', hue: 0 },
    { title: '유리 정원의 관측자', author: '은채율', pct: 0, when: '새 책', ch: '처음부터', hue: 170 },
    { title: '늦은 오후의 탐정', author: '고태경', pct: 23, when: '11월 28일', ch: '사건 4 빈 찻잔', hue: 45 },
    { title: '바다 아래 도서관', author: '하린', pct: 61, when: '11월 20일', ch: '42화 잠긴 열람실', hue: 190 },
    { title: '고양이 우체국', author: '오솔', pct: 12, when: '11월 9일', ch: '7화 반송된 편지', hue: 330, missing: true },
    { title: '별을 세는 대장장이', author: '강무진', pct: 34, when: '10월 30일', ch: '제9장 쇳물', hue: 10 },
    { title: '열두 개의 문', author: '서이안', pct: 88, when: '10월 12일', ch: '열한 번째 문', hue: 260 },
    { title: '안개 항구 이야기', author: '채도겸', pct: 3, when: '9월 2일', ch: '1화 안개', hue: 100 },
  ];

  const WORK_FILES = [
    { name: '소금바람 연대기 1-100화.txt', size: '2.1MB', state: '다 읽음' },
    { name: '소금바람 연대기 101-200화.txt', size: '2.3MB', state: '읽는 중 · 28%' },
    { name: '소금바람 연대기 201-250화.txt', size: '1.2MB', state: '안 읽음' },
  ];

  // 기본 키 지도(requirements.md 9.2 초안 + #9 댓글 주의 사항 반영 안).
  const KEYS = [
    { group: '읽기', rows: [
      ['다음 쪽', ['→'], ['↓'], ['PgDn'], ['Space']],
      ['이전 쪽', ['←'], ['↑'], ['PgUp'], ['Shift', 'Space']],
      ['페이지·스크롤 모드 바꾸기', ['Ctrl', 'M']],
      ['글자 크기 키우기·줄이기', ['Ctrl', '+'], ['Ctrl', '-']],
      ['글자 크기 기본값', ['Ctrl', '0']],
    ] },
    { group: '이동', rows: [
      ['다음 장 · 이전 장', ['Ctrl', 'PgDn'], ['Ctrl', 'PgUp']],
      ['장 처음 · 장 끝', ['Home'], ['End']],
      ['책 처음 · 책 끝', ['Ctrl', 'Home'], ['Ctrl', 'End']],
      ['원래 자리로', ['Alt', '←']],
      ['목차', ['Ctrl', 'T']],
    ] },
    { group: '찾기·북마크', rows: [
      ['본문 검색', ['Ctrl', 'F']],
      ['다음 결과 · 이전 결과', ['F3'], ['Shift', 'F3']],
      ['북마크 추가', ['Ctrl', 'B']],
      ['북마크 목록', ['Ctrl', 'Shift', 'B']],
    ] },
    { group: '창', rows: [
      ['도구 막대 열기 · 닫기', ['Enter'], ['Esc']],
      ['설정', ['Ctrl', ',']],
      ['파일 열기', ['Ctrl', 'O']],
      ['책 닫고 서재로', ['Ctrl', 'W']],
      ['전체 화면', ['F11']],
      ['단축키 목록', ['F1']],
    ] },
  ];

  const P = {
    back: '<path d="M15 5l-7 7 7 7"/>',
    library: '<path d="M4 4h4v16H4zM10 4h4v16h-4z"/><path d="M16.2 5.2l3.8-1 3 15.4-3.8 1z" transform="translate(-2.5 0)"/>',
    toc: '<path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.4-4.4"/>',
    bookmark: '<path d="M7 4h10v16l-5-3.8L7 20z"/>',
    settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    prev: '<path d="M15 6l-6 6 6 6"/>',
    next: '<path d="M9 6l6 6-6 6"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
    folder: '<path d="M3 6.5h7l2 2h9V19H3z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4.5M12 17.5v.01"/>',
    chevdown: '<path d="M6 9l6 6 6-6"/>',
    type: '<path d="M4 19l5-14h1l5 14M6 14h7"/><path d="M16 19l2.5-7h.5l2.5 7M17 16.5h4"/>',
    focus: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><circle cx="12" cy="12" r="2.5"/>',
    keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
    layers: '<path d="M12 4l9 5-9 5-9-5z"/><path d="M3 14l9 5 9-5"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  };
  function icon(name, size) {
    const s = size || 20;
    return '<svg class="ic" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || '') + '</svg>';
  }

  function kbd(keys) {
    return keys.map(function (k) { return '<kbd>' + k + '</kbd>'; }).join('<span class="kplus">+</span>');
  }

  function paras(list, extra) {
    return (list || PARAS).map(function (t, i) {
      return '<p' + (i === 0 && extra ? ' ' + extra : '') + '>' + t + '</p>';
    }).join('');
  }

  // 창 제목줄(Windows 창 틀을 흉내 낸 단순한 그림. 실제 OS 자산 아님).
  function titlebar(text, cls) {
    return '<div class="titlebar ' + (cls || '') + '"><span class="tb-title">' + (text || 'moon-page') + '</span>' +
      '<span class="tb-ctl"><span><svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor"/></svg></span>' +
      '<span><svg width="10" height="10" viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor"/></svg></span>' +
      '<span><svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor"/></svg></span></span></div>';
  }

  // 제목 글자로 만든 표지(LIB-09).
  function cover(b, cls) {
    return '<div class="cover ' + (cls || '') + '" style="--h:' + b.hue + '"><span class="cv-title">' + b.title + '</span><span class="cv-author">' + b.author + '</span></div>';
  }

  // ---------- 대비 계산 ----------
  function parse(c) {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return [0, 0, 0, 0];
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }
  function over(top, base) {
    const a = top[3];
    return [top[0] * a + base[0] * (1 - a), top[1] * a + base[1] * (1 - a), top[2] * a + base[2] * (1 - a), 1];
  }
  function lum(c) {
    const f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function ratio(a, b) {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function hex(c) {
    return '#' + c.slice(0, 3).map(function (v) { return Math.round(v).toString(16).padStart(2, '0'); }).join('').toUpperCase();
  }
  function effectiveBg(el) {
    const chain = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) chain.push(n);
    let bg = [255, 255, 255, 1];
    for (let i = chain.length - 1; i >= 0; i--) {
      const c = parse(getComputedStyle(chain[i]).backgroundColor);
      if (c[3] > 0) bg = over(c, bg);
    }
    return bg;
  }
  function measure() {
    const out = [];
    document.querySelectorAll('[data-c]').forEach(function (el) {
      const bg = effectiveBg(el);
      const fg = over(parse(getComputedStyle(el).color), bg);
      out.push({ role: el.getAttribute('data-c'), fg: hex(fg), bg: hex(bg), ratio: Math.round(ratio(fg, bg) * 100) / 100 });
    });
    let pre = document.getElementById('contrast-out');
    if (!pre) {
      pre = document.createElement('script');
      pre.type = 'application/json';
      pre.id = 'contrast-out';
      document.body.appendChild(pre);
    }
    pre.textContent = JSON.stringify(out);
  }

  // ---------- 화면 고르기 ----------
  function params() {
    const h = new URLSearchParams(location.hash.slice(1));
    return { s: h.get('s'), t: h.get('t') };
  }
  const CAP = /[?&]cap=1/.test(location.search);

  function render() {
    const SCREENS = window.SCREENS || {};
    const names = Object.keys(SCREENS);
    const p = params();
    const s = SCREENS[p.s] ? p.s : names[0];
    const themes = window.THEMES || ['light', 'dark', 'sepia'];
    const t = themes.indexOf(p.t) >= 0 ? p.t : (window.DEFAULT_THEME || 'light');
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.setAttribute('data-screen', s);
    document.documentElement.classList.toggle('wide', innerWidth >= 1600);
    document.documentElement.classList.toggle('narrow', innerWidth < 960);
    const app = document.getElementById('app');
    app.innerHTML = SCREENS[s].render();
    if (!CAP) switcher(names, themes, s, t);
    measure();
    requestAnimationFrame(function () { requestAnimationFrame(measure); });
  }

  function switcher(names, themes, s, t) {
    let el = document.getElementById('switcher');
    if (!el) {
      el = document.createElement('nav');
      el.id = 'switcher';
      document.body.appendChild(el);
    }
    const SCREENS = window.SCREENS;
    el.innerHTML = '<a class="sw-home" href="index.html">시안 목록</a>' +
      '<select aria-label="화면">' + names.map(function (n) {
        return '<option value="' + n + '"' + (n === s ? ' selected' : '') + '>' + SCREENS[n].label + '</option>';
      }).join('') + '</select>' +
      themes.map(function (th) {
        const label = { light: '밝게', dark: '어둡게', sepia: '세피아' }[th];
        return '<button data-t="' + th + '"' + (th === t ? ' aria-pressed="true"' : '') + '>' + label + '</button>';
      }).join('');
    el.querySelector('select').onchange = function (e) { location.hash = 's=' + e.target.value + '&t=' + t; };
    el.querySelectorAll('button').forEach(function (b) {
      b.onclick = function () { location.hash = 's=' + s + '&t=' + b.dataset.t; };
    });
  }

  window.MP = { BOOK: BOOK, PARAS: PARAS, PARAS_NEXT: PARAS_NEXT, CHAPTERS: CHAPTERS, CURRENT_CH: CURRENT_CH, BOOKS: BOOKS, WORK_FILES: WORK_FILES, KEYS: KEYS, icon: icon, kbd: kbd, paras: paras, titlebar: titlebar, cover: cover };
  window.addEventListener('hashchange', render);
  window.addEventListener('resize', render);
  document.addEventListener('DOMContentLoaded', render);
})();
