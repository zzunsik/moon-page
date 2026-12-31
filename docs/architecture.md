# 아키텍처, 데이터 모델, 보안 경계 설계

- 작성일: 2026-12-16
- 이슈: [#10 조사: 설계 — 아키텍처, 데이터 모델, 보안 경계](https://github.com/zzunsik/moon-page/issues/10)
- 상태: **결정 반영본.** 기술적으로 답이 하나인 것은 근거와 함께 정했다("결정"). 취향·범위·비용이 걸린 여섯 가지는 소유자가 2026-12-16에 모두 추천안으로 정했다. 본문에는 "결정(소유자, 2026-12-16)"으로 적고, 후보 표와 결정은 [12장](#12-결정-항목)에 모았다.
- 입력: [요구사항](requirements.md)(#8), [기술 스택](tech-stack.md)(#2), [형식 조사](formats.md)(#7), [디자인 조사](design-references.md)(#6), 열린 PR #18(#3 뼈대)의 구조
- 쓰는 곳: 뼈대 다음 세팅 이슈([11장](#11-세팅-이슈-초안)), `v0.1.0` 구현 이슈, 검증 세션의 "설계대로인가" 판단

## 0. 읽는 방법

- 표기
  - **결정**: 이 문서에서 정했다. 고른 이유와 버린 후보를 함께 적는다.
  - **결정(소유자, 2026-12-16)**: 소유자가 12장에서 정했다. 12장의 항목 번호를 단다.
  - **확인 필요**: 문서나 측정으로 확인하지 못했다. [13장](#13-확인하지-못한-것)에 모았다.
- 요구사항 ID(예: READ-04, NF-SEC-05)는 [요구사항](requirements.md)의 ID다. 어느 절이 어느 ID를 다루는지는 [10장](#10-요구사항-id와-절-연결표)에 있다.
- 크레이트와 플러그인의 버전·라이선스는 2026-12-16에 crates.io API로 확인했다.
- 이름(크레이트, 모듈, 명령, 테이블)은 구현 이슈가 바꿀 수 있다. 바꾸면 이 문서도 함께 고친다.

[요구사항]: requirements.md
[READ-04]: requirements.md#33-읽기-read
[9.6]: requirements.md#96-moved-file-resume--옮긴-파일을-열-때-이어-읽기
[formats §7.3]: formats.md#73-읽는-방법
[formats §10]: formats.md#10-파일-식별
[formats §8.3]: formats.md#83-보안-스크립트와-외부-리소스-막기
[tech-stack §2]: tech-stack.md#결과-chrome-헤드리스-9회
[tech-stack §6]: tech-stack.md#6-저장소
[Tauri 비동기 명령]: https://v2.tauri.app/develop/calling-rust/#async-commands
[Tauri 채널]: https://v2.tauri.app/develop/calling-frontend/#channels
[Tauri capabilities]: https://v2.tauri.app/security/capabilities/
[Tauri CSP]: https://v2.tauri.app/security/csp/

## 1. 요약

| 주제 | 결정 또는 제안 | 절 |
|---|---|---|
| 크레이트 | 결정: 순수 텍스트 처리 `moon-text`, 데이터·흐름 `moon-library`, 얇은 Tauri 층 `src-tauri` 셋으로 나눈다 | [2.1](#21-크레이트) |
| 작업 실행 | 결정: 파일·DB를 만지는 명령은 모두 `async`로 두고 블로킹 일은 작업 스레드로 보낸다. 무거운 일은 취소할 수 있는 뒤 작업이다 | [2.5](#25-스레드와-작업) |
| 프론트엔드 | 결정: 라우터 없이 서재·읽기 두 화면. 상태는 Svelte 5 runes 클래스(`*.svelte.ts`). 원본 데이터의 주인은 Rust다 | [2.4](#24-프론트엔드-폴더와-상태) |
| IPC 타입 | 결정: ts-rs 12로 Rust 타입에서 TS 타입을 만들고, 명령 래퍼는 손으로 쓴다. 생성 결과가 커밋본과 다르면 CI가 실패한다 | [3.2](#32-rust와-ts-타입-맞추기) |
| 경로 | 결정: 파일 경로는 웹뷰에서 Rust로 넘어가지 않는다. 경로를 인자로 받는 명령이 없다 | [3.1](#31-원칙), [7.4](#74-파일-접근) |
| 페이지 나누기 | 결정: 조각(장 단위) DOM + CSS 다단(columns). 스크롤 모드는 같은 조각을 세로로 잇는다 | [4.2](#42-페이지-나누기) |
| 읽기 위치 | 결정: 저장은 원본 바이트 오프셋(READ-01). 화면은 (조각, 문단, 문단 안 글자) 논리 위치를 쓰고, 둘 사이 변환은 텍스트를 바꾼 Rust가 한다 | [4.4](#44-읽기-위치-표현과-변환) |
| 해시 | 결정: BLAKE3. 전체 해시는 색인 읽기에 함께 태운다. 보조 해시는 앞 64KB 원본 바이트(결정(소유자, 2026-12-16), [12.3](#123-aux-hash-input--보조-해시의-입력)) | [5.1](#51-해시-구현) |
| 옮긴 파일 흐름 | 결정: [9.6] 흐름을 그대로 구현한다. 열어 본 기록이 없는 책은 보조 해시로 다른 경로의 같은 책을 찾고, 합칠 때는 기존 책의 기록을 남긴다(결정(소유자, 2026-12-16)) | [5.2](#52-열기-흐름), [12.1](#121-unopened-book-resume--아직-열지-않은-책의-이어-읽기), [12.2](#122-same-file-merge--다른-경로의-같은-파일-합치기) |
| 저장 | 결정: `library.db`(사용자 데이터)와 `cache.db`(다시 만들 수 있는 장 색인)로 나눈다. 둘 다 SQLite, WAL | [6.1](#61-db-파일) |
| 마이그레이션 | 결정: 번호 붙은 SQL, 머지된 파일은 고치지 않음, 적용 전 사본, 스키마 스냅숏 시험 | [6.4](#64-마이그레이션-규칙), [6.5](#65-ci에서-스키마-변경-잡기) |
| 데이터 폴더 | 결정: `%LOCALAPPDATA%\io.github.zzunsik.moonpage` 하나. `library.db`는 하루 한 번 자동 사본, 최근 3개(결정(소유자, 2026-12-16), [12.5](#125-db-auto-backup--db-자동-백업)) | [6.6](#66-데이터-폴더와-백업) |
| capabilities | 결정: 앱 명령만 명령마다 허용한다. 웹뷰에 core·플러그인 권한을 주지 않는다. 플러그인은 Rust 쪽에서만 쓴다 | [7.2](#72-capabilities) |
| CSP | 결정: #18 값을 유지한다. 원격 출처 없음. 사용자 글꼴은 IPC 바이트로 넘겨 CSP를 넓히지 않는다 | [7.3](#73-csp) |
| 네트워크 | 결정: 업데이트 확인 한 곳(Rust, GitHub API). 정적 검사와 실제 앱 연결 기록으로 확인한다 | [7.5](#75-네트워크) |
| 로그 | 결정: 경로·제목·본문을 남기지 않는다. 타입과 시험으로 막는다. 1MB × 4개 상한 | [7.6](#76-로그에서-가리기), [8](#8-오류-처리-로그-패닉) |
| 패닉 | 결정: 릴리스 `panic = "abort"`를 `unwind`로 바꾼다. 뒤 작업의 패닉은 그 작업만 실패시킨다. 비정상 종료는 실행 표시 파일로 알아챈다 | [8.3](#83-패닉) |
| 성능 측정 | 결정: Rust 벤치(기준 PC), Playwright 측정(목 IPC), 실제 앱 계측 빌드. CI는 큰 회귀만 잡는다 | [9](#9-성능-측정-방법) |
| 소유자 결정 | 결정(소유자, 2026-12-16) 6개, 모두 추천안: 열어 본 기록이 없는 책(B), 합치기(질문 1·2 모두 A), 보조 해시 입력(A), 색인 전 진행률(B), DB 자동 백업(B), 사용자에게 보이는 상한(A) | [12](#12-결정-항목) |

## 2. 모듈 구조

### 2.1 크레이트

결정: Cargo 워크스페이스에 크레이트 셋을 둔다.

```mermaid
flowchart TB
  subgraph webview["웹뷰 (Svelte 5)"]
    UI["화면: 서재, 읽기, 설정, 패널"]
    ST["상태: *.svelte.ts"]
    IPCW["lib/ipc: 생성된 타입 + 명령 래퍼"]
    UI --> ST --> IPCW
  end
  subgraph tauri["src-tauri (moon-page) — 얇은 층"]
    CMD["commands: IPC 명령, 오류 변환"]
    LIFE["수명 주기: 시작, 단일 인스턴스, 끌어다 놓기, 창 상태, 종료 시 저장"]
    OS["OS 연동: 대화상자, 클립보드, 외부 링크, 업데이트 확인"]
  end
  subgraph lib["crates/moon-library"]
    FLOW["open: 열기 흐름(READ-04), 세션, 위치 변환"]
    JOBS["jobs: 뒤 작업(색인+해시, 검색, 폴더 추가)"]
    STORE["store: SQLite, 마이그레이션, 백업"]
  end
  subgraph text["crates/moon-text — 순수 로직"]
    ENC["encoding: 감지, 디코드"]
    PARA["paragraph: 줄바꿈, 문단, 하드 랩"]
    CHAP["chapter: 장 규칙, 글자 수 나누기"]
    SEG["segment: 바이트 범위 → 문단 목록, 위치 대응표"]
    SRCH["search: 흘려 읽기 검색"]
    HASH["ident: 전체 해시, 보조 해시"]
  end
  IPCW -- "invoke / Channel" --> CMD
  CMD --> FLOW & JOBS & STORE
  LIFE --> FLOW
  FLOW --> STORE
  FLOW & JOBS --> ENC & PARA & CHAP & SEG & SRCH & HASH
```

| 크레이트 | 맡는 일 | 의존성 | 시험 |
|---|---|---|---|
| `crates/moon-text` | 인코딩 감지·디코드, 줄바꿈·문단 판정, 하드 랩 풀기, 장 감지, 조각 만들기, 검색, 해시. 입력은 `Read + Seek`이나 바이트 조각이고 파일 경로·DB·스레드를 모른다 | encoding_rs, chardetng, regex, memchr, blake3, thiserror | `cargo nextest run -p moon-text`. 웹뷰·Tauri·SQLite 없이 돈다 |
| `crates/moon-library` | 서재·위치·북마크·설정 저장, 마이그레이션, 열기 흐름(READ-04)과 세션, 바이트 ↔ 화면 위치 변환, 뒤 작업 실행과 취소 | moon-text, rusqlite(`bundled`, `backup`), rusqlite_migration, serde, serde_json, thiserror, icu_normalizer(견줄 때의 NFC, 6.2절), ttf-parser(글꼴 검사 뒤 작업, 2.5절) | 임시 폴더의 DB와 시험 파일로 `cargo nextest run -p moon-library` |
| `src-tauri` (`moon-page`) | IPC 명령, 오류 → 오류 코드 변환, 앱 수명 주기, OS 연동(대화상자, 클립보드, 외부 링크, 업데이트 확인) | tauri, moon-library, Tauri 플러그인([7.2](#72-capabilities)), ts-rs, ureq | 명령 단위 시험은 얇게. 흐름은 아래 크레이트에서 시험한다 |

의존 방향 규칙
- `moon-text` → (없음). `moon-library` → `moon-text`. `src-tauri` → `moon-library`(필요하면 `moon-text`의 타입).
- 거꾸로 가는 의존은 없다. `moon-text`와 `moon-library`는 `tauri`를 의존하지 않는다. 그래서 대부분의 동작을 `cargo nextest run`만으로 시험할 수 있다(이슈 범위의 요구).
- IPC로 나가는 타입(`#[derive(Serialize, TS)]`)은 `src-tauri/src/ipc/`에만 둔다. 아래 크레이트의 타입은 여기서 IPC 타입으로 바꾼다. 그러면 아래 크레이트가 ts-rs를 몰라도 되고, IPC 계약이 한 폴더에 모인다.

버린 후보

| 후보 | 버린 이유 |
|---|---|
| 모두 `src-tauri` 안에 | 시험마다 Tauri를 빌드한다. 텍스트 처리 시험이 느려지고, IPC와 로직의 경계가 흐려진다 |
| 순수 크레이트 하나(`moon-core`)에 저장까지 | `rusqlite`의 `bundled`가 SQLite C 소스를 함께 빌드한다. 텍스트 규칙만 고쳐도 그 빌드에 묶인다. 저장 규칙과 텍스트 규칙이 한 모듈 트리에 섞인다 |
| 기능마다 작은 크레이트(encoding, chapter, search, store …) | 지금 규모에서는 `Cargo.toml`과 공개 API 관리만 늘어난다. 모듈로 나눠도 같은 경계를 지킬 수 있다 |

### 2.2 `moon-text` 모듈

| 모듈 | 내용 | 근거 |
|---|---|---|
| `encoding` | BOM → UTF-16 휴리스틱 → UTF-8 엄격 검사 → chardetng(`kr`). 답이 EUC-KR이면 힌트 없이도 묻고, 중국어·일본어 증거가 더 많을 때만 바꾼다([formats §4.6](formats.md#46-실패-사례)). 앞부분이 ASCII뿐이면 표본을 다시 뜬다. 품질 신호(U+FFFD 비율, 한글 비율)를 함께 낸다 | OPEN-06, OPEN-07, [formats §4](formats.md#41-감지-파이프라인-초안) |
| `paragraph` | CRLF·CR → LF, 문단 형태 판정(앞 2,000줄), 하드 랩 풀기 | OPEN-08, [formats §5](formats.md#5-줄바꿈과-문단) |
| `chapter` | 내장 규칙(look-around 없음), 걸러내기, 규칙 판 번호(`RULES_VERSION`), 장이 거의 없을 때 글자 수 나누기 | NAV-01, NAV-02, [formats §6](formats.md#61-규칙-초안) |
| `segment` | 바이트 범위를 읽어 문단 목록과 위치 대응표(4.4절)를 만든다 | [4.1](#41-조각), [4.4](#44-읽기-위치-표현과-변환) |
| `search` | 1MB 블록을 흘려 디코드하며 찾는다. 블록 경계를 넘는 일치도 찾는다. 화면에 보이는 문단에서 찾으므로 하드 랩으로 끊긴 낱말도 찾고, 일치는 문단을 넘지 않는다. 대소문자를 가리지 않고, 자모가 나뉜 한글(NFD)은 합친 글자와 같게 본다. 전각과 반각은 다른 글자다. 겹치는 일치는 앞의 것만 센다(#40) | SEARCH-01, SEARCH-02 |
| `ident` | 흘려 넣는 전체 해시와 앞 64KB 보조 해시 | OPEN-10, [5.1](#51-해시-구현) |
| `scan` | 색인 한 번 읽기: 1MB 블록마다 해시에 넣고 줄머리(UTF-16은 2바이트 단위)를 찾아 줄마다 디코드한다. 글자 수로 나누기와 "장이 거의 없음" 판정(`chapter`)에 모든 줄의 글자 수와 문단 경계가 필요해 후보 줄만 골라 디코드하지 않는다. 줄바꿈 없이 1MB를 넘는 줄은 글자 경계에서 끊는다. 원본 바이트를 본문으로 읽는 방법(`Format`: 인코딩, 본문 시작, 문단 형태)도 여기 있다 | OPEN-09, [formats §7.1](formats.md#71-방법) |

### 2.3 `src-tauri`는 얇게

`src-tauri/src/`
- `lib.rs`: `run()`. 플러그인 등록, 상태(`AppState`) 준비, 명령 등록
- `commands/`: 화면별 명령 파일(`library.rs`, `reader.rs`, `settings.rs`, `app.rs`). 명령 하나는 "인자 검사 → `moon-library` 호출 → IPC 타입으로 바꿈" 세 줄 안팎이다. 판단 로직을 두지 않는다
- `ipc/`: IPC 타입과 오류 코드(`#[derive(Serialize, TS)]`)
- `closing.rs`: 창을 닫기 전에 웹뷰가 아직 보내지 않은 읽던 위치를 받는다(4.4절)
- `files.rs`: 대화상자, 끌어다 놓기, 명령줄 인자, 단일 인스턴스로 들어온 파일을 한 줄로 세워 서재에 넣고 결과를 알린다(7.4절)
- `lifecycle.rs`: 시작(DB 열기·마이그레이션, 실행 표시 파일 8.3절), 닫을 때 위치 저장
- `window_state.rs`: 창 상태 저장·복원(APP-05, 6.6절)
- `backdrop.rs`: 화면이 그려지기 전에 창에 칠해 두는 테마의 바탕색(6.6절)
- `library.rs`: 앱이 쓰는 저장소(`Library`)와 열린 책(`Books`). `library.db`와 `cache.db`를 시작할 때 뒤 작업으로 열고 종료할 때 닫는다. 명령은 `with_store`로, 장 색인은 `with_cache`로 쓴다(2.5절). 둘은 따로 잠근다
- `os.rs`: 대화상자, 클립보드, 외부 링크, 데이터 폴더 열기
- `update.rs`: 업데이트 확인. 네트워크 코드는 이 파일에만 둔다(7.5절)
- `logging.rs`: 로그 파일, 가리기, 패닉 훅
- `report.rs`: 문제 보고서 글(8.2절)

### 2.4 프론트엔드 폴더와 상태

결정: SvelteKit이나 라우터 라이브러리를 쓰지 않는다. #18처럼 Vite + Svelte 5 단일 페이지에서 "지금 화면" 상태 하나로 서재와 읽기를 바꾼다. 설정·목차·검색·북마크는 패널(겹침)이다.

```
src/
  main.ts, App.svelte          화면 전환(서재 ↔ 읽기), 전역 키, 오류 띠
  lib/
    ipc/
      types/                   ts-rs가 만든 타입(손대지 않음, 커밋함)
      commands.ts              명령 래퍼. invoke는 이 파일에서만 부른다
      channels.ts              Channel 만들기와 해제
      mock/                    Vitest·Playwright용 mockIPC 응답(타입은 types/를 쓴다)
    strings/ko.ts              화면 문구 전부(APP-01). 키 → 문구
    state/                     *.svelte.ts: library, reader, settings, keys, jobs, toasts
    reader/                    읽기 엔진: 조각 DOM, 다단 쪽 계산, 위치 ↔ 화면 변환, 미리 불러오기
    keys/                      키 지도(KEY-02)와 바꾼 키를 합치는 규칙(KEY-04), 입력기 조합 처리(SEARCH-03), 누르고 있는 키
    components/                화면 조각(서재 카드, 도구 막대, 패널 …)
    theme/                     테마 값, CSS 변수 적용, 대비 계산(THEME-05)
```

상태 규칙
- 상태는 Svelte 5 runes(`$state`, `$derived`)를 쓰는 클래스로 `*.svelte.ts`에 둔다. Svelte 4의 `writable` 스토어는 쓰지 않는다(tech-stack 2장의 결정 근거와 같다).
- 서재 목록, 위치, 북마크, 설정의 주인은 Rust(DB)다. 프론트엔드 상태는 화면용 사본이다. 바꿀 때는 명령을 부르고, 돌아온 값으로 사본을 바꾼다. 낙관적 갱신은 쪽 넘김 위치 저장 하나만 한다(응답을 기다리지 않음).
- `invoke`는 `lib/ipc/commands.ts`에서만 부른다. ESLint `no-restricted-imports`로 다른 곳의 `@tauri-apps/api/core` 가져오기를 막는다. `Channel`도 `commands.ts`가 다시 내보내고 `channels.ts`는 그것을 쓴다. 그래야 목 시험과 실제 명령의 이름이 한 곳에서 맞는다.
- 본문은 텍스트 노드로만 넣는다. `{@html}`은 ESLint(`svelte/no-at-html-tags`)로 막는다. 본문은 신뢰할 수 없는 입력이다(7.1절).
- 읽기 엔진(`lib/reader/`)의 계산(쪽 번호, 위치 찾기)은 DOM 측정이 필요하다. jsdom은 배치를 계산하지 못하므로 이 부분은 Playwright로 시험한다. 순수 계산(쪽 수에서 쪽 번호, 미리 불러올 범위)은 함수로 떼어 Vitest로 시험한다.

버린 후보
- SvelteKit(SPA 모드): 화면이 둘뿐이라 파일 라우팅의 이득이 없다. #18 뼈대와도 다르다.
- 전역 상태 라이브러리: runes 클래스로 충분하다. 의존성이 하나 늘 뿐이다.

### 2.5 스레드와 작업

Tauri v2에서 `async`가 아닌 명령은 메인 스레드에서 돈다([Tauri 비동기 명령]). 메인 스레드가 막히면 창 전체가 멈춘다. 그래서 다음처럼 한다.

결정
- 파일이나 DB를 만지는 명령은 모두 `async fn`이고, 블로킹 일은 `tauri::async_runtime::spawn_blocking`으로 넘긴다.
- 오래 걸리는 일은 `moon-library`의 `JobRunner`가 맡는다. `JobRunner`는 표준 스레드로 돌고 tokio를 모른다.

| 종류 | 예 | 실행 | 취소 | 진행 보고 |
|---|---|---|---|---|
| 즉시 일 | 조각 읽기, 위치 저장, 북마크, 설정 | 명령 안에서 `spawn_blocking`. 뒤 작업 대기열에 줄 서지 않는다 | 없음(짧다) | 없음 |
| 뒤 작업 | 색인 + 전체 해시(책 열 때), 본문 검색, 폴더 추가, 글꼴 검사 | `JobRunner` 작업 스레드 2개 | `Arc<AtomicBool>` 취소 표시를 블록(1MB)마다 본다. 새 검색은 이전 검색을 취소한다. 책을 닫으면 그 책의 작업을 취소한다 | `Channel`로 진행률·결과를 차례로 보낸다 |

- 책을 열 때 `JobRunner::group()`으로 묶음(`JobGroup`)을 하나 만들어 그 책의 작업을 모두 맡긴다. 묶음을 버리면 그 작업이 모두 취소된다. 책을 닫는 길이 여럿이어도 취소를 빠뜨리지 않는다. 기다리던 작업도 시작은 하지만 파일을 읽지 않고 끝난다.
- 장 색인은 `moon_library::index::build_index`가 만든다. 읽은 블록을 순서대로 넘겨주므로 전체 해시(5.1절)를 여기에 태운다. 진행률은 100ms에 한 번까지만 알린다. 취소는 블록을 읽은 직후에 보므로, 취소한 뒤에는 많아야 한 블록을 더 읽고 처리하지 않는다.
- 즉시 일과 뒤 작업은 같은 원본 파일을 따로 연다(파일 핸들을 나누지 않는다). 색인 작업이 1MB씩 읽는 동안에도 조각 읽기가 기다리지 않는다(NF-PERF-14).
- DB 연결은 쓰기용 하나를 `Mutex`로 감싼다. 뒤 작업은 계산하는 동안 잠금을 잡지 않고, 결과를 쓸 때만 잠깐 잡는다. 1,000권 서재와 잦은 위치 저장에서 잠금 대기가 보이면 읽기 전용 연결을 하나 더 둔다(WAL이라 읽기와 쓰기가 서로 막지 않는다).
- `library.db`를 여는 일(`quick_check`, 마이그레이션)도 뒤 작업이다. 창은 기다리지 않고 뜬다. 저장소를 쓰는 명령은 열릴 때까지 블로킹 스레드에서 기다린다. 열지 못하면 앱은 그대로 돌고, 그런 명령은 모두 같은 오류 코드(`db_*`, 그 밖에는 `internal`)를 돌려준다. 앱을 다시 켤 때까지 다시 열지 않는다(`src-tauri/src/library.rs`).
- Windows에서 Rust 표준 라이브러리의 `File::open`은 읽기·쓰기·삭제 공유를 허용한다. 그래서 앱이 원본을 연 동안에도 다른 프로그램이 그 파일을 고치거나 지울 수 있다. 바뀐 파일은 5.4절대로 다룬다.

버린 후보
- 뒤 작업도 tokio 작업(`spawn_blocking`)으로 바로 띄우기: 동시 작업 수 제한(2개), 책별 취소, "새 검색은 이전 검색을 취소" 같은 대기열 규칙을 따로 만들어야 하는 것은 같다. 그 규칙이 `moon-library`에 있으면 `moon-library`가 tokio를 의존하고, 시험마다 런타임을 띄워야 한다. 표준 스레드 두 개와 채널이면 `cargo nextest run`에서 그대로 시험한다.
- rayon 스레드 풀: 데이터 병렬 계산용이다. 블록마다 취소를 보고 진행률을 흘리는 긴 순차 읽기에는 이득이 없다.

## 3. IPC 계약

### 3.1 원칙

1. **경로는 웹뷰에서 Rust로 넘어가지 않는다.** 경로가 Rust에 들어오는 길은 Rust 쪽 대화상자, 끌어다 놓기 창 이벤트, 단일 인스턴스·명령줄 인자(연결 프로그램)뿐이다. 명령은 `BookId`, `SessionId` 같은 번호만 받는다. 웹뷰가 뚫려도 임의 파일을 읽게 할 명령이 없다(NF-SEC-05).
2. **명령은 목록에 있는 것만 부른다.** `build.rs`의 `AppManifest::commands`와 capabilities가 명령마다 허용한다(7.2절).
3. **오래 걸리는 결과는 `Channel`로 흘린다.** 이벤트(`emit`/`listen`)를 쓰지 않는다. 채널은 순서가 보장되고 명령 호출에 묶여 있어, 웹뷰에 이벤트 수신 권한을 줄 필요가 없다([Tauri 채널]).
4. **오류는 코드로 돌려준다.** 오류 값에는 경로·본문을 넣지 않는다. 문구는 프론트엔드 `strings/ko.ts`가 코드로 고른다(3.5절).
5. **바이트 오프셋은 TS `number`다.** JSON에서 `u64`는 숫자로 직렬화된다. ts-rs는 `u64`를 기본으로 `bigint`로 내보내므로, IPC 타입의 `u64` 필드에는 `#[ts(type = "number")]`를 붙인다. 2^53 바이트(약 9PB) 아래라 정밀도 문제가 없다.

### 3.2 Rust와 TS 타입 맞추기

결정: **ts-rs 12.0.1(MIT)** 으로 IPC 타입을 내보내고, 명령 래퍼(`lib/ipc/commands.ts`)는 손으로 쓴다.

- 내보내기: `src-tauri/src/ipc/`의 타입에 `#[derive(TS)] #[ts(export)]`. `cargo nextest run`이 `src/lib/ipc/types/`에 `.ts`를 쓴다(ts-rs의 내보내기 시험 방식). ts-rs의 기본 내보내기 폴더는 크레이트 기준 `./bindings`이므로, 저장소 루트 `.cargo/config.toml`의 `[env]`에 `TS_RS_EXPORT_DIR = { value = "src/lib/ipc/types", relative = true }`를 둔다(`relative = true`는 `.cargo` 폴더가 있는 곳 기준). 타입마다 `export_to`를 붙이는 방식은 빠뜨리기 쉬워 쓰지 않는다. 경로는 #22에서 확인했다([13장](#13-확인하지-못한-것)).
- CI 검사: `npm run check`가 `scripts/ipc-types-check.mjs`를 돈다. ts-rs는 파일을 쓰기만 하고 지우지 않으므로, 이 스크립트가 빈 임시 폴더에 내보내기 시험을 다시 돌리고 `src/lib/ipc/types/`를 그 결과와 같게 맞춘 뒤(남은 옛 파일은 지운다) `git diff --exit-code`로 비교한다. git에 없는 새 타입 파일도 실패로 본다. Rust 타입을 바꾸거나 지우거나 이름을 바꾸고 다시 만든 결과를 커밋하지 않으면 실패한다. 다시 만들지 못하거나 만들어진 파일이 0개여도 실패한다.
- `src/lib/ipc/types/`에는 생성 파일만 둔다. 손으로 쓴 파일이 있으면 검사가 지우지 않고 실패한다.
- 명령 이름 맞추기: 명령 목록은 `src-tauri/src/ipc/command_names.rs`에 두고 `build.rs`가 `include!`로 읽는다. `src-tauri`의 Rust 시험 하나가 이 목록과 `commands.ts`의 `invoke('…')` 이름 목록을 비교한다(주석은 뺀다). 빠지거나 남는 이름이 있으면 실패한다.
- 목 시험: `lib/ipc/mock/`의 응답은 생성 타입으로 타입 검사를 받는다(`svelte-check`). 목과 Rust 응답의 모양이 어긋나면 타입 오류가 난다. 값까지 어긋나는 것은 실제 앱 연기 시험(NF-TEST-01)이 잡는다.

| 후보 | 버전·라이선스(2026-12-16) | 장점 | 단점 | 판단 |
|---|---|---|---|---|
| ts-rs | 12.0.1 / MIT | 안정판. 타입만 만든다. Tauri와 무관해 버전이 묶이지 않는다 | 명령 래퍼는 손으로 쓴다 | **고름** |
| tauri-specta + specta | 2.0.0-rc.30 / 2.0.0-rc.29. Tauri 2용 안정판이 없다(안정판 1.0.2는 Tauri 1용) | 명령 래퍼까지 만든다 | 릴리스 후보 판이 길게 이어진다. Tauri 부 버전을 올릴 때 함께 막힐 수 있다 | 버림. 안정판이 나오면 다시 본다 |
| 손으로 쓰기 | — | 의존성 없음 | 어긋남을 사람 눈으로만 잡는다 | 버림 |

### 3.3 명령 표

"→"는 반환값이다. 모든 명령은 실패하면 `AppError`(3.5절)를 돌려준다. 표의 "오류"에는 그 명령에 특히 걸리는 코드만 적었다.

서재

| 명령 | 입력 | 출력 | 오류 | ID |
|---|---|---|---|---|
| `library_list` | `sort: "recent" \| "title" \| "added"` | `LibraryView { continue: ContinueCard \| null, items: LibraryItem[] }`. 책과 작품을 섞은 목록. 제목, 진행률(6.2절. 1은 다 읽은 책뿐이다), 마지막 읽은 때, 파일 상태(있음·없음). 작품은 한 칸이고 `work: WorkItem`이 있다(6.2절). 다른 책을 모두 빼서 한 권만 보이는 작품의 책은 보통 책이고 `hidden_work: HiddenWork { title, removed }`가 있다. `removed`는 서재에서 뺐지만 자리를 지키는 책의 수다. 다른 값은 이어 읽을 책의 것이다. 묶음이 있으면 `groups: { group, title, parent?, folder? }[]`(이름 순, 빈 것도 있음)가 있고, 묶음에 든 칸에는 그 번호 `group`이 있다. `folder`는 폴더에서 온 묶음, `parent`는 바로 위 폴더의 묶음이다. 파일이 있는 폴더의 묶음에 들어 있지 않은 칸에는 그 번호 `folder_group`이 있다. `items`에는 묶음에 든 것도 모두 있고, 묶음마다 모으는 일은 웹뷰가 한다(#228) | `db_*` | LIB-01~03, LIB-08, LIB-11 |
| `library_book_chapter` | `book` | `string \| null`. 서재에 있는 책의 읽던 장. 읽은 적이 없거나 장 색인이 없으면 `null`이다. 서재에서 고른 책에만 묻는다. 책마다 색인을 읽어야 해 목록에 넣지 않는다(NF-PERF-11) | `invalid_input`(서재에 없는 책), `db_*` | LIB-01 |
| `library_pick_files` | 없음(Rust가 파일 열기 대화상자를 띄운다) | 없음. 고른 파일의 결과는 끌어다 놓은 파일과 같이 `AppEvent`로 온다(3.4절) | `cancelled` | OPEN-03, LIB-04 |
| `library_add_folder` | `progress: Channel<FolderProgress>` | `FolderResult { added, skipped_existing, skipped_unreadable, limit_reached: "depth" \| "count" \| null, cancelled: boolean }`. `limit_reached`는 깊이 8단계보다 깊은 폴더를 건너뛰었거나(`depth`) 10,000개에서 멈췄을 때(`count`) 값이 있다. 둘 다면 `count`. 웹뷰는 이 값으로 "거기까지 넣었다"를 알린다(7.4절). 넣는 도중 멈추면 오류가 아니라 `cancelled`가 참인 결과가 온다. 그때까지 넣은 책은 남는다 | `cancelled`(폴더를 고르지 않았다) | LIB-04, LIB-12, NF-PERF-14 |
| `library_cancel_folder` | 없음 | 없음. 돌고 있는 폴더 추가를 멈춘다. 결과는 `library_add_folder`가 돌려준다 | — | LIB-04, NF-PERF-14 |
| `library_remove` | `book: BookId, delete_history: bool` | 없음 | `invalid_input`(없는 책) | LIB-07 |
| `library_relocate` | `book: BookId`(Rust가 대화상자) | 없음. 웹뷰가 목록을 다시 받는다 | `cancelled`, `file_*`, `empty_file`, `not_text`, `file_in_library`, `invalid_input` | LIB-08 |
| `library_update_meta` | `book: BookId, title: string, author: string \| null` | 없음. 제목 순서와 이어 읽기 카드도 바뀌므로 웹뷰가 목록을 다시 받는다 | `input_too_long`(제목이나 작가가 유니코드 문자로 500자 넘음), `invalid_input`(빈 제목, 없는 책) | LIB-06 |
| `work_create` | `title: string, books: BookId[]` | `WorkId`. 처음 순서는 파일 이름 자연 정렬(6.2절). 다른 작품에 든 책은 옮겨 온다 | `input_too_long`(제목이 유니코드 문자로 500자 넘음), `invalid_input`(빈 제목, 두 권 미만, 되풀이된 책, 서재에 없는 책) | LIB-11 |
| `work_add` | `work: WorkId, books: BookId[]` | 없음. 작품의 끝에 파일 이름 자연 정렬로 붙인다. 다른 작품에 든 책은 옮겨 온다 | `invalid_input`(없는 작품, 이미 든 책, 서재에 없는 책) | LIB-11 |
| `work_reorder` | `work: WorkId, books: BookId[]`(서재에 보이는 책 전부) | 없음 | `invalid_input`(없는 작품, 빠지거나 되풀이된 책) | LIB-11 |
| `work_dissolve` | `work: WorkId` | 없음. 책과 위치, 북마크, 제목은 그대로다 | `invalid_input`(없는 작품) | LIB-11 |
| `library_check_folders` | 없음 | `FolderCheck { moved: MovedFolder[], lost: GroupId[] } \| null`. 등록한 폴더 가운데 제자리에 없는 것을 찾는다(6.2절). `MovedFolder { change, group, title, name, into?, loose?, joined? }`의 `change`는 Rust가 매긴 번호, `name`은 새 폴더 이름, `into`는 옮겨 간 위 폴더의 이름이다. 새 폴더가 이미 서재에 있어 두 묶음이 하나가 되면 `joined`가 `true`다. 경로는 없다. 다른 찾기가 돌고 있거나 도중에 멈췄으면 `null`이다 | `db_*` | LIB-13 |
| `library_resolve_folders` | `answers: FolderAnswer[]`(`{ change, keep }`) | 서재에 적은 수. 적기 직전에 폴더를 다시 견주어, 그사이 또 바뀐 것은 적지 않는다 | `invalid_input`(모르는 번호, 같은 묶음이 두 번), `db_*` | LIB-13 |
| `library_find_folder` | `group: GroupId`(Rust가 대화상자) | `MovedFolder \| null`. 서재에는 아직 적지 않는다. 크기나 수정 시각이 다르면 `loose: { linked, total }`에 상대 경로로 이어 열 수 있는 권수가 있다. 폴더가 제자리로 돌아와 있거나 폴더의 묶음이 아니면 `null`이다 | `cancelled`, `folder_without_books`, `db_*` | LIB-13 |
| `group_create` | `title: string, books: BookId[]` | `GroupId`. 묶음을 만들어 책을 넣는다. 다른 묶음에 있던 책은 옮기고, 작품에 든 책이면 작품이 통째로 들어간다 | `input_too_long`(500자 넘음), `invalid_input`(빈 이름, 책이 없거나 되풀이됨, 서재에 없는 책) | LIB-13 |
| `group_put` | `group: GroupId, books: BookId[]` | 없음. 위와 같이 넣는다 | `invalid_input`(없는 묶음, 폴더에서 온 묶음, 잘못된 책) | LIB-13 |
| `group_take_out` | `books: BookId[]` | 없음. 묶음에 없는 책은 그대로 둔다 | `invalid_input`(잘못된 책) | LIB-13 |
| `group_put_back` | `books: BookId[]` | 없음. 파일이 있는 폴더의 묶음에 넣고 사용자가 정한 표시를 지운다 | `invalid_input`(잘못된 책, 폴더가 묶음이 아닌 책) | LIB-13 |
| `group_rename` | `group: GroupId, title: string` | 없음 | `input_too_long`, `invalid_input`(빈 이름, 없는 묶음, 폴더에서 온 묶음) | LIB-13 |
| `group_dissolve` | `group: GroupId` | 없음. 책, 작품, 위치, 북마크는 그대로다 | `invalid_input`(없는 묶음) | LIB-13 |

읽기

| 명령 | 입력 | 출력 | 오류 | ID |
|---|---|---|---|---|
| `reader_open` | `book: BookId, events: Channel<BookEvent>, resume: SessionId \| null`(다시 열 때 앞의 세션. 4.4절) | `OpenResult`: `Ready { session, book, title, encoding, unwrap?, suspect?, start: SegmentAt, byte, size, last_opened_at?, resumed? }`(`byte`는 `start`의 원본 바이트, `size`는 원본 크기. `last_opened_at`은 이번에 열면서 덮이기 전의 값이고 처음 여는 책에는 없다. `resumed`는 `{ left_at, finished }`이고, 읽던 책을 책의 첫 글자가 아닌 곳에서 열었을 때만 있다. `left_at`은 책을 떠난 때(`reading_position.updated_at`)다(#225). `unwrap`은 하드 랩 풀기를 껐을 때만 있고 `false`다. `suspect`는 깨짐이 의심될 때만 있다) 또는 `Choose { session, candidates: Candidate[] }`(후보가 여럿, READ-04 (3)). `book`은 세션의 책(5.2절의 S)이다. 넘긴 책과 다를 수 있다. `Ready`를 돌려줄 때 S에 위치 줄(`reading_position`)이 없으면 만들고, S가 넘긴 책과 다르면 경로를 S로 옮긴다(4.4절, 5.2절 표 1). `Choose`면 고를 때까지 아무 줄도 바꾸지 않는다. JSON은 `{ type: "ready" }`처럼 `type`으로 가른다. `Candidate`는 `{ book, title, author, file_name, byte, size, last_opened_at, finished? }`(`finished`는 다 읽은 책일 때만 있고 `true`다)이고 최근에 읽은 것부터 온다 | `file_*`, `not_text`, `empty_file` | READ-01~04, OPEN-09~12 |
| `reader_choose` | `session, pick: BookId \| null`(null은 "새 책". 5.2절 (4)대로 열어 본 기록이 없는 책은 그 책 자신) | `Ready { … }`. `reader_open`의 `Ready`와 같이, 돌려줄 때 S에 위치 줄이 없으면 만들고 S가 넘긴 책과 다르면 경로를 S로 옮긴다(5.2절 표 1의 1-5~1-7, 2-3·2-4). 성공하면 새 `session`을 받는다. 실패하면 아무 줄도 바꾸지 않고 그대로 두어 다시 고를 수 있다 | `file_changed`(고르는 사이에 파일이 바뀌었거나 다른 책으로 갔다. 다시 연다), `invalid_input`(후보가 아닌 책) | READ-04 (3) |
| `reader_segment` | `session, from: number, dir: "next" \| "prev"` | `Segment`(4.1절). 책 끝·처음이면 null | `file_changed` | OPEN-09, NF-PERF-06 |
| `reader_seek` | `session, to: { chapter: number } \| { byte: number } \| "start" \| "end"` | `SegmentAt { segment, para, ch }` | `index_pending`(장 이동인데 색인 전) | NAV-04, NAV-05, NAV-06 |
| `reader_save_position` | `session, at: ViewPos` | 그 자리의 원본 바이트. 웹뷰는 이 값으로 진행률과 지금 장을 정한다. Rust는 메모리에 두고 1초 안에 DB에 쓴다. 명령은 여러 스레드에서 돌아 순서가 바뀔 수 있으므로 웹뷰는 앞의 응답이 온 뒤에 마지막 위치만 보낸다 | `invalid_input`(조각에 없는 자리) | DATA-02, READ-01 |
| `reader_seen_end` | `session, end: u64, finish: bool`. `end`는 마지막 글자까지 보인 조각의 끝 | `bool`. `end` 뒤에 글이 없으면 `true`다. `finish`면 그때 책을 다 읽은 것으로 적는다(4.4절) | `file_changed` | LIB-01, READ-03 |
| `reader_next_file` | `session` | `NextFile { finished, book, file_name, missing }`. 작품에서 지금 책 다음으로 서재에 보이는 책이다. 파일 이름은 확장자를 뺀다. 작품에 들지 않았거나 마지막 권이면 null. 페이지 모드는 책의 마지막 조각을 펴면 미리 묻고, 마지막 쪽을 넘길 때 다시 묻는다(#204) | `invalid_input`(없는 세션) | LIB-11 |
| `reader_toc` | `session` | `Toc`: `{ type: "ready", kind: "chapters" \| "parts", items }` 또는 `{ type: "pending" }`(색인 전. 웹뷰는 `IndexReady`를 받고 다시 부른다) | — | NAV-04, READ-03 |
| `reader_encoding_preview` | `session` | `EncodingPreview[]`: `{ encoding, lines }`. 고를 수 있는 인코딩(UTF-8, CP949, UTF-16 LE·BE, Shift_JIS, GBK, Big5와 감지한 것, 지금 쓰는 것)을 한 번에 준다. 후보마다 한글·한자처럼 ASCII가 아닌 글이 처음 나오는 줄부터 3줄, 줄마다 60자까지다. 원본은 많아야 128KB만 읽고 아무것도 저장하지 않는다 | `file_*` | OPEN-07 |
| `reader_set_encoding` | `session, encoding: string` | `SegmentAt`(같은 바이트 위치에서 다시 그림). 위치와 북마크의 바이트는 그대로 두고 앵커와 북마크의 글만 새 글로 고친다. 북마크의 글은 답한 뒤에 뒤 작업에서 고치고 `BookmarksChanged`로 알린다(5.2절). 하던 색인과 검색은 취소하고, 이 인코딩의 장 색인이 캐시에 없으면 다시 만든다(`IndexReady`가 다시 온다). 지금 쓰는 인코딩을 넘겨도 고른 것으로 저장한다. 그때는 글과 검색을 그대로 둔다 | `invalid_input`(고를 수 없는 이름), `file_*` | OPEN-07 |
| `reader_set_unwrap` | `session, unwrap: boolean` | `SegmentAt`. `reader_set_encoding`과 같다. 끄면 원본의 줄 하나가 문단 하나다 | `file_*` | OPEN-08, TYPO-08 |
| `reader_close` | `session` | 없음(위치를 바로 쓴다). 끝나지 않은 뒤 작업은 취소한다. `Choose`에서 고르지 않고 그만둘 때도 부른다 | — | DATA-02 |
| `search_start` | `session, query: string, order: number, results: Channel<SearchEvent>` | `SearchId`. `order`는 웹뷰가 세션 안에서 누른 차례대로 1부터 매긴 순번이다. 명령은 스레드 여럿에서 돌아 뒤바뀔 수 있으므로, 더 나중에 누른 검색을 이미 받았으면 늦게 온 것은 찾지 않고 `Cancelled`만 보낸다 | `input_too_long`(검색어 1,000자 넘음), `invalid_input`(빈 검색어). 앞뒤 빈칸은 떼고 센다. 거절하면 돌던 검색은 그대로 돈다 | SEARCH-01, SEARCH-02 |
| `search_cancel` | `search: SearchId` | 없음 | — | SEARCH-02 |
| `reader_places` | `session, segment: number, bytes: number[]` | `ViewPos[]`. `segment`에서 시작하는 조각 안에서 원본 바이트마다의 자리. 웹뷰는 인코딩을 몰라 스스로 바꾸지 못한다. 북마크가 화면에 보이는지 볼 때 쓴다 | `invalid_input`(하나라도 조각 밖) | MARK-01 |
| `bookmark_add` | `session, at: ViewPos` | `Bookmark { id, byte, snippet, created_at }`. `snippet`은 그 자리부터 40자고, 조각의 끝이라 모자라면 앞의 글로 채운다. 같은 바이트에 이미 있으면 그것을 준다 | `invalid_input`(조각에 없는 자리), `db_*` | MARK-01 |
| `bookmark_list` | `book: BookId` | `Bookmark[]`. 바이트 차례 | `db_*` | MARK-01 |
| `bookmark_remove` | `bookmark: BookmarkId` | 없음. 이미 없으면 아무 일도 하지 않는다 | `db_*` | MARK-01 |
| `window_set_fullscreen` | `on: boolean` | 없음. 끄면 앞의 크기와 최대화 상태로 돌아간다 | `internal` | READ-09, 7.2절 |
| `window_show_page` | 없음 | 없음. 웹뷰가 고른 테마로 첫 화면을 그린 뒤 부른다. Rust가 켤 때 비켜 둔 웹뷰를 제자리로 옮긴다(6.6절) | — | #135 |

설정·앱

| 명령 | 입력 | 출력 | 오류 | ID |
|---|---|---|---|---|
| `settings_get` | 없음 | `Settings`(전체, 기본값 채움). JSON 필드 이름은 6.3절의 키(`typo.size` 등)다 | `db_*` | TYPO-04~06, THEME-01~06, READ-05, READ-08 |
| `settings_set` | `patch: SettingsPatch`. 바꿀 키만 담고, `null`은 기본값으로 되돌린다. 하나라도 잘못됐으면 아무것도 바꾸지 않는다 | `Settings` | `invalid_input`, `db_*` | 같음 |
| `font_import` | 없음(Rust가 대화상자) | `FontInfo { id, family, file_name }`. 해석하기 전에 파일 크기부터 본다. 같은 글꼴이 이미 있으면 그것을 돌려주고 복사본을 다시 채운다. 읽지 못한 파일도 `font_invalid`다 | `font_too_large`, `font_invalid`, `cancelled` | TYPO-03, NF-SEC-08 |
| `font_list` / `font_remove` | — / `font: FontId` | `FontInfo[]` / 없음. 빼면 복사본도 지우고, 쓰던 글꼴이면 `typo.font`를 기본값으로 되돌린다 | `db_*` | TYPO-03 |
| `font_bytes` | `font: FontId` | 원시 바이트(`tauri::ipc::Response` → `ArrayBuffer`) | `font_invalid`(복사본이 없거나 내용의 해시가 이름과 다를 때도) | TYPO-03, 7.3절 |
| `app_info` | 없음 | `{ version, webview_version, notices_available }`. `webview_version`은 읽지 못하면 null이다. `notices_available`은 고지 파일(#12, `/licenses/third-party.txt`)이 앱에 들어 있는지다. 앱에 든 파일의 이름으로 본다. Tauri는 없는 파일을 달라고 하면 `index.html`을 주므로 읽어서 확인하지 않는다. #18의 `app_version`을 대신한다 | — | APP-04 |
| `app_subscribe` | `events: Channel<AppEvent>` | 없음. 시작할 때 한 번 부른다 | — | OPEN-04, OPEN-05, APP-02 |
| `app_close_ready` | 없음 | 없음. `CloseRequested`를 받은 웹뷰가 읽던 위치와 바꾼 설정을 다 보낸 뒤 부른다. Rust가 창을 닫는다(4.4절) | — | DATA-02 |
| `app_update_check_now` | 없음 | `UpdateStatus { type: "available", version } \| up_to_date \| rate_limited \| off`. 간격과 상관없이 바로 확인한다. 꺼져 있거나 첫 실행 질문에 답하기 전이면 요청하지 않고 `off`다 | `network_unavailable`, `db_*` | APP-02 |
| `app_copy_problem_report` | 없음 | `ProblemReport { page_opened }`. Rust가 보고서를 만들어 클립보드에 넣고 새 이슈 쓰기 페이지를 시스템 브라우저로 연다. 복사하지 못하면 페이지를 열지 않고 `internal`을 돌려준다. 페이지만 열지 못했으면 `page_opened`가 `false`다 | `internal` | APP-03 |
| `app_take_reader_guide` | 없음 | 읽기 화면의 첫 실행 안내를 보일지. 처음 부를 때만 `true`이고, 부른 것을 `app_state`에 남긴다 | `db_*` | READ-07 |
| `app_open_external` | `target: "releases" \| "new_issue" \| "repository"` | 없음. 주소는 Rust에 고정돼 있다. 웹뷰가 주소를 넘기지 않는다 | `internal` | NF-SEC-09 |
| `app_notices` | 없음 | 라이선스 고지의 글(약 40만 자). 화면이 `fetch`로 읽으려면 CSP `connect-src`를 넓혀야 해서 명령으로 준다. 화면은 `notices_available`이 참일 때만 부르고, HTML로 해석하지 않는다 | `internal` | APP-04 |
| `app_open_data_folder` | 없음 | 없음. 폴더를 탐색기로 연다. 경로는 웹뷰에 주지 않고 로그에도 남기지 않는다 | `data_folder_missing`, `data_folder_failed` | DATA-06 |
| `app_report_ui_error` | `code: UiErrorCode` | 없음. 코드만 로그에 남긴다(문자열 메시지를 받지 않음) | — | APP-03, NF-SEC-07 |

- #18의 `app_version`(버전 문자열)은 남기지 않는다. `app_info`가 같은 값을 주므로 세팅 이슈에서 `app_version`을 지우고 capabilities의 `allow-app-version`을 `allow-app-info`로 바꾼다(11장). 같은 값을 주는 명령이 둘이면 허용 목록과 목만 늘어난다.

### 3.4 채널로 오는 것

| 채널 | 보내는 것 | 언제 |
|---|---|---|
| `BookEvent` | `IndexProgress { done_bytes, total_bytes }` | 색인 중 1MB마다(최대 초당 10번) |
| | `IndexReady { toc_kind }` | 색인 완료. 웹뷰는 `reader_toc`로 목차를 받는다 |
| | `Identity { kind: "same" \| "new_edition" \| "merged", book: BookId, saved_byte: number \| null }` | 전체 해시 완료(5.2절 표 2). `new_edition`이면 알림을 띄운다(OPEN-11). `merged`면 `book`이 새 세션의 책이고, 웹뷰는 이후 북마크·위치를 그 책 것으로 본다. `saved_byte`는 `merged`일 때 그 책의 읽던 위치다. 위치를 새로 저장하면 DB의 값은 덮이므로 "이 책의 읽던 곳으로"는 이 값으로 간다 |
| | `LeftWork { work, work_title, title, book, kept_in, kept_in_title }` | 책을 합치면서 작품 `work`에서 `title` 한 권이 빠졌을 때(5.2절). 남은 책 `book`은 작품 `kept_in`에 있다. 웹뷰는 이 값으로 사용자에게 알린다 |
| | `BookmarksChanged` | 인코딩이나 하드 랩 풀기를 바꿔 북마크의 글을 다시 만들었을 때. 바뀐 글이 없으면 보내지 않는다. 웹뷰는 `bookmark_list`로 목록을 다시 받는다 |
| | `FileChanged` | 읽는 중 원본이 바뀌었을 때(5.4절) |
| | `PositionNotSaved` | 전체 해시가 끝나기 전에 뒤 작업이 실패해 어느 책의 파일인지 확인하지 못했을 때. 이 세션의 위치는 저장되지 않고, [다시 열기]를 누르면 이어진다(4.4절). 이어서 `JobFailed`가 온다. 웹뷰는 둘을 띠 하나로 알린다 |
| | `JobFailed { code }` | 색인이나 전체 해시 작업이 실패했을 때. 본문 읽기는 계속된다 |
| `SearchEvent` | `Hits { items: [{ byte, before, match, after }] }` | 결과 50개마다 또는 100ms마다. 장 이름은 싣지 않는다. 웹뷰가 목차에서 `byte`로 찾으므로, 색인 전에 온 결과도 색인이 끝나면 장 이름이 채워진다(#40) |
| | `Progress { done_bytes, total_bytes }`, `Done { total, truncated: boolean }`, `Cancelled` | `truncated`는 결과 10,000개에서 멈췄을 때 `true`다. 웹뷰는 이때 "결과가 너무 많습니다"를 보인다(4.5절, SEARCH-01) |
| | `Failed { code }` | 원본이 바뀌었거나 읽지 못했다. 그 전에 보낸 결과는 남는다. `Done`, `Cancelled`, `Failed` 가운데 하나가 마지막에 한 번 온다(#40) |
| `FolderProgress` | `{ scanned, added, skipped }` | 폴더를 고른 직후 한 번(모두 0), 그 뒤 파일 100개마다. `scanned`는 TXT가 아닌 파일도 센다. `skipped`는 이미 있거나 읽을 수 없어 넣지 않은 수다 |
| `AppEvent`(JSON은 `{ type: "recovered_from_crash" }`처럼 `type`으로 가른다) | `OpenRequested { book }` | 대화상자, 끌어다 놓기, 연결 프로그램으로 고른 책이 한 권일 때. 웹뷰가 `reader_open`으로 연다 |
| | `FilesAdded { added, existing, failed }` | 여러 파일을 골랐을 때. 서재에 넣기만 하고 열지 않는다. 새로 넣은 책(서재에서 뺐다가 다시 넣은 책도 센다), 이미 있던 책, 열 수 없어 뺀 파일의 수다 |
| | `OpenFailed { error }` | 고른 파일을 하나도 넣지 못했을 때. `error`는 첫 파일의 `AppError`다 |
| | `FileDrag { over }` | 파일을 창 위로 끌기 시작했거나(`true`) 놓거나 나갔을 때(`false`) |
| | `CloseRequested` | 창을 닫으려 할 때 한 번. 웹뷰는 `app_close_ready`로 답한다(4.4절) |
| | `AskUpdateCheck` | 업데이트 확인을 할지 아직 답하지 않았을 때(시작할 때마다) |
| | `UpdateAvailable { version }` | 시작할 때 한 업데이트 확인에서 새 버전을 찾았을 때. 바로 확인한 결과는 `app_update_check_now`가 돌려준다 |
| | `RecoveredFromCrash` | 지난 실행이 비정상 종료됐을 때(시작할 때 실행 표시 파일이 남아 있음, 8.3절) |

`BookEvent`는 `reader_open`·`reader_choose`의 응답보다 먼저 올 수 있다. `Identity`가 왔으면 응답의 `book`이 아니라 `Identity.book`이 세션의 책이다. 같은 책을 연 다른 세션이 먼저 합쳤으면 `same`이면서 `book`이 바뀌어 올 수도 있다.

깨짐이 의심되는지는 채널이 아니라 `reader_open`·`reader_choose`의 `suspect`로 준다. 열 때 이미 알고, 배너가 첫 화면과 함께 나와야 본문이 밀리지 않는다.

### 3.5 오류 코드와 사용자 문구

Rust `AppError`는 `{ code: ErrorCode, retry: boolean }`로 직렬화한다. 경로, 제목, 본문, 운영체제 오류 문자열을 담지 않는다. `retry`는 같은 일을 그대로 다시 하면 될 수도 있는지이고, `file_permission`, `file_locked`, `io`, `network_unavailable`, `data_folder_failed`만 참이다. 문구는 `strings/ko.ts`의 `error.<code>.title`, `error.<code>.action`에서 고른다. 문구 규칙, 보이는 곳, 주 단추는 [DESIGN.md 12장](DESIGN.md#12-문구-규칙)이 정한다.

| 코드 | 생기는 때 | 문구(초안) | 할 일 | ID |
|---|---|---|---|---|
| `file_not_found` | 원본이 없다 | 파일을 찾을 수 없습니다. | 옮겼다면 "파일 다시 찾기"를 누르세요. | OPEN-12, LIB-08 |
| `file_permission` | 읽기 권한이 없다 | 파일을 읽을 권한이 없습니다. | 파일 속성에서 권한을 확인하세요. | OPEN-12 |
| `file_locked` | 다른 프로그램이 배타적으로 잠갔다 | 다른 프로그램이 파일을 쓰고 있습니다. | 그 프로그램을 닫고 다시 시도하세요. | OPEN-12 |
| `empty_file` | 0바이트 | 빈 파일입니다. | 내용이 있는 파일을 여세요. | OPEN-12 |
| `file_in_library` | 다시 찾기에서 고른 파일을 서재의 다른 책이 쓰고 있다(6.2) | 이미 서재에 있는 다른 책의 파일입니다. | 다른 파일을 고르세요. | LIB-08 |
| `folder_without_books` | 폴더 다시 찾기에서 고른 폴더에 그 묶음의 책으로 이을 파일이 하나도 없다(6.2) | 고른 폴더에서 이 묶음의 책을 찾지 못했습니다. | 책이 들어 있는 폴더를 고르세요. | LIB-13 |
| `not_text` | 앞 64KB에 NUL이 있는데 UTF-16 휴리스틱도 맞지 않는다 | 텍스트 파일이 아닌 것 같습니다. | TXT 파일인지 확인하세요. | OPEN-12 |
| `file_changed` | 읽는 중 크기나 수정 시각이 바뀌었다 | 읽는 동안 파일이 바뀌었습니다. | "다시 열기"를 누르세요. | 5.4절 |
| `io` | 그 밖의 읽기 오류 | 파일을 읽지 못했습니다. | 다시 시도하고, 계속되면 문제 보고서를 보내 주세요. | APP-03 |
| `font_invalid` | 글꼴을 해석하지 못했다 | 이 글꼴 파일은 쓸 수 없습니다. | ttf·otf 파일인지 확인하세요. | TYPO-03, NF-SEC-08 |
| `font_too_large` | 글꼴 파일이 50MB를 넘는다(12.6) | 글꼴 파일이 너무 큽니다. | 50MB 이하의 글꼴 파일을 고르세요. | TYPO-03 |
| `input_too_long` | 제목이 500자, 검색어가 1,000자를 넘었다(12.6). 제목 칸과 검색 칸에는 `maxlength`를 두지 않는다. 글자 수를 다르게 세기 때문이다(UTF-16). Rust가 유니코드 문자 수로 세어 이 코드로 거절한다 | 입력이 너무 깁니다. | 제목은 500자, 검색어는 1,000자까지 쓸 수 있습니다. | LIB-06, SEARCH-01 |
| `db_newer` | DB 스키마가 앱보다 새것이다 | 더 새 버전의 앱에서 만든 데이터입니다. | 앱을 최신 버전으로 올리세요. | 6.4절 |
| `db_migration_failed` | 마이그레이션 실패, 사본으로 되돌렸다 | 데이터를 새 형식으로 바꾸지 못해 이전 상태로 되돌렸습니다. | 문제 보고서를 보내 주세요. | DATA-03 |
| `db_restore_failed` | 마이그레이션 실패, 사본으로도 되돌리지 못했다 | 데이터를 새 형식으로 바꾸지 못했고 이전 상태로 되돌리지도 못했습니다. | 데이터 폴더를 열어 백업으로 되돌리세요. | DATA-03 |
| `db_corrupt` | `quick_check` 실패, 또는 `library.db`가 내용을 잃었다(6.4절 규칙 6) | 저장된 데이터가 손상되었습니다. | 데이터 폴더를 열어 백업으로 되돌리세요. | 6.6절 |
| `index_pending` | 색인이 필요한 일을 색인 전에 했다 | (문구 없음. 해당 표시를 "준비 중"으로 둔다) | — | READ-03 |
| `network_unavailable` | 업데이트 확인 실패 | 업데이트를 확인하지 못했습니다. | 나중에 다시 시도하세요. | APP-02 |
| `data_folder_missing` | 데이터 폴더 열기: 폴더가 없다 | 데이터 폴더를 찾지 못했습니다. | 앱을 다시 시작하세요. | DATA-06 |
| `data_folder_failed` | 데이터 폴더 열기: 탐색기가 열지 못했다 | 데이터 폴더를 열지 못했습니다. | 다시 시도하세요. | DATA-06 |
| `cancelled` | 사용자가 대화상자를 닫거나 작업을 취소했다 | (문구 없음) | — | — |
| `invalid_input` | 웹뷰가 잘못된 값을 보냈다(버그). 길이 상한은 `input_too_long`이 따로 맡는다 | 요청을 처리하지 못했습니다. | 문제 보고서를 보내 주세요. | APP-03 |
| `internal` | 예상하지 못한 오류, 작업 패닉, 데이터 폴더나 DB를 읽고 쓰지 못함(위의 `db_*`가 아닌 것) | 예상하지 못한 문제가 생겼습니다. | 문제 보고서를 보내 주세요. | APP-03 |

## 4. 본문 표시

### 4.1 조각

**조각**은 원본의 바이트 범위 `[start, end)`와 그 범위를 디코드해 나눈 문단 목록이다. 웹뷰는 조각 단위로 받고 그린다.

```ts
type Segment = {
  start: number;            // 원본 바이트, 줄머리
  end: number;
  chapter: number | null;   // 색인 전이면 null
  paragraphs: { b: number; t: string; heading?: true }[]; // b = 문단 첫 글자의 원본 바이트
};
```

결정
- 색인이 있으면 조각은 장 하나다. 장이 크면 문단 경계에서 나눈다. 상한은 디코드한 글자 약 43K자다. [tech-stack §2]에서 그리기를 잰 400문단 장의 크기(시험 텍스트 10,485,778바이트·4,389,956자·문단 40,818개에서 400문단은 약 43K자, UTF-8로 약 103KB)로, 측정한 범위 안에서 시작한다. 장이 이보다 크면 조각이 둘 이상이 되므로 장 경계 아닌 곳에서도 조각을 바꾼다. 실제 앱에서 IPC 전달과 그리기를 재 보고(13장) 넉넉하면 올린다.
- 색인 전이면 조각은 요청한 바이트 근처의 고정 창(앞뒤 합쳐 디코드한 글자 약 43K자, 줄머리에 맞춤)이다. 창은 바이트로 읽으므로 먼저 인코딩별 바이트(UTF-8 약 128KB, CP949·UTF-16 약 86KB. 한글 기준 약 43K자가 되는 값. 4바이트 글자가 많으면 창이 그만큼 작아질 뿐이다)를 읽어 디코드하고, 43K자를 넘으면 줄머리에서 잘라 낸다. 한글 2바이트인 CP949에 UTF-8 값(128KB)을 쓰면 약 64K자로 측정 범위를 넘기 때문이다. 저장된 위치에서 열 때는 그 위치를 포함한 창을 읽는다([formats §7.3]의 "위치 근처만 읽어 바로 보인다"). 색인이 끝나면 다음 조각부터 장 경계를 따른다. 지금 보는 조각은 다시 그리지 않는다(화면이 뛰지 않게). 색인 전에 장이나 책의 끝으로 가서 움직이지 않은 때만 예외다(4.4절 "저장").
- 문단 하나가 상한을 넘으면(줄바꿈이 거의 없는 글, 장면 사이에만 빈 줄이 있는 글) 문단 안에서 나눈다. 줄머리가 있으면 줄머리에서, 없으면 문장 끝 뒤의 빈칸, 빈칸, 글자 경계 순으로 찾는다. 화면에서는 나눈 자리에서 새 문단이 시작한다. 빠지는 것은 나눈 자리의 빈칸뿐이다. 이때만 조각의 `start`가 줄머리가 아니다.
- `prev`와 저장된 위치에서 열 때는 뒤로 읽으므로 글자 경계를 먼저 맞춘다. CP949처럼 둘째 바이트가 첫 바이트와 겹치는 인코딩은 숫자가 아닌 0x80 미만 바이트까지 물러난 뒤 앞으로 읽는다.
- 빈 줄뿐인 조각은 만들지 않고 건너뛴다. 그래서 다음 조각의 `start`가 앞 조각의 `end`보다 클 수 있다.
- 빈 줄로 시작한 조각에서 그 뒤 첫 문단이 상한에 걸치면, 문단 안이 아니라 그 문단의 줄머리에서 나눈다. 뒤로 읽을 때도 같아서, 빈 줄로 끝난 조각은 그 앞 문단의 끝에서 나눈다. 남는 빈 줄뿐인 조각은 위처럼 건너뛴다. 읽은 창의 끝에서 잘린 줄은 길이를 모르므로 문단 시작 후보에서 뺀다.
- `heading`은 목차가 장이면 목차를 따르고, 색인 전이거나 글자 수로 나눈 목차면 줄의 모양(`chapter::heading`)만 본다.
- 조각을 바이트 범위로 알아보므로, 장 번호가 없어도(색인 전) 다음·이전 조각을 부를 수 있다(`reader_segment(from: end, "next")`).

### 4.2 페이지 나누기

결정: **조각 DOM + CSS 다단(columns).**

- 조각 하나를 `<article>`에 문단 `<p data-b="…">`로 넣는다. 페이지 모드에서는 이 컨테이너에 `column-width`(쪽 너비)와 `height`(창 높이)를 주고 `overflow: hidden`으로 둔 뒤, `transform: translateX(-쪽 번호 × 쪽 간격)`으로 넘긴다.
- 2단(READ-08)은 한 화면에 열 두 개를 보이고 쪽 간격을 열 두 개 너비로 한다. 조각의 열이 홀수면 마지막 쪽은 왼쪽 열만 차고, 다음 조각은 새 쪽에서 시작한다. 열의 너비는 정수 px로 맞춰 쪽을 아무리 넘겨도 어긋나지 않게 한다. 단 수, 최대 줄 길이, 여백은 CSS 변수로만 바꾼다.
- 쪽 수는 `scrollWidth / 쪽 간격`으로 얻는다. 글꼴·창 크기·설정이 바뀌면 다시 재고, 4.4절대로 같은 글자가 있는 쪽으로 간다.
- 장 경계(NF-PERF-06): 다음 조각을 미리 받아 같은 크기의 틀에 배치까지 마쳐 두고, 글은 틀 밖(한 쪽 오른쪽)에 둔다. 숨기지 않는 까닭은 아래 화면 읽기 프로그램 항목에 있다. 마지막 쪽에서 넘기면 컨테이너만 바꾼다. 목표는 장 경계에서도 장 안과 같은 100ms다.
- 상한보다 긴 문단을 나눈 조각은 새 쪽에서 시작한다. `Segment.continued`가 참이면 첫 문단을 들여쓰지 않아 새 문단으로 보이지 않게 한다.
- DOM에는 조각을 최대 셋(이전, 지금, 다음) 둔다. 측정에서 장 하나의 렌더러 메모리가 32~38MB였으므로 셋이어도 NF-PERF-08의 150MB 안이다. 화면 읽기 프로그램으로 빠르게 읽는 동안에만 지나온 조각을 더 둔다(아래 "빠르게 읽어 내려가기").
- 화면 읽기 프로그램에는 DOM의 문단이 읽힌다. 짧은 문단은 통째로, 긴 문단은 줄마다 나뉘어 읽힌다(NF-A11Y-08, 아래 "읽는 줄"). 다단은 보이는 위치만 바꾼다.
  - NVDA와 내레이터는 읽는 문단이 보이지 않으면 조각을 자르는 틀(`.clip`)을 스크롤한다. NVDA의 이어 읽기는 그렇지 않다(아래 한계). 앱에 오는 것은 이 `scroll`뿐이고 키, 초점, 선택은 오지 않는다. 앱은 스크롤을 되돌리고 그 문단이 있는 쪽을 편다. 앞 쪽의 글도 스크롤로 닿게 틀을 편 쪽만큼 스크롤해 두고, `<article>`을 그만큼 오른쪽에 둔다(#151). 이 거리는 요소마다 `left`로 적는다. 틀에 CSS 변수로 두면 문단이 모두 물려받아, 넘길 때마다 조각 전체의 스타일을 다시 계산하고 메모리가 는다(#169).
  - 읽기 프로그램은 문단의 상자 가운데를 화면 가운데에 놓는다. 앱은 가운데가 그곳인 줄이나 문단을 찾아 그 글이 있는 쪽을 편다(아래 "읽는 줄"). 마지막 쪽의 글도 가운데까지 스크롤되게 틀의 `::after`를 4,000,000px로 길게 둔다. 보통 글로 상한 가까이 찬 조각은 가장 큰 글자와 여백에서도 약 300,000px다. 한 글자짜리 문단만 상한까지 이어지는 식이면 이보다 길어져 마지막 쪽이 몇 픽셀 어긋날 수 있다. 요소로 두면 빈 칸이 접근성 트리와 글자 선택에 나온다(#151).
  - 스크롤 모드에서는 읽기 프로그램이 옮긴 스크롤이 독자가 옮긴 것과 같아 따로 할 일이 없다.
  - 한계: NVDA가 UI Automation으로 붙으면 스크롤을 부르지 않아(2026.3.2의 `UIA.scrollIntoView`가 비어 있다) 앱이 읽는 곳을 알 길이 없다. NVDA의 고급 설정에서 Chromium에 UI Automation을 늘 쓰게 하면 켠 순서와 상관없이 그렇다. 이때는 앱을 다시 켜도 소용없고, 그 설정을 기본값(필요할 때만)으로 되돌려야 한다. 앱보다 나중에 켠 NVDA도 GitHub 러너(Windows Server 2025)에서는 그렇게 붙었고, Windows 11 PC에서는 IAccessible2로 붙어 따라왔다. 설정이 기본값인데 따라오지 않으면 NVDA를 켜 둔 채 앱을 다시 켠다. WebView2 인자로 Chromium의 UI Automation(`UiaProvider`)을 끄는 방법은 쓰지 않는다. 내레이터가 Windows의 옛 변환 계층을 거치게 되고, Chrome 팀은 그 계층이 느리고 덜 정확하다고 적었다([Chrome 블로그](https://developer.chrome.com/blog/windows-uia-support-update)).
  - 한계: NVDA의 이어 읽기(NVDA+↓)에서는 쪽이 따라오지 않는다. 이어 읽기는 읽는 자리를 NVDA 안에서만 옮기고 웹뷰에 스크롤을 부르지 않는다(2026.3.2의 `sayAll.py` `updateCaret`, [nvaccess/nvda#904](https://github.com/nvaccess/nvda/issues/904)). 도중에 Ctrl로 멈춘 뒤 ↑나 ↓를 누르면 그때 읽던 곳의 쪽으로 옮겨진다. Windows 11 PC에서 되풀이한 것 가운데 유효한 8번은 모두 옮겨졌고, 그 앞의 확인에서는 ↑ 2번 가운데 1번이 옮겨지지 않았다. 아무 키도 누르지 않고 닫으면 이어 읽기를 시작한 쪽으로 다시 열린다. 이어 읽는 동안 웹뷰가 받을 수 있는 이벤트 151가지를 모두 들어 보았지만 하나도 오지 않았다. 장을 넘어 읽기는 다음 장의 끝까지만 이어진다. 앱이 읽는 곳을 모르므로 그다음 장을 붙이지 못한다. 거기서 스스로 끝나면 NVDA의 자리는 본문 뒤 글의 맨 끝이다. ↓를 눌러도 "빈줄"만 말하고 스크롤을 부르지 않아 쪽이 시작한 곳에 남는다(Windows 11 PC에서 4번 중 4번). ↑를 누르면 첫 번에 진행 정보를, 둘째에 그 장의 마지막 문단을 읽으며 쪽이 옮겨지고, 닫았다 다시 열면 그 쪽이 나온다(1번). 본문을 편집 상자로 바꾸는 방법도 한 번 해 보았다. 글이 여러 줄 입력란으로 읽히고 이어 읽기는 아무 글도 말하지 않아 택하지 않았다. 내레이터의 이어 읽기는 Windows 11 PC에서 장을 넘어 읽고 쪽도 따라왔다(2번, #151).
  - 장을 넘어 읽기: 앞뒤 조각을 `visibility: hidden`으로 숨기면 읽기 프로그램에도 없어, 조각의 끝을 지나면 화면 아래의 진행 정보를 읽는다. 그래서 숨기지 않고 틀 밖에 두어 자른다. 읽기 프로그램이 그 글을 읽으면 그 조각의 틀이 스크롤되고, 앱은 그 조각으로 넘어가 읽는 문단이 있는 쪽을 편다. 틀 안에 투명하게 겹쳐 두면 이미 보이는 글로 쳐서 스크롤이 오지 않는다. `<article>`은 숨기고 문단만 보이게 두면, 그 장으로 넘어간 뒤 NVDA가 제목 다음에 마지막 문단으로 건너뛰었다. 앞뒤 조각에는 `pointer-events: none`과 `user-select: none`을 두어 마우스, 글자 선택, 복사에 걸리지 않게 한다(#151). 앞 조각은 `.clip`에도 `visibility: hidden`을 둔다. 틀이 보이면 글을 끌어 고르다 여백에 닿았을 때 Chromium이 가장 가까운 글로 앞 조각을 골라, 선택이 지금 장의 처음까지 뒤집힌다. `<article>`은 `visibility: visible`이라 남긴 문단은 읽힌다. 스크롤되는 틀은 보일 때만 접근성 트리에 들어가므로 `role="none"`으로 늘 뺀다. 빼지 않으면 앞 장으로 돌아갈 때 틀이 새로 끼어 글이 다른 부모로 옮겨진다.
  - 읽기 시작하는 곳: 책을 열면 NVDA의 읽는 곳은 책 제목에 있다. 둘째 쪽 뒤라면 첫 ↓에 장의 처음을 읽고 쪽이 돌아간다. 그래서 본문을 새로 그리면 화면의 첫 글자가 든 줄에 초점을 0.1초 주었다가 거둔다(`reading-cursor.ts`). 그리자마자 다음 프레임에 거두면 NVDA에 전해지지 않았다. NVDA의 읽는 곳은 그 줄로 옮겨 가 남는다. 선택이나 주소의 `#`은 따라오지 않았다. 초점을 문단에 두지 않는 까닭은 Tab의 차례가 달라지기 때문이다. 초점이 막대나 서랍처럼 본문이 아닌 곳에 있으면 가져가지 않는다. 그 0.1초 안에 독자가 키나 마우스를 누르면 브라우저가 처리하기 전에 거둔다. 거두지 않으면 막대가 보일 때 누른 Tab이 막대가 아니라 문단의 뒤에서 시작하고, 문단을 누르면 `main` 대신 문단이 초점을 받는다(#212).
  - 옮기거나 닫은 뒤에 읽는 곳: `main`에 초점을 주면 NVDA의 읽는 곳이 책 제목으로 가서, 다음 ↓에 장의 처음을 읽고 쪽이 돌아간다. 그래서 막대나 패널을 닫고 본문으로 돌아올 때는 초점을 어디에도 두지 않고(`document.activeElement`가 `body`) 보이는 첫 줄로 읽는 곳만 옮긴다. 목차, 북마크, 검색 결과로 옮겼고 그 자리가 보이면 옮긴 자리의 줄로 간다. 이미 보이는 검색 결과라 쪽이 그대로일 때도 같다. 키는 창에서 듣고, 다음 Tab은 `main`에 초점이 있던 것처럼 시작한다(`tab-start.ts`의 `dropFocusAt`). 본문을 눌러 `main`이나 스크롤 영역이 받은 초점은 가져간다. 패널이나 대화 상자를 닫아 그리로 돌아온 초점도 같다. Tab으로 스크롤 영역에 둔 초점은 가져가지 않는다. 둘을 `:focus-visible`로 가르지 않는다. 누르기로 받은 초점도 키를 누르는 순간 `:focus-visible`이 되기 때문이다. 초점을 받을 때 누르기로 받았는지 적어 둔다(`tab-start.ts`의 `focusedByPress`). 이때 NVDA의 읽는 곳은 책의 처음에 있다(#216).
  - 스크롤 모드에서는 앞뒤 조각을 다 붙인 뒤에 초점을 준다. 문단이 초점을 갖고 있는 동안 위에 장이 붙으면, 초점은 제3화의 제목에 있는데 NVDA는 새로 붙은 맨 위 장의 제목을 읽고 그리로 갔다. 본문을 누른 뒤 장을 옮길 때 CI의 Windows 가운데 일부에서 늘 그랬다(#212).
  - 거둔 뒤의 Tab: 브라우저는 마지막에 초점을 받았거나 누른 요소에서 다음 Tab을 시작하고, 그 요소가 사라지면 있던 자리에서 시작한다. 문단에 초점을 주면 이 자리가 문단으로 바뀐다. 물어보거나 되돌리는 방법이 없어, 앱이 같은 규칙으로 자리를 따라가다가 다음 Tab을 누른 순간 그 자리에 초점을 한 번 주었다가 거둔다(`tab-start.ts`). 되살리지 않으면 문서의 처음에서 시작해, 알림 띠가 떠 있으면 띠의 단추로 간다. 시작할 자리가 없을 때도 있다. 아직 아무것도 초점을 받거나 눌리지 않았을 때와 Tab으로 문서 밖에 나갔을 때다. 이때 브라우저는 Tab을 문서의 처음에서, Shift+Tab을 끝에서 시작하므로 앱도 똑같이 한다. 글자를 누르면 요소가 아니라 그 글을, 꺼진 단추를 눌러도 그 단추를 기억하는 것까지 브라우저와 같다. 브라우저의 규칙이 바뀌면 `tests/ui/tab-start.test.ts`가 실패한다. 앱의 규칙을 브라우저가 실제로 간 곳과 견주는 시험이다. 초점을 거둘 때 미리 되살리지 않는 까닭은 다른 요소가 초점을 받은 것이 읽기 프로그램에 전해지지 않게 하기 위해서다(#212).
  - 한계: 앱이 꺼진 상태에서 책 파일로 켜면 보이는 쪽에서 이어지지 않을 때가 있다. NVDA의 읽는 곳이 본문 밖이나 책 제목에 있고, 본문 밖이면 첫 키에 "선택 해제"만 말한 뒤 ↓가 책 제목부터 읽는다. CI의 Windows에서 보이는 쪽부터 이어진 것은 쪽 모드 445번 중 380번, 스크롤 모드 48번 중 44번이다. 고치기 전에는 492번 중 한 번도 이어지지 않았다. 고치는 도중에 잰 기록에는 키를 누르기 전에 NVDA가 책 제목부터 스스로 읽고 쪽이 장의 첫 쪽으로 돌아간 일이 52번 중 3번 있었다. 위의 985번에서는 고치기 전과 뒤 모두 없어 까닭을 찾지 못했다(2026.3.2, #212).
  - 읽는 줄: NVDA는 문단을 줄바꿈과 100자(UTF-16으로 세고 줄바꿈도 한 자다)에서 줄로 나누고 ↓ 한 번에 한 줄씩 읽는다. 문단만 있으면 스크롤이 문단 가운데를 가리켜 어느 줄인지 알 수 없고, 초점도 문단의 첫 줄에만 줄 수 있다. 그래서 여러 줄로 읽는 문단은 NVDA와 같은 자리에서 나눠 줄마다 `<span data-line>`에 넣는다(`reading-lines.ts`). 뜻이 없는 기본값인 `aria-atomic="false"`를 붙여 접근성 트리에 나오게 한다. 요소가 나뉜 곳은 NVDA도 줄을 나눌 수 있는 곳으로 치므로, 이모지나 조합 문자의 가운데를 피해 앞에서 나눠도 NVDA가 따라온다. 한 줄로 읽는 문단은 나누지 않는다. 앱은 읽는 줄이 편 쪽에 조금이라도 있으면 쪽을 그대로 두고, 없으면 그 줄이 시작하는 쪽을 편다. 문단 가운데로 스크롤하는 읽기 프로그램도 있을 수 있어, 맞는 줄이 없으면 문단에서 찾는다. 규칙의 근거는 2026.3.2의 `storage.cpp` `getLineOffsets`이고, NVDA가 규칙을 바꾸면 `tests/smoke/nvda/`가 실패한다(#212).
  - 줄이 200개를 넘는 문단은 줄을 200개씩 상자가 있는 `<span>`으로 묶는다. 묶지 않으면 글을 끌어 고르는 동안 선택이 바뀔 때마다 Chromium이 단마다 줄을 모두 훑는다. 줄이 2,800개인 문단에서 한 번에 62ms가 걸리던 것이 3ms로 줄었다(macOS의 Chromium 161, 나누지 않으면 2ms, #212).
  - NVDA의 "한 줄의 최대 문자 수"를 100이 아닌 값으로 바꾸면 앱이 나눈 줄과 NVDA의 줄이 어긋난다. NVDA는 초점을 받은 줄만 읽고 ↑와 ↓에는 자기 줄로 옮기므로, 다시 연 뒤 첫 ↑는 보이는 줄의 앞을, 첫 ↓는 뒤를 건너뛴다. 그래서 초점을 받는 줄의 앞뒤에 `display: contents`인 빈 요소를 하나씩 둔다. 배치는 그대로고 NVDA는 거기서 줄을 나눈다. 줄을 요소로 감싸면 줄이 문서에서 빠졌다 들어가, 찾은 글의 표시와 고른 글의 `Range`가 빈다. 모든 줄에 두지 않는 까닭은 NVDA의 문단 옮기기(Ctrl+↓)가 줄마다 멈추기 때문이다(#212).
  - 내레이터의 스캔 모드에서도 ↓ 한 번에 문단이 아니라 나뉜 줄 하나를 읽는다. 문단 안에서 줄을 바꾼 글이면 파일의 한 줄이다. 세 쪽 문단이 든 장을 지나는 데 ↓를 11번 누르던 것이 29번으로 늘었다. NVDA에서 글이 빠지는 것이 더 자주 누르는 것보다 큰 문제라 받아들였다(소유자 결정, 2026-12-29). 장 하나를 읽어 보니 쪽이 넘어가는 곳은 나누기 전과 같았다. 빠지는 글이 없는 것은 스크롤 모드에서만 확인했다. 쪽 모드에서는 문단이 다음 쪽으로 이어지면 테두리가 다른 곳에 그려져 알 수 없었다. 문단이 다음 쪽으로 이어지면 나누기 전처럼 그 문단을 다 읽을 때까지 쪽이 넘어가지 않는다(GitHub의 Windows 러너에서 파란 테두리로 봄. 말은 받아 적지 못함, #212).
  - 한계: 내레이터는 초점을 잠깐 준 줄에서 읽기 시작하지 않는다. 다시 연 뒤 ↓를 네다섯 번 누르면 쪽 모드는 그 장의 처음으로, 스크롤 모드는 책의 처음으로 간다. 초점을 문단에 줄 때도 같았다(#212).
  - 앞 조각은 마지막 열 문단만, 읽는 곳을 한 번 따라간 뒤부터 읽힌다. NVDA는 책을 열면 글의 맨 위(책 제목)에서 시작한다. 그때 앞 조각이 있으면 첫 ↓에 앞 장의 글을 읽어 쪽이 앞 장으로 가고 읽던 자리를 잃는다. 실제로 그랬다. 따라간 적이 있는지는 목차 등으로 자리를 옮기면 다시 센다.
  - 열 문단인 까닭: 장을 넘으면 앱은 40ms 안에 그 장의 나머지를 드러내지만, Chromium이 변경을 모아 보내고 NVDA가 100ms 뒤에 버퍼를 고쳐 늦게 닿는다. 마지막 문단만 두면 그 사이에 온 ↑가 책 제목으로 튄다. NVDA 2026.3.2로 ↑를 누르고 있거나 30~90ms마다 눌러 25문단 장을 넘으면, 한 문단일 때 40번 중 40번, 열 문단과 스무 문단일 때 0번 튀었다. 스무 문단은 나은 점이 뚜렷하지 않고 아래 Ctrl+Home의 한계만 커진다.
  - 빠르게 읽어 내려가기: NVDA는 읽는 자리를 글 맨 앞부터 센 글자 수로 다룬다. ↓를 누르면 자리를 읽고, 말하고, 새 자리를 적는 데 2~3ms가 걸린다. 그 사이에 앞의 글이 빠지면 옛 글자 수가 빠진 만큼 뒤를 가리킨다. 장을 넘을 때 앞 조각을 빼면 NVDA의 버퍼는 120ms쯤 뒤에 바뀌므로, 60~150ms마다 누르는 키와 겹친다. 그래서 빠르게 읽는 동안에는 지나온 글을 빼지 않고(`PageView.svelte`의 `behind`와 `whole`), 천천히 읽거나 멈추면 뺀다. 키로 쪽을 넘겨 장을 넘을 때도 바로 뺀다(#214).
    - 빠르기는 앞서 따라간 곳부터 지금까지 NVDA가 읽는 줄 수로 시간을 나눠 정한다(`reading-pace.ts`, 한 줄에 250ms 미만). 한 쪽의 줄은 가운데가 모두 같아 어느 줄인지 가릴 수 없으므로, 문서 차례로 찾아 늘 그 쪽의 첫 줄로 센다. 처음 따라갈 때는 아직 모르므로 빠르다고 본다. 넓은 화면에서는 한 장이 한 화면에 다 들어가, 처음 따라가는 것이 장을 넘을 때이기도 하다.
    - 멈춘 것으로 보는 시간은 화면에 보이는 글을 한 줄에 250ms로 다 읽을 만큼이고, 적어도 3초다. 읽는 곳은 화면을 벗어날 때만 따라오므로 그보다 짧으면 읽는 도중에 뺀다. 3초는 후보를 견준 측정에서 정했다. 장을 넘고 1초 뒤에 빼면 523번 중 3번 건너뛰었고, 3초 동안 따라오지 않을 때 빼면 528번 중 0번이었다. 넓은 화면(1920×1080)에서는 3초로도 모자라 513번 중 10번 건너뛰었고, 보이는 양에 맞추니 516번 중 0번이었다.
    - 앞 조각보다 더 앞에 남기는 글은 86,000자(조각 상한의 두 배)까지다. 넘으면 모두 한 번에 뺀다. 넘는 만큼만 먼 것부터 빼면 그 뒤로 장을 넘을 때마다 앞의 글이 빠진다. 상한을 넘겨 1,900줄 가까이 이어 읽으면 먼 것부터 뺄 때 1,085번 중 43번, 한 번에 뺄 때 1,040번 중 0번 건너뛰었다. 40,000자 장을 네 장씩 ↓와 ↑로 오가면 렌더러의 private 메모리는 가장 클 때 134.4MB로, 남기지 않을 때(135.8MB)와 비슷하고 150MB 안이다. 앱을 11번씩 새로 켜서 잰 최댓값의 중앙값은 129.7MB로, 남기지 않을 때(119.1MB)보다 10MB쯤 크다(디버그 빌드).
    - 측정은 GitHub의 Windows 러너와 NVDA 2026.3.2로 했다. 60~150ms 간격과 누르고 있기로 5·16·25·48문단 장, 긴 문단이 섞인 장, 40,000자 장을 읽어 내려갔다. 고치기 전에는 장을 3,436번 넘는 동안 301번, 고친 뒤에는 3,479번 동안 한 번도 건너뛰지 않았다. 이 가운데 1920×1080은 969번 중 83번과 982번 중 0번이다. 300~700ms에서는 전후 모두 없었다.
    - 한계: 상한을 넘어 뺄 때는 여전히 키와 겹칠 수 있다. 뺀 161번 가운데 2번 겹쳤다. 둘 다 장이 43,000자를 넘어 두 조각으로 나뉜 책을 ↓를 누르고 있으면서 읽을 때였다. 2560×1440은 화면 시험으로만 보았고 NVDA로는 재지 않았다.
  - 한계: ↑를 빠르게 누르며 장을 거슬러 넘으면 여러 문단을 건너뛰거나 읽은 곳으로 돌아가기도 한다(60~150ms 간격과 누르고 있기로 5·16·25문단 장에서 1,031번 중 55번, 고치기 전에는 943번 중 58번). 거슬러 갈 때는 앞에 글을 붙여야 하는데, 이것도 NVDA의 키 처리와 겹치면 자리가 어긋난다. 앞 조각 셋을 한꺼번에 붙여 횟수를 줄여 보았더니 오히려 늘었다(520번 중 21번에서 493번 중 43번). 200ms 이상에서는 없었다.
  - 한계: 스크롤 모드에서도 빠르게 누르면 드물게 건너뛴다(16문단 장에서 ↓ 188번 중 4번, ↑ 188번 중 7번). 앞 조각을 빼고 붙이는 것은 같지만 스크롤 모드는 고치지 않았다(#214).
  - 한계: Shift+H는 앞 장의 제목이 아니라 책 제목으로 간다. 앞 장의 제목은 넘어간 뒤에야 트리에 나온다. H는 다음 장의 제목으로 간다.
  - 한계: 그래서 책을 열거나 목차로 옮긴 뒤 그 장의 첫 쪽만 읽다가 ↑로 장의 처음을 지나면 앞 장이 아니라 책 제목을 읽는다. 한 번 따라간 뒤에는 Ctrl+Home으로 맨 위에 간 다음 ↓를 누르면 앞 장의 끝에서 열째 문단으로 간다. 앞 장이 열 문단보다 짧으면 그 장의 처음이다.
  - 다음 파일: 작품의 다음 파일 카드는 마지막 쪽을 넘겨야 나오는데, 탐색 모드에서는 넘기는 키가 앱에 오지 않는다. 그래서 책의 마지막 조각을 펴면 `reader_next_file`로 미리 묻고, 카드와 같은 글과 단추를 본문 뒤의 보이지 않는 칸(`PageView.svelte`의 `.tail`)에 둔다. ↓로 마지막 문단을 지나면 읽히고, 단추에서 Enter를 누르면 다음 파일이 열린다. 단추는 `tabindex="-1"`이라 Tab으로 멈추지 않는다. 단추에 초점이 있다가 다른 글이 보이면 초점을 놓는다. 남겨 두면 읽다가 누른 Space가 다음 파일을 연다. 미리 물은 것이 실패하면 알리지 않고, 마지막 쪽을 넘길 때 다시 묻는다. 그 뒤에 늦게 온 답은 버린다. 카드가 나온 동안에는 칸을 뺀다. 조각의 틀(`.clip`) 안에 두면 안 된다. 그렇게 해 보니 NVDA의 B 키로 단추에 건너뛰기만 해도 틀이 스크롤되어 마지막 쪽이 펴졌다. 읽던 자리를 잃고 다 읽은 책이 된다(#204).

- 글을 끌어 고르다 글 밖으로 나가면 편 쪽의 글까지만 고른다(#213, `src/lib/reader/margin-drag.ts`).
  - 글이 없는 곳에서는 Chromium이 가장 가까운 글을 고르는데, `<article>`을 옮긴 거리(`transform`)를 빼지 않아 보이지 않는 쪽의 글이 나온다. `mousemove`의 기본 동작을 막아도 선택은 늘어난다. 그래서 브라우저가 고른 뒤 `requestAnimationFrame`에서 끝을 다시 정한다. 마우스 이동과 같은 프레임이라 잘못된 선택은 그려지지 않는다. 앞뒤 쪽의 글을 숨기지 않으므로 화면 읽기 프로그램에는 그대로 읽힌다.
  - 옆 여백에서는 같은 높이에 있는 줄의 처음이나 끝, 위아래 여백에서는 그 단의 처음이나 끝까지 고른다. 같은 높이의 줄은 단의 가장자리를 `caretPositionFromPoint`로 물어, 글 안에서 브라우저가 고르는 줄과 같게 한다. 글자 높이로 가르면 줄 사이에서 선택이 뒤집힌다. 문단 사이의 빈 곳은 가까운 줄로 친다.
  - 화면이 선택을 한 번이라도 바꾸면 브라우저는 낱말이나 문단 단위로 고르던 것을 잊는다. 그래서 여백에서 돌아온 뒤에는 앱이 단위를 맞춘다. 세 번 누른 단위는 `Selection.modify`의 `paragraphboundary`로 브라우저에 묻는다. `<p>`로 자르면 문단 안의 줄바꿈과 제목의 장 번호를 넘는다. 낱말은 운영체제마다 `modify`의 답이 달라 `Intl.Segmenter`로 나눈다.
  - 한계: 여백에서 누르기 시작한 끌기와 여백의 Shift+클릭은 브라우저가 고른 그대로다.

| 후보 | 버린 이유 |
|---|---|
| Rust에서 미리 쪽 나누기 | 쪽 경계는 글꼴 측정, 사용자 글꼴, 화면 배율, 줄바꿈 규칙(한글 `word-break`)에 달려 있다. Rust는 웹뷰의 배치 결과를 모른다. 같은 결과를 내려면 배치 엔진을 다시 만들어야 한다 |
| JS로 줄을 직접 재서 나누기(canvas `measureText`) | 브라우저 줄바꿈 규칙과 어긋나고, 문단마다 재는 비용이 크다. 화면 읽기 지원을 따로 만들어야 한다 |
| 책 전체 가상 스크롤 | 문단 높이를 그리기 전에 모른다. 장 단위 그리기가 측정에서 충분히 빨랐으므로([tech-stack §2] `chapter`) 책 전체 가상화가 필요 없다 |
| 책 전체 DOM + `content-visibility` | 측정에서 끝까지 스크롤하면 렌더러가 260~290MB로 올라갔다. NF-PERF-08(150MB)을 넘는다 |

### 4.3 스크롤 모드

- 같은 조각 DOM을 다단 없이 세로로 잇는다. 끝에서 화면 두 개 높이 안으로 오면 다음 조각을 붙이고, 처음 쪽에서도 같다. 조각이 넷이 되면 먼 쪽 조각을 뺀다. 빼면 곧 다시 붙여야 하는 조각은 두므로, 화면보다 짧은 장이 이어지면 넷을 넘는다.
- 위에 조각을 붙이거나 뺄 때 화면이 뛰지 않게 CSS 스크롤 고정(`overflow-anchor`)을 쓰고, 브라우저가 지켜 주지 않는 맨 위(`scrollTop` 0)에서는 붙이기 전후 높이 차이만큼 `scrollTop`을 고친다.
- 페이지 모드와 바꿀 때(READ-05)는 지금 위치(4.4절)를 구한 뒤 새 모드에서 같은 글자로 간다.

### 4.4 읽기 위치 표현과 변환

이슈는 (장 번호, 장 안의 문자 위치) 같은 논리 위치를 예로 들었다. 요구사항은 저장 위치를 **원본 바이트 오프셋**으로 이미 정했다(READ-01, [formats §7.3]). 이 문서는 두 가지를 층으로 나눈다.

| 층 | 모양 | 누가 쓰나 | 이유 |
|---|---|---|---|
| 저장 위치 | `byte: u64`. 원본 파일에서 글자가 시작하는 바이트(UTF-16은 짝수) | DB(위치, 북마크, 검색 결과) | 인코딩·줄바꿈·하드 랩·글꼴·창 크기·장 감지 규칙이 바뀌어도 같은 곳이다 |
| 화면 위치 | `ViewPos { seg: u64, para: u32, ch: u32 }`. 조각 시작 바이트, 조각 안 문단 번호, 문단 안 글자 위치(JS 문자열 인덱스, UTF-16 코드 단위) | 웹뷰 | DOM의 텍스트 노드와 바로 맞는다 |

결정: **둘 사이 변환은 Rust가 한다.** 문단 안 글자 위치를 원본 바이트로 바꾸려면 인코딩, 줄바꿈 정규화, 하드 랩 풀기(줄을 이을 때 지운 바이트)를 알아야 한다. 이 변환을 한 곳이 Rust(`moon-text::segment`)이므로, 변환도 거기 둔다. 조각을 만들 때 문단마다 "출력 UTF-16 위치 → 원본 바이트" 대응을 함께 만들 수 있다. 세션은 최근 조각 몇 개의 대응표를 들고 있고, 없으면 그 조각만 `start`부터 다시 읽어 만든다. 위치를 저장한 조각은 화면에 있으므로 늦게 잊는다.

화면에서 위치 구하기
- 페이지 모드: 지금 쪽의 첫 글자. 글자마다 `Range.getClientRects()`로 놓인 쪽을 알 수 있고 글의 순서와 쪽의 순서가 같으므로, 지금 쪽에 있는 첫 글자를 문단과 글자에서 이분 탐색으로 찾는다. 그 문단의 번호와 문단 안 위치로 `ViewPos`를 만든다.
- 스크롤 모드: 위가 잘리지 않은 첫 줄의 첫 글자. 같은 방법이다. 화면에 다음 파일 카드만 있으면 책의 마지막 글자다.
- 그려진 글자가 없는 문단: U+200B처럼 폭 없는 글자만 있는 줄도 Rust는 문단으로 준다. 이런 문단은 문단이 놓인 자리로 앞뒤를 가른다. 건너뛰거나 한쪽으로 치면 이분 탐색이 지금 쪽을 지나친다. 찾은 문단이 이런 문단이면 같은 화면에서 글자가 있는 다음 문단을 쓰고, 화면에 이런 문단만 있으면 그 문단을 읽는 자리로 삼는다(#31).
- 위치를 구할 때는 화면의 점에서 글자를 찾는 `document.caretPositionFromPoint`를 쓰지 않는다. 패널이나 대화 상자가 떠서 본문이 `inert`이면 글자를 주지 않아, 그 사이에 넘어간 쪽을 저장하지 못했다(#31).
- 위치로 가기: 그 문단의 텍스트 노드에서 `Range`를 만들고 `getClientRects()[0]`의 x(페이지 모드) 또는 y(스크롤 모드)로 쪽 번호나 스크롤 값을 구한다.

버린 후보
- 웹뷰에서 변환: 웹뷰는 원본 인코딩, 줄바꿈 정규화, 하드 랩 풀기에서 지운 바이트를 모른다. 하려면 조각마다 대응표를 함께 보내야 해 IPC 응답이 커지고, 같은 규칙을 TS로 한 벌 더 두어 Rust와 어긋날 수 있다.
- 저장 위치를 (장 번호, 장 안 글자 위치)로: 장 감지 규칙, 인코딩 선택, 하드 랩 설정이 바뀌면 같은 값이 다른 곳을 가리킨다. 색인 전에는 장 번호가 없어 저장할 수 없다(READ-01, READ-02와 부딪친다).

저장
- Rust가 `Ready`를 돌려줄 때(`reader_open`이 바로 열 때, 또는 `Choose` 뒤 `reader_choose`) 세션의 책(5.2절의 S. 넘긴 책이 아니라 실제로 읽는 책)에 위치 줄(`reading_position`)이 없으면 `Ready.start`의 위치로 만든다. 웹뷰가 첫 화면을 그린 순간은 Rust가 따로 알지 못하므로 `Ready`를 시점으로 삼는다. 넘기기 전에 닫아도 위치 줄이 남아 다음에 열 때 5.2절 (1)을 탄다.
- 쪽을 넘기거나 스크롤이 멈추면(150ms) `reader_save_position`을 부른다. 쉬지 않고 스크롤하는 동안에는 1초에 한 번 부르고, 화면이 바뀌기 전에 남은 것을 부른다. Rust는 마지막 값을 메모리에 두고 0.5초 동안 모아 1초 안에 DB에 쓴다. 전체 해시로 어느 책의 파일인지 확인하기 전에는 메모리에만 두고, 확인되면 쓴다(5.2절). 확인하지 못하고 끝나면 그 세션의 위치는 저장되지 않고, `PositionNotSaved`로 알린다. 책을 닫거나 창을 닫을 때는 바로 쓴다. 갑자기 꺼져도 잃는 것은 마지막 1초 안의 넘김뿐이다(DATA-02). 쉬지 않고 스크롤하던 중이면 마지막 2초다.
- 쪽을 넘기면 그리기를 기다리지 않고 바로 알린다. 고른 검색 결과를 보이느라 알린 자리가 화면에 없는 채로 책이나 창을 닫거나, 모드나 인코딩을 바꾸거나, 다른 자리로 멀리 가면 그 전에 편 쪽의 자리를 알린다(#31).
- 색인이 끝나기 전의 조각은 장에서 나눈 조각과 시작이 달라 쪽의 경계도 다르다. 처음 열거나 인코딩을 바꾼 바로 뒤 페이지 모드에서 끝으로 가면, 그때 센 마지막 쪽의 첫 글자가 다시 열 때는 그 앞 쪽에 있을 수 있다. 바꾸는 동안 장의 끝으로 가면 두 모드 모두 다음 장의 제목까지 갈 수 있다. 그래서 독자가 움직이지 않은 동안 색인이 끝나면 장에서 나눈 조각으로 같은 끝을 다시 펴고 그 자리를 저장한다. 스크롤 모드에서 책의 끝은 다시 열면 같은 화면이 나오므로 그대로 둔다. 다만 마지막 화면에 장 제목이 있으면 저장한 자리가 한 줄쯤 다를 수 있다. 제목이 조각의 처음일 때만 위 여백이 없기 때문이다. 페이지 모드에서 색인이 끝나기 전에 책의 끝에서 떠나면 책의 끝을 저장한다. 끝이 아닌 곳은 저장한 글자가 든 쪽이 열리므로 다시 펴지 않는다(#183).
  - 알려진 한계: 페이지 모드에서 색인이 끝나기 전에 끝으로 간 뒤 창이나 글자 크기를 바꾸면, 보던 쪽이 더는 마지막 쪽이 아니어도 색인이 끝날 때 끝으로 넘어간다. 책의 끝으로 갔다가 색인이 끝나기 전에 떠나도 보던 쪽이 아니라 책의 끝이 열린다. #184에서 함께 본다.
- 창 크기나 글자 설정이 바뀌면 글을 다시 배치하기 전에 알리지 않은 자리를 먼저 알린다. 앞서 알린 자리로 되돌아가지 않게 하려는 것이다. 글꼴이 늦게 와 줄이 달라졌을 때도 지금 자리를 알린 뒤 맞춘다.
- 글꼴은 하나 올 때마다 자리를 맞춘다(`src/lib/reader/late-fonts.ts`). 본문 글꼴은 본문에서만 써서, 앱을 켜고 처음 여는 책에서는 늘 본문보다 늦게 온다. `loadingdone` 이벤트는 불러오던 글꼴이 모두 와야 나는데 글은 하나 올 때마다 다시 놓인다. 그사이에 브라우저가 옮긴 스크롤을 독자가 움직인 것으로 보고 틀린 위치를 저장하거나, 앞서 센 쪽 번호로 쪽을 넘겼다(#150). 글꼴의 `loaded` 약속도 브라우저가 옮긴 스크롤 이벤트보다 늦게 끝나기도 한다. 그래서 스크롤 모드는 스크롤을 독자가 옮긴 것으로 보기 전에, 이미 왔지만 알리지 않은 글꼴이 있는지 본다(#170). 글꼴이 온 뒤 알림이 오기 전에 독자가 한 스크롤 한 번은 브라우저가 옮긴 것과 구분할 수 없어 되돌아간다. 페이지 모드는 쪽을 넘기기 전에 본다. 다음 조각을 기다렸으면 받은 뒤에 다시 본다(#173). 책이나 창을 닫기, 모드 바꾸기, 자리 옮기기, 북마크처럼 지금 자리를 묻거나 저장하는 동작도 먼저 본다. 두 모드 모두 `Reader.svelte`의 `settledContent`로 본문에 묻는다(#177).
- 창을 닫을 때(`CloseRequested`) Rust는 닫기를 한 번 미루고 웹뷰에 알린다. 웹뷰는 알리지 않은 자리까지 `reader_save_position`으로 보내고, 아직 끝나지 않은 `settings_set`까지 기다린 뒤 `app_close_ready`를 부른다. 0.5초 안에 답이 없거나 닫기를 다시 누르면 기다리지 않고 닫는다. 웹뷰가 멈춰도 창은 닫힌다. Windows를 끄거나 로그아웃할 때는 이 길을 거치지 않는다.
- 다 읽은 것은 위치와 따로 적는다. 저장하는 위치는 화면의 첫 글자라 마지막 화면에서도 끝이 아니기 때문이다(#221).
  - 조각의 마지막 글자가 화면에 다 보이면 웹뷰가 `reader_seen_end`를 부른다. 자리를 옮길 때뿐 아니라 처음 펼 때와 창·글자 크기가 바뀔 때도 본다. Rust는 그 뒤에 글이 있는 조각이 있는지 원본에서 본다. 빈 줄은 글이 아니다. 조각에 "마지막"이라고 적지 않는 것은, 조각마다 다음 조각까지 읽어야 알 수 있기 때문이다.
  - 답이 `true`인 동안 읽기 화면은 100%다. 위치의 바이트와 함께 바꿔 %가 두 번 움직이지 않게 한다.
  - 위치처럼 메모리에 두고 함께 쓴다. 책을 확인하기 전이면 기다리고, 다른 책의 파일이면 그 책에 쓰고, 확인하지 못하고 닫으면 [다시 열기]가 이어받는다.
  - 목차, 북마크, 검색 결과, 책의 끝으로 건너뛰어 마지막 글이 보인 것은 `finish` 없이 묻는다. 결말만 보고 돌아온 책이 "다 읽음"이 되면 읽던 %를 잃는다. 그 화면이 보이는 채로 책이나 창을 닫으면 그때 `finish`로 다시 부른다. 거기서 넘기거나 스크롤해 끝에 닿으면 읽은 것이라 바로 적는다. 서랍, 창 크기, 글자 설정, 늦게 온 글꼴처럼 배치만 바뀌어 끝이 보이게 된 것은 읽은 것으로 치지 않는다.
- 확인하지 못하고 닫은 세션이 읽던 곳은 마지막 것 하나만 Rust 메모리에 둔다. [다시 열기]가 그 세션을 `resume`으로 넘기고 경로, 크기, 수정 시각, 보조 해시, 세션의 책이 모두 같으면 그 자리에서 연다. 하나라도 다르면 저장된 곳에서 연다. 이어받은 자리도 전체 해시로 확인한 뒤에만 DB에 쓴다. 서재에서 새로 열 때는 이어받지 않는다.
- 서재로 돌아오면 앞의 책이 닫힌 뒤에 목록을 받는다. 먼저 받으면 진행률이 방금 읽은 곳이 아니다.
- 위치와 함께 그 자리부터 40자 정도의 **앵커 글**을 저장한다. 새 판(OPEN-11)에서 앞부분이 조금 바뀌어 바이트가 어긋났을 때, 저장된 바이트 앞뒤 64KB에서 앵커 글을 찾아 위치를 바로잡는 데 쓴다. 못 찾으면 저장된 바이트를 그대로 쓴다.
  - 책을 열 때마다 저장된 바이트의 글이 앵커 글과 같은지 본다. 이미 읽은 조각과 견주므로 추가로 읽지 않는다. 다를 때만 찾고, 여럿이면 가장 가까운 곳을 쓴다. 위치 줄은 다음에 위치를 저장할 때 바뀐다. 앵커 글은 `moon_library::open::position_at`으로 만든다.

### 4.5 대용량과 메모리 상한

| 어디 | 상한 | 근거 |
|---|---|---|
| Rust: 열린 책 | 디코드한 본문 전체를 들지 않는다. 장 색인(장마다 오프셋 8바이트 + 제목), 최근 조각 대응표 몇 개, 읽기 버퍼 1MB × 작업 수 | 100MB에서 장 색인 약 130KB(formats 7.2). NF-PERF-08의 +50MB 안 |
| Rust: 검색 | 1MB 블록을 흘려 디코드한다. 결과는 채널로 보내고 들고 있지 않는다(결과 상한 10,000개, 넘으면 멈추고 `Done.truncated`로 알림(3.4절). 결정(소유자, 2026-12-16), [12.6](#126-user-visible-limits--사용자에게-보이는-상한)) | NF-PERF-08, NF-PERF-10, SEARCH-01 |
| 웹뷰 | DOM 조각 최대 셋(페이지 모드. 화면 읽기 프로그램으로 빠르게 읽는 동안에는 86,000자까지 더 둔다) 또는 넷(스크롤 모드). 검색 결과 목록은 화면에 보이는 줄만, 서재는 100칸을 넘으면 화면 근처의 칸만 그린다(#132) | NF-PERF-08의 150MB |
| 시험 범위 | 100MB까지. 더 큰 파일도 같은 방식으로 열리지만 목표는 보장하지 않는다 | NF-PERF-12 |

## 5. 파일 식별과 열기 흐름

### 5.1 해시 구현

결정
- 해시 함수는 **BLAKE3**(`blake3` 1.8.9, CC0-1.0 OR Apache-2.0 OR Apache-2.0 WITH LLVM-exception)다. 출력 32바이트를 BLOB으로 저장한다.
- **전체 해시(파일 ID)** 는 색인 작업(`scan`)이 1MB 블록을 읽을 때 함께 넣는다. 색인이 파일을 처음부터 읽으므로 첫 화면용으로 읽은 앞 64KB도 색인이 읽은 것을 넣는다. 해시만을 위한 추가 읽기가 없다([formats §10]).
- **보조 해시** 는 파일 앞 64KB(파일이 더 작으면 전체)의 BLAKE3다. 열 때 인코딩 감지용으로 어차피 앞 64KB를 읽으므로 그 버퍼로 구한다. 해시 입력은 **원본 바이트**다(v1). 결정(소유자, 2026-12-16): [12.3](#123-aux-hash-input--보조-해시의-입력) A. 디코드·정규화한 본문으로 구하는 방법은 이후로 미룬다.
- 캐시 키가 같으면 전체 해시를 다시 하지 않는다. 캐시된 장 색인이 있으면 색인도 다시 만들지 않는다(OPEN-10).

측정(scratch, 커밋하지 않음). Apple M4 Pro, macOS, Rust 1.100.1 릴리스 빌드, 9회 중앙값. 지어낸 난수 바이트 파일을 1MB 버퍼로 흘려 읽었다(파일을 만든 직후라 캐시가 데워진 상태). 기준 PC(Ryzen 5 3600, NF-PERF-01)에서 잰 값이 아니다.

| 크기 | BLAKE3 | SHA-256(`sha2` 0.11.3) |
|---|---:|---:|
| 1MB | 0.6~1.0ms | 0.5~0.9ms |
| 20MB | 8.8~9.0ms | 8.0~8.1ms |
| 100MB | 45ms | 41ms |
| 100MB, 메모리 안(읽기 없음) | 40ms | 36ms |
| 64KB(보조 해시) | 25µs | — |

- 20MB 8.8ms로 NF-PERF-09(20MB 100ms 이하)를 크게 넘는다. 64KB 보조 해시는 25µs라 여는 흐름에서 무시할 만하다.
- 이 기계(ARM, SHA 전용 명령 있음)에서는 두 함수가 비슷했다. 그래도 BLAKE3를 고른 이유는 다음과 같다.
  - SHA-256은 CPU의 SHA 확장 명령이 있을 때만 빠르다. Ryzen(Zen)은 있지만, 2021년 이전 Intel 데스크톱 CPU 상당수에는 없다(확인 필요). 없으면 몇 배 느려진다.
  - BLAKE3는 SSE4.1·AVX2 같은 흔한 SIMD로 빠르다. 사용자 PC마다 속도 차이가 덜하다.
  - 파일 ID는 앱 안에서만 쓴다. 다른 프로그램과 해시 값을 맞출 일이 없어 SHA-256의 호환성 이점이 없다.
- 기준 PC에서 1·20·100MB를 콜드·웜 캐시로 다시 잰다(formats 14장 항목, [9장](#9-성능-측정-방법)).

### 5.2 열기 흐름

[9.6]에서 소유자가 승인한 흐름을 그대로 구현한다. 어느 경우에도 **전체 해시**를 기다리지 않는다(READ-02). 보조 해시를 위한 앞 64KB 읽기만 첫 화면 앞에 온다.

```mermaid
flowchart TD
  A["reader_open(book)"] --> B{"같은 경로의 캐시 키<br/>(경로, 크기, 수정 시각)가 그대로이고<br/>열어 본 기록(파일 ID 또는 저장된 위치)이 있나?"}
  B -- 예 --> R1["(1) 저장된 위치에서 바로 연다<br/>캐시된 장 색인이 있으면 쓴다"]
  B -- 아니오 --> C["앞 64KB 읽기: 인코딩 감지 + 보조 해시"]
  C --> D{"보조 해시가 같은 서재의 책<br/>(자기 자신은 열어 본 기록이 없을 때만 제외)"}
  D -- 하나 --> R2["(2) 그 책의 위치에서 바로 연다"]
  D -- 여럿 --> R3["(3) Choose: 어느 책인지 묻는다"]
  D -- 없음 --> R4["(4) 처음부터 연다<br/>열어 본 기록이 없으면 그 책 자신,<br/>있으면 새 책"]
  R1 & R2 & R3 & R4 --> SB["세션의 책 S가 정해진다(표 1)<br/>S가 연 책과 다르면 경로를 S로 옮긴다<br/>Ready를 돌려줄 때 S에 위치 줄이 없으면 만든다"]
  SB --> E["뒤 작업: 색인 + 전체 해시<br/>(S에 파일 ID가 없거나 경로의 캐시 키가 확인 전일 때)"]
  E --> F{"전체 해시 결과(표 2)"}
  F -- "S가 아닌 책 Y의 파일 ID와 같음" --> M["Y로 합치기(LIB-12, 5.3절)"]
  F -- "S의 파일 ID와 같음" --> G["같은 파일: 캐시 키를 적는다, 알림 없음"]
  F -- "S의 파일 ID와 다름" --> H["새 판일 수 있음 알림(OPEN-11)<br/>S의 파일 ID를 새 값으로"]
  F -- "S에 파일 ID가 없음" --> N["파일 ID 저장"]
```

이 절에서 쓰는 이름은 다음과 같다.

- **O**: `reader_open`에 넘긴 책(연 책). **P**: O의 주 경로, 곧 지금 읽는 파일.
- **S**: 세션의 책. 이번에 읽는 동안 위치와 북마크를 쓰는 책이다. (1)이면 O, (2)면 찾은 책, (3)이면 사용자가 고른 책, (4)면 O 자신이나 새 책 N이다. `Ready.book`으로 웹뷰에 알린다(3.3절).
- **X**: O가 아닌 후보 책. **Y**: 전체 해시가 같은 S 아닌 책.
- **열어 본 기록**: 파일 ID 또는 저장된 위치(`reading_position` 줄). Rust는 `Ready`를 돌려줄 때 S에 위치 줄이 없으면 바로 만든다(4.4절 "저장"). 그래서 한 번이라도 S로 열린 책은 전체 해시가 끝나지 않았어도(열자마자 닫아 작업이 취소됨 2.5절, 색인 중 파일이 바뀌어 해시를 버림 5.4절) 열어 본 기록이 있다. 열어 본 기록이 없는 책은 폴더로 넣거나 파일 고르기로 넣고 한 번도 S가 된 적 없는 책이다. LIB-07의 "읽기 기록"(뺄 때 함께 지우는 경로·위치·북마크, 6.2절)과는 다른 말이다.

규칙

- "(1)"에 "열어 본 기록이 있나?"를 넣은 것은 결정(소유자, 2026-12-16): [12.1](#121-unopened-book-resume--아직-열지-않은-책의-이어-읽기) B다. [READ-04] (1)(2)(4)에 반영했다.
- D에서 자기 자신을 빼는 것은 열어 본 기록이 없는 책뿐이다. 열어 본 기록이 있는 책은 자기 자신도 후보다. 그래서 같은 경로에서 연재분이 뒤에 붙은 파일(캐시 키만 바뀌고 앞 64KB는 그대로)은 자기 자신이 후보 하나가 되어 (2)로 저장된 위치에서 열린다([READ-04] (2), 5.4절). 이때 전체 해시는 저장된 파일 ID와 달라 새 판 알림(OPEN-11)이 뜬다.
- **S가 O와 다르면, S가 정해지는 순간 P를 S로 옮긴다.** P의 `book_path` 줄을 새로 넣지 않고 그 줄의 `book_id`만 S로 바꾼다. P는 S의 주 경로가 되고, S의 예전 주 경로는 대체 경로가 된다(12.2 A). 이때 P의 캐시 키는 비운다(새 책 N이면 적는다. 아래). 전체 해시가 끝나기 전에 닫혀도 다음에 S를 열면 B가 "아니오"라 다시 확인하게 하려는 것이다.
- 그때 O는 열어 본 기록이 있는지에 따라 다르다. 기록이 없으면 O 줄을 지운다. 위치·북마크·파일 ID가 없어 잃는 것이 없다. 고친 제목과 작품 소속은 12.2 A대로 S 것을 남기고, S가 작품에 들어 있지 않으면 O의 작품 자리를 S가 잇는다. 기록이 있으면 O는 기록을 그대로 두고 P만 잃는다. 다른 경로가 없으면 "파일 없음"(LIB-08)이 된다.
- S가 서재에서 숨긴 책(`removed_at`, 6.2절)이면 숨김을 푼다.
- 합치거나 연 책을 지워 작품에서 한 권이 빠지면 알린다(소유자, 2026-12-23). S가 이미 **다른** 작품에 있을 때다. 그 작품에 한 권만 남으면 묶음도 푼다(6.2절). `LeftWork`(3.4절)를 보낸다. S가 작품에 없으면 자리를 잇고, 같은 작품에 있으면 그 권이 그대로 있으므로 알리지 않는다. (3)에서 고른 S는 잘못 고른 것일 수 있어 전체 해시가 끝난 뒤에 알린다. F-2면 S가 아니라 Y를 기준으로 알리고, Y가 자리를 이었으면 알리지 않는다. 확인하지 못하고 끝나면 고른 대로 알린다. 확인하기 전에 닫으면 알리지 못하고, 잘못 골랐어도 자리를 되돌리지 못한다(열기 전의 값은 세션만 안다). F-1에서 S를 Y에 합칠 때도 같다.
- S가 정해지면 S가 든 작품의 `work.last_book_id`를 S로 쓴다. 지운 책을 가리키던 값은 남은 책으로 바꾸고, 남은 책이 그 작품에 없으면 비운다.
- 주 경로의 파일이 없으면 파일이 있는 대체 경로를 P로 하고 주 경로로 올린다. 주 경로를 잃은 책(1-3·1-4의 O, P가 원래 주 경로였던 F-2의 S)도 대체 경로가 있으면 하나를 올린다.
- 위치 줄은 S에만 만든다. O가 S와 다르면 O에는 만들지 않는다. 그래서 다른 책으로 열린 O가 나중에 열어 본 기록을 얻는 일이 없다.
- Rust는 `Ready`를 돌려줄 때 S의 원래 위치 줄(바이트, 앵커 글. 없었으면 "없음")을 세션에 들고 있다. 전체 해시가 F-2(이 파일이 다른 책 Y의 것)로 끝나면 이 값으로 S의 위치 줄을 되돌린다. 세션 동안 `reader_save_position`이 S에 쓴 위치는 Y의 파일 오프셋이라 S에 남기지 않는다. 마지막 읽은 때, 숨김, S가 든 작품의 `last_book_id`, S의 주 경로도 되돌린다. 그사이 사용자가 S의 파일을 다시 찾았으면(LIB-08) 그 경로를 주 경로로 둔다. O의 줄을 지우며 작품에서 빠진 자리는 Y가 작품에 없을 때 Y로 넘긴다. S가 이었든(S가 작품에 없었음) 빠진 채였든(S가 이미 작품에 있었음) 같다. O가 빠져 한 권만 남아 풀린 작품은 같은 번호로 되살린다. 확인하는 동안 사용자가 묶음을 바꿨으면 바꾼 것을 따른다. Y에 위치 줄이 없으면 지금 읽는 위치를 Y에 적는다. 다 읽은 것은 확인하기 전에 쓰지 않으므로 S에서 되돌릴 것이 없다.
- 새 판(F-4)이면 `finished_at`을 비운다. 연재분이 붙은 파일처럼 다 읽은 뒤에 새 글이 있을 수 있다. 새 판의 마지막 글까지 보면 다시 적는다(#221).
- 표 1과 표 2의 갈래는 각각 트랜잭션 하나로 바꾼다. 도중에 실패하거나 꺼지면 그 갈래를 시작하기 전 그대로다.
- 파일을 먼저 읽고 줄을 바꾼다. 표 1을 트랜잭션에서 미리 해 보고 되돌려 읽을 곳을 안 뒤, 저장소를 놓고 처음 보일 조각을 읽는다. 다 읽으면 표 1을 다시 해서 커밋한다. 그사이 읽을 곳이 달라졌으면 커밋하지 않고 다시 읽는다. 그래서 파일을 읽지 못하면 줄이 그대로다.
- 세션이 여럿일 수 있다. S를 합치면 S나 P를 읽던 다른 세션의 책도 Y로 바꾼다. 여는 도중인 세션을 놓치지 않게, 표 1의 커밋과 세션 등록은 저장소를 한 번 잠그고 함께 한다. 지운 책의 번호로 다시 열면 남은 책을 연다(앱을 켠 동안). 지운 번호는 다시 쓰지 않는다(6.2절). 전체 해시가 끝났을 때 P가 이미 다른 책으로 갔으면 세션의 책을 P의 지금 주인으로 바꾸고, 그 책을 S로 보고 표 2를 따른다. P가 서재에서 빠졌으면(다른 세션의 F-4) 줄은 바꾸지 않고, 결과를 S의 파일 ID와 견줘 `same`이나 `new_edition`만 알린다.
- 다른 경로의 캐시 키: S에 파일 ID가 없던 채로 전체 해시가 끝나면(F-1·F-5) S의 P가 아닌 경로는 이번에 확인되지 않은 것이다. 폴더 추가나 파일 고르기 때 적은 크기·수정 시각(LIB-04)이 남아 있을 수 있으므로 그 경로들의 캐시 키를 비운다. 그 경로로 열면 B가 "아니오"라 보조 해시와 전체 해시로 다시 확인한다(F-3 또는 F-4).
- 캐시 키(크기, 수정 시각)는 전체 해시가 끝날 때(표 2)와, 열어 본 기록이 이 파일에서 시작하는 책을 정할 때(1-4·1-7의 N, 2-1·2-4의 O)만 새 값으로 쓴다. 뒤의 것은 파일 ID가 없어 다음에 열 때도 뒤 작업이 돈다. 적지 않으면 전체 해시가 끝나기 전에 닫고 다시 열 때 자기 자신까지 후보로 물었고, 그 책을 고르면 F-2로 파일만 Y에 넘겨 기록도 파일도 없는 카드가 남았다(#119). 적어 두면 1-1로 묻지 않고 열려 F-1로 합쳐진다. 그 밖의 책은 그 전에 닫히면 저장된 값이 지금 파일과 다르거나 비어 있어, 다음 열기에서 B가 "아니오"가 되고 뒤 작업이 다시 돈다. (1)로 열었는데 S에 파일 ID가 없을 때도 뒤 작업이 돈다.
- F는 위에서부터 차례로 본다. 파일 ID를 쓰기 전에 S가 아닌 책 Y에 같은 값이 있는지부터 본다(`file_id` UNIQUE).
- 후보 찾기는 `book.aux_hash`에 색인을 걸어 한 번의 질의로 끝낸다.
- 작품(LIB-11)의 이어 읽기는 `work.last_book`의 책을 위 흐름으로 여는 것이다.

표 1. 열 때: S가 정해지고 `Ready`를 돌려줄 때까지

경로가 같은지 다른지는 고른 책으로 정해진다. 고른 책이 자기 자신이면 그 책의 경로가 P이고, 다른 책이면 그 책의 경로는 P와 다르다(`path_key` UNIQUE라 한 경로는 한 책에만 있다). 그래서 표는 경로 대신 B가 보는 "같은 경로의 캐시 키 그대로·바뀜"을 열로 둔다.

| # | 열어 본 기록 | P의 캐시 키 | 후보(D) → 고름 | S | `book` 줄 | P의 `book_path` 줄 | 위치 줄 | 서재 카드 |
|---|---|---|---|---|---|---|---|---|
| 1-1 | 있음 | 그대로 | (보지 않음) | (1) O | 그대로 | 그대로 | 이미 있음 | O |
| 1-2 | 있음 | 바뀜 | 하나 = O 자신 | (2) O | 그대로 | 그대로(캐시 키는 옛 값) | 이미 있음 | O |
| 1-3 | 있음 | 바뀜 | 하나 = X | (2) X | O는 그대로 | O → X, X의 주 경로, 캐시 키 비움 | X에 없으면 만든다 | X. O는 기록이 남은 카드, 다른 경로가 없으면 "파일 없음" |
| 1-4 | 있음 | 바뀜 | 없음 | (4) 새 책 N | N을 새로 만든다(보조 해시 = 이번 값). O는 그대로 | O → N, N의 주 경로, 캐시 키를 적는다 | N에 만든다 | N. O는 1-3과 같음 |
| 1-5 | 있음 | 바뀜 | 여럿 → O 자신 | (3) O | 1-2와 같음 | 1-2와 같음 | 1-2와 같음 | 1-2와 같음 |
| 1-6 | 있음 | 바뀜 | 여럿 → X | (3) X | 1-3과 같음 | 1-3과 같음 | 1-3과 같음 | 1-3과 같음 |
| 1-7 | 있음 | 바뀜 | 여럿 → "새 책" | (3) N | 1-4와 같음 | 1-4와 같음 | 1-4와 같음 | 1-4와 같음 |
| 2-1 | 없음 | 그대로·바뀜 | 없음 | (4) O 자신 | O에 보조 해시를 적는다. 새 줄은 만들지 않는다 | 캐시 키를 적는다 | O에 만든다 | O(이제 열어 본 기록이 있음) |
| 2-2 | 없음 | 그대로·바뀜 | 하나 = X(자기 자신은 후보가 아님) | (2) X | O 줄을 지운다 | O → X, X의 주 경로, 캐시 키 비움 | X에 없으면 만든다 | X. O 카드는 사라진다 |
| 2-3 | 없음 | 그대로·바뀜 | 여럿 → X | (3) X | 2-2와 같음 | 2-2와 같음 | 2-2와 같음 | 2-2와 같음 |
| 2-4 | 없음 | 그대로·바뀜 | 여럿 → "새 책" | (3) O 자신 | 2-1과 같음 | 2-1과 같음 | 2-1과 같음 | 2-1과 같음 |
| 2-5 | 있음·없음 | 바뀜 | 여럿 → 고르지 않고 닫음 | 없음 | 아무것도 바꾸지 않는다(보조 해시도 적지 않는다) | 그대로 | 그대로 | 그대로 |

- 1-2·1-5의 P는 캐시 키를 옛 값으로 둔다. 전체 해시가 끝나기 전에 닫히면 다음 열기도 B가 "아니오"라 다시 확인한다.
- 1-4는 [READ-04] (4)의 "새 책"이다(예: 같은 이름으로 다른 인코딩 판을 다시 받음). 보조 해시를 원본 바이트로 구하므로(12.3 A) v1에서 다른 인코딩 판은 이 줄로 온다. 2-1·2-4는 폴더로 넣고 처음 여는 책 대부분이 오는 곳이고, 넣은 뒤 처음 열기 전에 연재분이 붙었어도 마찬가지다.
- 2-2·2-3에서 지우는 O는 열어 본 기록이 없는 항목이지만, 고친 제목과 작품 소속은 있을 수 있다. 위 규칙대로 S 것을 남기고, S가 작품에 없으면 O의 작품 자리를 S가 잇는다. S가 이미 다른 작품에 있으면 O가 있던 작품에서 한 권이 빠지고, `LeftWork`로 알린다.
- 2-2·2-3이 9.6의 대표 경우다. 옮긴 파일을 파일 고르기로 넣으면 `library_pick_files`가 새 경로로 O를 만들고, O는 보조 해시로 원래 책 X를 찾는다. X로 열리고 O 줄은 그 자리에서 없어진다.

표 2. 전체 해시가 끝났을 때(S 기준, 위에서부터)

| # | 조건 | 갈래 | `book` 줄 | `book_path` 줄 | 위치 줄 | 서재 카드 | `Identity`(3.4절) |
|---|---|---|---|---|---|---|---|
| F-1 | S가 아닌 Y의 파일 ID = 결과, S에 파일 ID 없음, 고른 S에 열어 본 기록이 없었음(아래) | M 합치기 | S를 Y에 합치고 S 줄을 지운다. 12.2 A대로 Y의 제목·작품을 남기고 북마크는 둘 다 남긴다. 바이트가 같은 북마크는 하나만 남긴다 | S의 경로를 모두 Y로 옮긴다(`book_id`만 바꿈). P가 Y의 주 경로, P의 캐시 키를 적는다. S의 P가 아닌 경로는 캐시 키를 비운다. Y의 예전 경로는 파일이 있으면 대체 경로, 없으면 지운다 | Y 것을 남긴다. Y에 없으면 S 것을 옮긴다 | Y | `merged`, `book` = Y. 세션의 책이 Y로 바뀐다. 화면이 Y의 위치와 다르면 "이 책의 읽던 곳으로" 알림(12.2 A) |
| F-2 | S가 아닌 Y의 파일 ID = 결과, S에 파일 ID가 있거나 고른 S에 열어 본 기록이 있었음(아래) | M 경로만 Y로 | S는 그대로(파일 ID, 기록, 북마크, 작품 자리) | P를 S에서 Y로 옮긴다. Y의 주 경로, 캐시 키를 적는다 | S 것은 `Ready` 때 들고 있던 원래 값으로 되돌린다(원래 없었으면 지운다). 지금 화면은 Y 기준으로 이어 간다(`Identity` 칸의 화면 규칙, 12.2 A). Y 것은 그대로 두고, 없었으면 지금 읽는 위치를 적는다 | Y. S는 기록이 남은 카드, 다른 경로가 없으면 "파일 없음" | F-1과 같음 |
| F-3 | S의 파일 ID = 결과 | G 같은 파일 | 그대로 | P의 캐시 키를 적는다. S의 다른 경로는 파일이 있으면 대체 경로, 없으면 지운다(12.2 A) | 그대로 | S | `same`, 알림 없음 |
| F-4 | S의 파일 ID ≠ 결과 | H 새 판 | S의 파일 ID와 보조 해시를 새 값으로 바꾼다 | P의 캐시 키를 적는다. S의 다른 경로는 지운다(12.2 질문 2 A. 옛 판이 남은 경로가 새 파일 ID 아래 남지 않게) | 그대로(앵커 글로 바로잡음, 4.4절) | S | `new_edition`, OPEN-11 알림 |
| F-5 | S에 파일 ID 없음, 아무와도 다름 | N 파일 ID 저장 | S의 파일 ID를 결과로 적는다 | P의 캐시 키를 적는다. S의 P가 아닌 경로는 캐시 키를 비운다 | 그대로 | S | `same`, 알림 없음 |
| 취소 | 전체 해시가 끝나기 전에 닫힘, 또는 파일이 바뀌어 버림(5.4절) | — | 표 1이 남긴 그대로 | 캐시 키는 옛 값이나 빈 값 그대로 | S에 있음 | 표 1의 카드 | 없음. 다음에 S를 열면 B가 "아니오"이거나 (1)에서 파일 ID가 없어 뒤 작업이 다시 돈다 |

- 고른 S의 열어 본 기록: S를 (3)에서 골랐거나 S가 O와 다르고, 열기 전에 S에 위치 줄이 있었으면 파일 ID가 없어도 F-2다. 읽다가 전체 해시가 끝나기 전에 닫은 책이 여기에 든다. 그 기록은 다른 파일에서 생긴 것일 수 있어, 합치면 고른 책의 줄과 읽던 위치를 잃는다(#28, 2026-12-23). S가 자기 파일로 바로 열린 O(1-1)이거나 "새 책"이면 기록이 이 파일의 것이므로 F-1로 합친다. 열기 전의 값을 아는 세션이 없으면 지우지 않는 F-2를 따른다.
- F-2는 1-6처럼 (3)에서 다른 책을 고른 경우에만 생긴다. 파일 ID가 같으면 보조 해시도 같으므로 Y도 그때 후보였다. S를 잘못 고른 것이 밝혀진 갈래라, S의 위치 줄은 세션 전 값으로 되돌린다(READ-01, DATA-02). 북마크는 되돌리지 않는다(LIB-12). F-1은 12.1 B에서는 (3)에서 "새 책"을 고른 경우에 주로 생긴다.
- F-4의 대표 경우는 2-2다. 옮긴 새 판을 열었는데 X의 예전 경로에 옛 판이 그대로 있으면, 그 경로는 X에서 빠진다(파일은 건드리지 않는다). 결정(소유자, 2026-12-16): [12.2](#122-same-file-merge--다른-경로의-같은-파일-합치기) 질문 2 A. OPEN-11에 반영했다.
- F-4의 알려진 한계(12.2 질문 2 A의 단점): 뺀 옛 판 파일의 앞 64KB가 새 판과 같으면, 그 파일을 폴더 추가 등으로 다시 넣어 열 때 2-2로 X를 찾고 다시 F-4가 된다. 그러면 X가 옛 판을 따르고 새 판 경로가 빠지며, 새 판 알림이 옛 판에 뜬다. OPEN-11에 적었고, 11장 열기 흐름 시험에 이 경우를 넣는다.

고른 인코딩과 하드 랩 풀기(`encoding_override`, `unwrap_override`. #38)

- 읽던 위치처럼 전체 해시로 어느 책의 파일인지 확인한 뒤에 책 줄에 쓴다. 확인하기 전에 고르면 화면에는 바로 쓰고, 책 줄에는 F-1~F-5가 정한 책(F-1·F-2는 Y, 나머지는 S)에 쓴다. 고르지 않은 쪽은 그 책의 값을 그대로 둔다.
- 확인하기 전에 닫으면 버린다. [다시 열기]로 이어 열 때만 넘겨받는다(4.4절의 위치와 같다).
- F-1에서 S에 있던 값은 S 줄과 함께 없어지고 Y 것을 남긴다. 이번 화면은 열 때 정한 대로 읽고, Y의 값은 다음에 열 때 쓴다.
- F-4(새 판)에서는 값을 남긴다. 같은 곳에서 받은 새 판은 인코딩도 같을 때가 많고, 다르면 다시 고를 수 있다.
- 같은 책을 화면 둘에서 바꾸면 나중에 고른 것이 남는다. 다른 화면은 다시 열 때 바뀐다.
- 북마크의 글은 책 줄에 저장된 읽는 방법으로 뒤 작업에서 다시 만든다. 북마크 하나마다 원본을 읽으므로 많으면 오래 걸려 답을 기다리게 하지 않는다. 50개씩 저장하고, 저장할 때마다 책의 파일 ID와 읽는 방법이 시작할 때와 같은지 본다. 달라졌으면 멈춘다. 바꾼 쪽이 맡긴 작업이 처음부터 다시 만든다. 책을 닫아도 끝까지 한다. 더하려던 북마크는 그사이 읽는 방법이 바뀌었으면 거절한다(`invalid_input`).
- 글을 고치는 중에 앱이 꺼지거나 원본을 읽지 못하면 일부 북마크에 옛 글이 남는다. 바이트는 그대로라 가는 곳은 같다. 다음에 읽는 방법을 바꿀 때 다시 만든다.

스스로 확인한 것(위 두 표의 모든 줄)

- `path_key` UNIQUE: 열기 흐름은 `book_path` 줄을 새로 넣지 않는다. 경로가 다른 책으로 갈 때는 줄의 `book_id`만 바꾼다(1-3·1-4·2-2의 O → S, F-1·F-2의 S → Y). 그래서 같은 경로 줄이 둘 생기는 갈래가 없다. 경로를 넣는 명령(파일 고르기, 폴더 추가)은 같은 `path_key`가 있으면 그 책을 쓴다(LIB-12, 6.2절).
- `file_id` UNIQUE: 파일 ID를 쓰는 갈래는 F-4·F-5뿐이다. 그 전에 F-1·F-2에서 다른 책에 같은 값이 없음을 확인한다.
- `reading_position` PK: 위치 줄은 S에 없을 때만 만든다. F-1에서 S와 Y 둘 다 있으면 Y 것을 남기고, S 것은 S 줄과 함께 지운다. F-2에서는 S의 줄을 원래 값으로 되돌리거나(있었으면) 지운다(없었으면).
- 빈 카드(열어 본 기록도 경로도 없는 책): 경로를 잃는 책은 1-3·1-4의 O(기록 있음)와 F-2의 S(파일 ID나 위치 줄 있음)뿐이라 모두 기록이 있다. 기록 없는 O는 2-2·2-3에서 지우고, F-1은 S 줄을 지운다. 남는 카드는 경로가 있거나, 기록이 남은 "파일 없음" 카드(LIB-08로 다시 찾기)다.
- 내용과 어긋난 캐시 키: 다른 책에서 온 경로는 캐시 키를 비운다(표 1). 캐시 키는 전체 해시가 끝날 때와 파일 ID가 없는 새 기록을 시작할 때 P에만 쓴다. S에 파일 ID가 없던 F-1·F-5에서는 확인되지 않은 다른 경로의 캐시 키를 비우고, F-2에서 S에 파일 ID가 없으면 S의 다른 경로는 다음에 열 때 전체 해시로 확인하고, F-4에서는 옛 판이 남은 다른 경로를 지운다. F-3에 남는 다른 경로도 캐시 키가 비었거나 전체 해시로 확인된 것뿐이다. 그래서 캐시 키는 그대로인데 내용이 책의 파일 ID와 다른 경로가 남지 않는다.
- 열어 본 기록이 엉뚱한 책에 생기는 일: 위치 줄은 S에만 만들므로, 다른 책으로 열린 O(1-3·2-2)는 기록을 얻지 않는다.

### 5.3 다른 경로의 같은 파일 합치기

폴더 추가는 해시를 하지 않으므로(LIB-04) 같은 파일이 다른 경로로 두 번 들어올 수 있다. 처음 열어 전체 해시가 서재의 다른 책과 같으면 합친다(LIB-12). 12.1 B에서는 대부분 그보다 먼저, 열 때 보조 해시로 다른 책을 찾아 그 책으로 열고 연 책의 줄을 지운다(5.2절 표 1의 2-2·2-3). 전체 해시는 그것을 같은 파일(F-3)이나 새 판(F-4)으로 확인한다. 전체 해시로 합치는 것(F-1·F-2)은 (3)에서 다른 책이나 "새 책"을 고른 경우 등 나머지다. 고른 책에 열어 본 기록이 있었으면 합치지 않고 파일만 옮긴다(F-2).

결정(소유자, 2026-12-16): [12.2](#122-same-file-merge--다른-경로의-같은-파일-합치기) 질문 1 A. 합칠 때는 이미 있던 책의 기록(읽기 위치, 북마크, 고친 제목, 작품 소속)을 남긴다. 방금 연 경로가 주 경로가 되고, 예전 경로는 파일이 아직 있으면 대체 경로로 남긴다. 북마크는 두 책 것을 모두 남기고, 바이트가 같은 것은 하나만 남긴다. 화면은 그대로 두고, 그 책의 위치와 다르면 "이 책의 읽던 곳으로" 알림을 띄운다(표 2의 F-1·F-2). LIB-12에 반영했다. 데이터 모델(6.2절)은 이 결정대로 그렸다.

### 5.4 읽는 중 파일이 바뀌었을 때

- 조각을 읽기 전에 크기와 수정 시각을 본다(시스템 호출 하나). 바뀌었으면 읽지 않고 `file_changed`를 돌려주고, 채널로 `FileChanged`를 보낸다.
- 웹뷰는 "읽는 동안 파일이 바뀌었습니다. [다시 열기]"를 보인다. 다시 열면 5.2절 흐름을 처음부터 탄다. 이어 쓰기 연재 파일이면 보조 해시가 같아 (2)로 이어진다.
- 색인 작업 중에 바뀌면 작업을 버리고 해시·색인을 저장하지 않는다.

## 6. 데이터 모델과 저장

### 6.1 DB 파일

결정: SQLite 파일을 둘로 나눈다. 둘 다 rusqlite(`bundled`), `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`.

| 파일 | 담는 것 | 잃으면 | 마이그레이션 | 백업 |
|---|---|---|---|---|
| `library.db` | 서재, 경로, 작품, 위치, 북마크, 설정, 글꼴 목록 | 사용자 기록을 잃는다 | 6.4절 규칙 | 6.6절 |
| `cache.db` | 장 색인 | 다음에 열 때 다시 만든다 | 없음. 스키마 판이 다르면 지우고 새로 만든다 | 하지 않는다 |

`cache.db`가 깨졌을 때
- 열거나 색인을 찾거나 저장하다 손상 오류(`SQLITE_CORRUPT`, `SQLITE_NOTADB`)가 나면 그 자리에서 비우고 스키마를 다시 만든다. 앱을 다시 켜지 않아도 된다. 다른 책의 색인도 함께 사라지고, 그 책을 열 때 다시 만든다.
- 파일을 지우지 않고 SQLite의 [`SQLITE_DBCONFIG_RESET_DATABASE`](https://sqlite.org/c3ref/c_dbconfig_defensive.html#sqlitedbconfigresetdatabase)로 비운다. Windows에서는 다른 연결이 열려 있으면 파일을 지울 수 없다. 열 때 이 방법이 안 되면 파일을 지운다.
- 비운 직후 디스크가 가득 차거나 꺼지면 표가 없는 `cache.db`가 남는다. 표가 없어 나는 오류도 손상처럼 다루어 다음에 쓸 때 스키마를 만든다.
- 잠김과 디스크 가득 참으로는 비우지 않고 오류를 돌려준다. 열 때도 같다.
- 이 처리는 `store/cache.rs`에만 있다. `library.db`는 깨져도 비우거나 지우지 않는다(6.4절).

나눈 이유
- 장 색인은 책마다 수십~수백 KB가 될 수 있다(100MB 파일, 장 16,633개면 오프셋만 약 130KB에 제목이 더해진다). 사용자 데이터 백업과 마이그레이션 사본을 이 크기만큼 키울 이유가 없다.
- 장 감지 규칙을 앱 업데이트로 고치면(NAV-01, formats 6.6) 색인을 다시 만들어야 한다. 캐시를 따로 두면 규칙 판 번호만 보고 버릴 수 있다.

버린 후보
- DB 한 파일(`library.db` 안에 `chapter_index` 표): 마이그레이션 전 사본(6.4절)과 자동 백업(12.5)이 캐시 크기만큼 커진다. 캐시 표도 마이그레이션 규칙(머지된 파일 고치지 않기, 스냅숏 시험)을 따라야 해, 버려도 되는 데이터에 사용자 데이터와 같은 절차가 붙는다.
- 장 색인을 책마다 파일로(`cache/<파일 ID>.idx`): 파일이 수천 개 생기고, 판 번호가 바뀔 때 지우기와 깨진 파일 처리를 따로 만들어야 한다. SQLite 한 파일이면 표를 지우고 다시 만들면 된다.

### 6.2 표

`library.db`

| 표 | 열 | 설명 | ID |
|---|---|---|---|
| `book` | `id` INTEGER PK AUTOINCREMENT, `file_id` BLOB NULL UNIQUE, `aux_hash` BLOB NULL(색인), `title` TEXT, `author` TEXT NULL, `title_source` TEXT(`file_name` \| `user`), `encoding_override` TEXT NULL, `unwrap_override` INTEGER NULL, `work_id` INTEGER NULL FK, `work_order` INTEGER NULL, `added_at` INTEGER, `last_opened_at` INTEGER NULL(색인), `removed_at` INTEGER NULL, `finished_at` INTEGER NULL(`0002_finished.sql`. 처음 다 읽은 때), `group_id` INTEGER NULL FK, `group_by_user` INTEGER(`0003_groups.sql`) | 책 하나. 파일 ID와 보조 해시는 처음 열기 전에는 NULL(LIB-04). 인코딩·하드 랩은 책(=그 파일)에 속한 설정이다(TYPO-08, OPEN-07) | LIB-01~08, OPEN-07, OPEN-10 |
| `book_path` | `id` PK AUTOINCREMENT, `book_id` FK, `path` TEXT, `path_key` TEXT UNIQUE, `size` INTEGER, `mtime_ns` INTEGER, `is_primary` INTEGER | 경로와 캐시 키. 책 하나에 경로 여럿(대체 경로, LIB-12). `path`는 받은 그대로(파일 열기용), `path_key`는 아래 규칙으로 정규화한 값(같은 경로 판정용). 시각은 `SystemTime`의 나노초 | LIB-04, LIB-08, LIB-12, OPEN-10 |
| `work` | `id` PK AUTOINCREMENT, `title` TEXT, `last_book_id` INTEGER NULL, `created_at`, `group_id` INTEGER NULL FK, `group_by_user` INTEGER(`0003_groups.sql`) | 직접 묶은 작품. 이어 읽기는 작품 단위 | LIB-11, LIB-13 |
| `shelf_group` | `id` PK AUTOINCREMENT, `title` TEXT, `parent_id` INTEGER NULL FK(지우면 함께 지움), `path` TEXT NULL, `path_key` TEXT NULL UNIQUE, `kept` INTEGER, `created_at`(`0003_groups.sql`) | 서재의 묶음. 직접 만든 것은 `path`가 NULL이다. 폴더에서 온 것은 `path`가 있고 `parent_id`가 바로 위 폴더다. `kept`는 폴더가 바뀌었을 때 [유지]를 골랐다는 표시다 | LIB-13 |
| `reading_position` | `book_id` PK FK, `byte` INTEGER, `anchor` TEXT, `updated_at` INTEGER | 책마다 한 줄, 자주 갱신. `updated_at`은 위치를 적은 때이고, 책을 닫거나 앱을 끝낼 때도 적는다(#225) | READ-01, DATA-02 |
| `bookmark` | `id` PK AUTOINCREMENT, `book_id` FK, `byte` INTEGER, `snippet` TEXT, `created_at` | 바이트와 근처 글 몇 자 | MARK-01, MARK-03 |
| `setting` | `key` TEXT PK, `value` TEXT(JSON) | 6.3절 | TYPO, THEME, READ-05·08, LIB-03, APP-02·05 |
| `font` | `id` PK AUTOINCREMENT, `family` TEXT, `file_name` TEXT, `added_at` | 데이터 폴더 `fonts/`에 복사한 사용자 글꼴. 파일 이름은 내용 해시로 짓는다 | TYPO-03 |
| `app_state` | `key` TEXT PK, `value` TEXT | 업데이트 확인을 할지 답했는지(`update.answered`), 마지막 업데이트 확인 시각(`update.last_check`, 유닉스 초), 읽기 화면의 첫 실행 안내를 보였는지(`reader.guide_shown`). 비정상 종료 표시는 여기 두지 않는다(8.3절) | APP-02, READ-07 |

`cache.db`

| 표 | 열 | 설명 |
|---|---|---|
| `chapter_index` | `file_id` BLOB, `rules_version` INTEGER, `encoding` TEXT, `unwrap` INTEGER, `kind` TEXT(`chapters` \| `parts`), `entries` BLOB, `built_at` INTEGER. PK(`file_id`, `rules_version`, `encoding`, `unwrap`) | 장 제목 줄의 바이트 오프셋과 제목. `entries`는 (u64 오프셋, u16 길이, UTF-8 제목) 반복을 묶은 바이트 |
| `meta` | `key`, `value` | 캐시 스키마 판 |

- `AUTOINCREMENT`: SQLite는 이것이 없으면 지운 마지막 번호를 새 줄에 다시 준다. `book`, `work`, `shelf_group`의 번호는 화면이, `book_path`의 번호는 열린 세션이 들고 있어 지운 번호가 다른 줄을 가리키면 안 된다. `bookmark`의 번호는 화면과, 뒤에서 글을 고치는 작업(5.2절)이 들고 있다. `font`의 번호는 `typo.font` 설정이 들고 있다. 글꼴을 뺄 때는 같은 트랜잭션에서 그 설정도 지운다. 나머지 표는 스스로 매기는 번호가 없다.
- 하이라이트·메모(MARK-02)는 이후라 v1 스키마에 표가 없다. 넣을 때는 `bookmark`처럼 `book_id`와 원본 바이트 범위(`start`, `end`)를 갖는 표를 새 마이그레이션으로 더한다. 바이트로 저장하므로 4.4절의 위치 변환을 그대로 쓴다.
- `path_key` 정규화: Windows 경로는 대소문자를 구분하지 않으므로 `C:\A.txt`와 `c:\a.txt`가 다른 줄로 들어가면 LIB-12의 같은 경로 빼기가 샌다. 저장 전에 (1) `\\?\` 접두사를 떼고 `\\?\UNC\`는 `\\`로 바꾼다, (2) `/`를 `\`로 바꾸고 겹친 구분자와 끝 구분자를 뺀다. 이때 UNC 경로의 앞머리 `\\`는 남긴다(줄이면 `\server\share`가 현재 드라이브 기준 루트 경로와 같은 키가 된다), (3) 유니코드 소문자로 접는다(`str::to_lowercase`). 바로 가기는 풀지 않는다(7.4절). `COLLATE NOCASE`는 ASCII만 접어 버렸다. NTFS의 대소문자 표와 `to_lowercase`가 어긋나는 드문 문자는 같은 경로 빼기를 놓칠 수 있지만, 그 경우도 처음 열 때 전체 해시로 합쳐진다(5.3절).
- 서재 정렬(LIB-03)은 `setting`의 `library.sort`와 `book.last_opened_at`·`title`·`added_at` 색인으로 한다. 1,000권 목록은 질의 하나다(NF-PERF-11). 제목 순은 질의 뒤에 Rust가 맞춘다. 제목을 NFC로 바꾸고 영문 대소문자를 가리지 않은 값을 유니코드 순서로 견준다. SQLite는 자모가 나뉜 제목(NFD)을 다른 글자로 봐 제자리에 두지 못한다. 저장한 제목과 보이는 제목은 바꾸지 않는다.
- 표지(LIB-09)는 이미지 파일을 만들지 않는다. 제목 글자로 웹뷰가 그린다.
- 진행률은 `finished_at`이 있으면 1이고, 없으면 `reading_position.byte / 파일 크기`이되 0.99를 넘지 않는다. 화면은 1만 "다 읽음"으로 보인다(#221). 파일 크기는 `book_path`의 주 경로 값을 쓴다. 색인이 필요 없으므로 색인 전에도 바로 보인다. 결정(소유자, 2026-12-16): [12.4](#124-progress-before-index--색인-전-진행률) B. READ-03에 반영했다.
- 파일 다시 찾기(LIB-08): 줄을 바꾸기 전에 고른 파일을 열어 읽을 수 있는 텍스트인지 본다. 통과하면 그 경로를 책의 주 경로로 만들고 캐시 키를 비운다. 사용자가 이 책의 파일이라고 고른 것이므로 열어 본 기록이 있는 책은 `aux_hash`도 이 파일의 값으로 바꾼다. 그래서 다음에 열 때 읽던 위치에서 열리고, 전체 해시가 다르면 새 판으로 알린다(5.2절 F-4). 고른 경로가 이미 다른 책의 것이면 이렇게 한다.
  - 넣기만 하고 열어 본 기록이 없으며 작품에 들지 않은 책: 경로를 옮기고 그 책을 지운다
  - 서재에서 뺀 책: 경로만 옮긴다. 남겨 둔 기록은 그대로다
  - 그 밖의 책: `file_in_library`로 거절하고 아무것도 바꾸지 않는다. 옮기면 그 책이 "파일 없음"이 된다
- 작품(LIB-11, #37). 묶기와 순서는 `work`와 `book.work_id`·`work_order`에만 적는다. 원본 파일의 이름과 위치, 책의 제목·위치·북마크는 바꾸지 않는다.
  - 처음 순서는 확장자를 뺀 파일 이름의 자연 정렬이다. NFC와 소문자로 맞추고 숫자는 자릿수와 상관없이 값으로 견준다(`2권` < `10권`). 이름이 같으면 폴더, 책 번호 순이다. `상·중·하`는 유니코드 순서가 읽는 순서와 같아 따로 다루지 않는다. 서재의 제목 순에는 쓰지 않는다.
  - 작품은 두 권 이상이다. 다른 작품으로 옮기거나, 기록까지 지우고 빼거나, 합쳐져 한 권 이하로 남으면 묶음을 푼다.
  - 기록을 남기고 뺀 책은 작품의 자리를 지킨다. 순서를 바꿔도 몇 번째였는지 그대로고, 다시 넣으면 그 자리로 돌아온다. 보이는 책이 한 권뿐인 동안에는 보통 책으로 보인다.
  - 이어 읽을 책은 `work.last_book_id`다. 비었거나 보이지 않으면 마지막으로 연 책, 연 책이 없으면 첫 권이다. 묶을 때는 고른 책 가운데 마지막으로 연 책을 적는다.
  - 작품의 진행률은 앞 권들의 파일 크기에 지금 권의 읽던 위치를 더해 전체 크기로 나눈 값이고 0.99를 넘지 않는다. 지금 권을 다 읽었으면 그 권을 다 센다. 크기를 하나라도 모르면 없다. 마지막 권을 다 읽었으면 1이다(#221).
- 묶음(LIB-13, #228). 책과 작품에 칸(`group_id`)이 하나뿐이라 한 묶음에만 든다. 묶음을 지우면 외래 키가 책과 작품의 칸을 비우고(`ON DELETE SET NULL`), 아래 폴더의 묶음은 함께 지운다(`ON DELETE CASCADE`). 책과 작품의 줄은 지우지 않는다.
  - 작품에 든 책의 칸은 비우고 작품의 것을 쓴다. 새 작품은 처음 고른 책이 있던 묶음에 들어가고, 작품이 풀리면(직접 풀거나 한 권만 남아) 남은 책이 작품의 묶음에 남는다.
  - `group_by_user`는 사용자가 직접 넣거나 뺐다는 표시다. 폴더를 다시 추가해도 이 책은 옮기지 않는다. 뺀 책은 칸이 비고 표시만 있다. 묶음에 없던 책을 빼는 것은 할 일이 없어 표시하지 않는다. 묶음을 풀어도 표시는 남는다.
  - 서재에서 뺀(숨긴) 책은 칸을 지킨다. 다시 넣으면 그 묶음에 있다.
  - 여는 동안 책의 줄을 지우거나 합치면(5.2절) 남는 책이 묶음에 없고 사용자가 뺀 적도 없을 때만 지운 책의 묶음을 잇는다. 잘못 고른 책이었으면(F-2) 진짜 책에 넘기고 고른 책은 열기 전으로 되돌린다. 확인하는 동안 사용자가 바꾼 것은 따른다. 같은 경로의 파일이 다른 글로 바뀌어 새 책이 되면 앞의 책과 같은 묶음에 둔다. 다시 찾기로 없어지는 책도 같은 규칙이다.
  - `kept`는 폴더가 바뀌었을 때 [유지]를 골랐다는 표시다. 이름과 자리(`title`, `parent_id`)가 `path`와 달라도 폴더를 다시 추가할 때 고치지 않는다. 이 표시가 없으면, 먼저 추가한 하위 폴더를 상위 폴더 아래로 옮겨야 하는 경우와 가를 수 없다.
  - 폴더의 묶음(`store/books/folders.rs`)은 폴더를 끝까지 훑은 뒤 트랜잭션 하나로 등록하고 책을 넣는다. 멈추거나 저장에 실패하면 등록하지 않는다. 먼저 넣은 책은 남고, 다시 추가하면 묶인다. 상한에 걸렸거나 일부를 읽지 못했으면 넣은 책만으로 등록한다.
    - 책이 있는 폴더와, 추가한 폴더까지의 위 폴더만 적는다. 폴더는 `path_key`로 견준다. 드라이브나 공유 폴더의 맨 위는 이름이 없어 `C:`나 공유 이름을 쓴다.
    - 등록한 폴더의 위나 아래를 따로 추가하면 하나로 잇는다. 사이의 폴더도 적는다. 어느 것을 먼저 추가해도 결과가 같다.
    - 책이 들 곳은 주 경로의 폴더다. 등록한 폴더가 아니면 다른 경로의 폴더를 본다. 작품은 보이는 파일이 모두 등록한 폴더에 있어야 한다. 폴더가 여럿이면 모두를 담은 가장 가까운 폴더고, 이미 그 가운데 하나에 있으면 그대로 둔다.
    - 빈 폴더 숨기기와 "가 / 나"로 줄이기는 저장하지 않고 웹뷰가 목록을 보일 때 한다. 책은 나중에 생기거나 빠질 수 있다.
  - 폴더의 이름이 바뀌거나 옮겨진 것 찾기(`intake/moved_folder.rs`). 서재를 보일 때와 창으로 돌아올 때(30초에 한 번까지) 뒤 작업 하나가 한다. 책을 열거나 앱을 닫으면 그만둔다.
    - 먼저 등록한 폴더가 있는지만 본다. 모두 있으면 책은 보지 않고 끝난다. 폴더가 없으면 그 안의 책도 모두 없으므로 폴더만 보고 정한다.
    - "없음"이 아닌 오류거나 드라이브·공유의 맨 위가 없으면 빠졌거나 끊긴 것으로 보고 아무것도 하지 않는다. 모르는 오류도 같다.
    - 남아 있는 가장 가까운 위 폴더와 등록한 다른 폴더의 아래 2단계를 본다. 폴더 2,000개나 5초에서 멈춘다. 멈췄으면 후보가 더 있을 수 있어 알리지 않는다.
    - 책 20권까지 상대 경로, 크기, 수정 시각을 견줘 80%를 넘게 맞는 폴더가 하나뿐일 때만 그 폴더로 본다. 책이 3권 미만이면 모두 맞아야 한다. 이미 등록한 폴더가 후보면 같은 드라이브이고 그 묶음의 책도 거기 있을 때만 받는다.
    - [폴더 다시 찾기]로 사용자가 고른 폴더는 이미 등록한 것이어도 받고 책만 견준다. 적기 직전에도 같다. 맞는 책이 모자라면 파일 이름으로만 잇고 몇 권을 이었는지 알린다.
    - 하위 폴더도 함께 사라졌으면 맨 위 폴더 하나만 묻는다. 위아래는 등록한 경로로 가린다. [유지]로 남은 폴더는 `parent_id`가 실제 자리와 다르다.
  - 새 자리 적기(`store/books/moved.rs`). 적기 직전에 폴더를 다시 견주고, 트랜잭션 하나로 그 아래의 책과 폴더의 경로를 모두 바꾼다. 이름을 맞바꾼 폴더가 `UNIQUE`에 걸리지 않게 먼저 비우고 쓴다. 크기와 수정 시각은 그대로 두어, 내용이 다르면 열 때 5.2절의 흐름이 알아챈다.
    - [변경]은 이름과 자리도 새 폴더를 따른다. [유지]는 경로만 바꾸고 `kept`를 적는다. 사용자가 넣거나 뺀 책의 자리는 어느 쪽이든 그대로다.
    - 새 자리의 폴더나 책이 이미 서재에 있으면 하나로 합친다. 책은 다시 찾기와 같은 규칙이고, 둘 다 열어 본 책이면 둘 다 남긴다. 사용자가 넣거나 뺀 책을 지우면 그 자리를 남는 책이 잇는다. 둘 다 사용자가 정했으면 남는 책의 것이다.
    - 겹친 책은 같은 파일일 때만 합친다. 옮긴 책을 읽었으면 새 자리의 파일을 끝까지 읽어 전체 해시가 그 책의 파일 ID와 같아야 한다. 다른 글과 합치면 그 글을 여는 책이 서재에서 사라진다. 새 자리의 책은 연 적이 없어 견줄 해시가 저장소에 없으므로 이 파일만 읽는다. 저장소를 잠그지 않고 읽고, 그 책이 적힌 뒤에 파일이 바뀌었거나 읽지 못하면 다른 파일로 본다.
    - 옮긴 책을 읽은 적이 없으면 해시가 없어 크기와 수정 시각이 모두 같아야 합친다. 이때는 틀려도 새 자리의 글을 여는 책이 남고, 옮긴 책은 그 폴더를 추가하면 돌아온다.
    - 합치지 않으면 두 책이 모두 남고 옮긴 책은 "파일 없음"이 된다. 파일 이름으로 이었다고 알리는 권수에서도 뺀다. 이을 책이 하나도 없으면 `folder_without_books`다.
- 제목과 작가의 처음 값(LIB-06): `moon-library`의 `file_name::title_and_author`가 파일 이름에서 뽑는다. `[작가] 제목`, `제목 - 작가`, `제목 @작가`만 나눈다. 작가인지 분명하지 않으면 이름 전체를 제목으로 둔다. 잘못 나누면 상·하권의 제목이 같아지지만, 나누지 않으면 잃는 것이 없고 책 정보에서 고칠 수 있다. 책을 넣는 명령은 모두 이 함수를 쓴다.
  - `[X] 제목`과 `제목 - X`의 X 자리에는 권·회차·부속편·갈래·상태·연재처·시기도 온다. 그런 낱말을 모두 적어 둘 수 없으므로 X가 사람 이름처럼 생겼을 때만 나눈다. 흔한 성으로 시작하는 한글 세 글자이고, 권·화·편·판·물처럼 단위나 갈래를 나타내는 글자로 끝나지 않아야 한다. `상권`, `에필로그`, `로판`, `SF`는 여기서 걸러진다. 두 글자나 네 글자 필명, 영문 이름도 나누지 않는다.
  - `제목 @작가`의 `@`는 작가라는 표시라 모양을 보지 않는다. 글자, 빈칸, 마침표로 된 20자까지 받는다.
  - 어느 쪽이든 `완결`, `외전`, `이세계`, `문피아`, `유년기`처럼 작가가 아닌 말이 들어 있으면 나누지 않는다.
  - 나눈 뒤 제목에 번호와 단위(`001`, `제2권`)만 남으면 나누지 않는다.
  - 견줄 때만 NFC로 맞춘다. 제목과 작가는 파일 이름의 글자 그대로 둔다.
  - 알려진 한계: `[고양이] 제목`처럼 성으로 시작하는 세 글자 낱말은 작가로 본다. 연재처와 시기를 나타내는 말도 목록에 있는 것만 거른다. `기`, `사`, `용`은 사람 이름의 끝에도 쓰여 끝 글자로 거르지 않는다(#121).
- 책을 서재에서 뺄 때(LIB-07) "읽기 기록도 지우기"를 고르면 `book`과 딸린 줄(경로, 위치, 북마크)을 지운다. 고르지 않으면 `removed_at`만 적어 서재에서 숨긴다. 같은 파일을 다시 넣으면(같은 경로, 처음 열어 파일 ID가 같음, 또는 열 때 보조 해시로 그 책을 고름. 5.2절) 숨김을 풀고 기록을 그대로 쓴다.

### 6.3 설정

- 설정은 Rust `Settings` 구조체 하나가 정의한다. 필드마다 `#[serde(default)]`로 기본값을 둔다. `setting` 표에는 바꾼 값만 키별 JSON으로 저장한다.
- 그래서 설정 항목을 더하거나 빼도 마이그레이션이 필요 없다. 모르는 키는 무시하고, 값이 잘못됐으면 기본값을 쓰고 로그에 코드만 남긴다. `moon-library`는 잘못된 키 이름을 돌려주고 로그는 `src-tauri`가 남긴다.
- 웹뷰는 `settings_get`으로 기본값이 채워진 전체를 받는다. 기본값은 Rust 한 곳에만 있다(TYPO-05 "기본값으로 되돌리기"는 키를 지우는 것이다). 기본값과 같은 값을 골라도 키를 지운다.
- 값의 범위(DESIGN.md 4.2절)는 Rust가 확인한다. `typo.font`가 목록에 없는 글꼴을 가리켜도 잘못된 값이다.
- `keys.custom`은 사용자가 바꾼 단축키다(KEY-04, #227). 바꾼 동작만 담은 `{"bookmark": ["Ctrl+D"], "mode": []}` 모양이고, 빈 배열은 키를 모두 뺀 것이다. 앞의 규칙의 예외로, Rust는 모양과 크기(동작 100개, 동작마다 키 8개, 이름과 키는 40자)만 본다. 어떤 동작과 키가 되는지는 키 지도가 있는 웹뷰(`src/lib/keys/key-map.ts`)가 판단한다. 동작을 더할 때마다 Rust와 IPC 타입까지 고치지 않으려는 것이다. 웹뷰는 이렇게 합친다.
  1. 바꾼 동작의 키를 먼저 둔다. 모르는 동작은 무시하고 쓸 수 없는 키는 뺀다. 그래서 남은 키가 없으면 기본 키다. 두 동작에 같은 키가 있으면 키 지도에서 앞에 있는 동작이 갖는다.
  2. 나머지 동작은 기본 키에서 이미 쓰인 것을 뺀다. 새 버전이 더한 기본 키가 사용자가 고른 키를 빼앗지 않는다.
  3. 꼭 필요한 동작(다음 쪽, 이전 쪽, 도구 막대, 파일 위로, 아래로)에 키가 하나도 없으면 기본 키를 가져간 동작에서 돌려받는다.
- 다른 키를 바꿀 때 `keys.custom`의 모르는 동작은 지우지 않는다. 더 새 버전에서 고른 키일 수 있다(`src/lib/state/keys.svelte.ts`).
- 웹뷰는 바꾼 값을 화면에 바로 얹고, 저장은 앞의 응답이 온 뒤에 차례로 보낸다. 응답을 기다리는 값은 계속 얹어 두므로 이어서 바꾸는 동안 옛 값이 보이지 않는다. 저장하지 못한 값만 되돌린다.
- `keys.custom`은 값 하나에 모든 동작의 키가 들어 있다. 미리 만들어 둔 값을 차례로 보내면 저장하지 못한 앞의 키가 뒤의 저장에 실린다(#268). 그래서 키를 바꿀 때는 값이 아니라 할 일(넣기, 빼기, 바꾸기, 되돌리기)을 줄 세우고, 보낼 차례에 저장된 키에서 새 값을 만든다(`src/lib/keys/change-keys.ts`의 `redo`). 뺄 키가 없거나, 묻지 않은 동작의 키를 빼앗거나, 꼭 필요한 동작의 키가 비거나, 키가 여덟 개를 넘으면 보내지 않고 알린다.
- 주요 키: `reader.mode`, `reader.columns`(auto·1·2), `reader.turn_animation`(기본값 끔), `typo.font`, `typo.size`, `typo.line_height`, `typo.paragraph_spacing`, `typo.margin`, `typo.max_line`, `typo.align`, `typo.indent`, `theme.name`, `theme.custom`, `theme.follow_os`, `theme.light_pair`, `theme.dark_pair`, `library.sort`, `library.view`(`groups`·`all`. 기본값 `groups`, #228), `library.details`(고른 책의 정보를 넓은 창에 둘지. 기본값 켬), `update.enabled`, `keys.custom`, `window.state`. `window.state`는 사용자가 고르는 설정이 아니다. `settings_get`에 나오지 않고 `settings_set`으로 바꿀 수 없다(6.6절).

### 6.4 마이그레이션 규칙

결정(`library.db`)
1. 마이그레이션은 `crates/moon-library/migrations/NNNN_설명.sql`이다. `include_str!`로 넣고 rusqlite_migration이 `PRAGMA user_version`으로 판을 센다([tech-stack §6]).
2. **머지된 마이그레이션 파일은 고치지 않는다.** 바꿀 것이 있으면 새 번호를 더한다. 예외: 첫 릴리스 전에 #28과 #119에서 `0001_init.sql`을 고쳤다(6.2절 `AUTOINCREMENT`). 그 전에 만든 개발용 `library.db`도 그대로 열리지만, 고친 것은 반영되지 않는다.
3. 되돌리는 마이그레이션(down)은 두지 않는다. 되돌리기는 사본으로 한다.
4. 적용 전에 SQLite 온라인 백업 API(`rusqlite::backup`)로 `backups/library-before-v{N}-{날짜}.db`를 만든다. N은 올라갈 판이다. 방금 만든 빈 DB는 사본을 만들지 않는다. 적용은 트랜잭션 하나로 한다. 실패하면 이전 상태로 되돌리고 `db_migration_failed`를 알린다(DATA-03).
   - 보통은 트랜잭션이 되돌린다. 중간에 커밋된 것이 있을 때만 사본으로 되돌리고, 그것도 실패하면 `db_restore_failed`를 알린다.
   - 마이그레이션 SQL에 `BEGIN`, `COMMIT` 같은 트랜잭션 명령을 쓰지 않는다. 시험 `migrations_do_not_control_transactions`가 막는다.
   - 같은 날 다시 올리면 그날 첫 사본은 그대로 두고 `library-before-v{N}-{날짜}-2.db`에 만든다. 세 번째부터는 `-2`에 덮어쓴다.
5. DB의 `user_version`이 앱이 아는 것보다 크면(앱을 낮춘 경우) 열지 않고 `db_newer`를 알린다. 파일은 건드리지 않는다.
6. 시작할 때 `PRAGMA quick_check`를 돈다. 실패하면 `db_corrupt`를 알리고 "데이터 폴더 열기"를 보인다. 자동으로 덮어쓰지 않는다.
   - 다음도 `db_corrupt`로 보고 파일을 그대로 둔다. 새 DB로 열면 빈 DB의 하루 사본이 좋은 사본을 밀어낸다.
     - `library.db`가 1~99바이트다(SQLite 머리말은 100바이트).
     - `library.db`가 없거나 0바이트인데 앱이 만든 사본이나 내용이 있는 `library.db-wal`이 있다.
     - `library.db`에 표가 하나도 없는데 앱이 만든 사본이 있다.
   - 사본도 WAL도 없으면 첫 실행으로 보고 새로 만든다. 첫 실행이 파일을 만들다 꺼진 경우도 여기에 든다.
   - 첫 스키마를 적용하면 바로 `wal_checkpoint(TRUNCATE)`로 `library.db`에 옮긴다. WAL에만 두면 전원이 끊겨 WAL을 잃었을 때 빈 DB와 하루 사본이 남아 다음 실행이 `db_corrupt`로 막힌다.
7. 마이그레이션 사본은 최근 3개만 남긴다. `-2` 사본도 하나로 센다.
8. 적용하는 동안 `foreign_keys`를 끈다. 켜 두면 표를 다시 만드는 마이그레이션의 `DROP TABLE`이 딸린 줄(위치, 북마크)까지 지운다. 대신 마이그레이션마다 `foreign_key_check`를 돌고, 어긋나면 실패로 본다.

### 6.5 CI에서 스키마 변경 잡기

`moon-library`의 Rust 시험으로 잡는다. `npm run check`와 CI에서 모두 돈다.

| 시험 | 하는 일 | 잡는 것 |
|---|---|---|
| `migrations_validate` | rusqlite_migration의 `validate()`로 빈 DB에 모든 마이그레이션을 적용한다 | SQL 문법 오류, 순서 오류 |
| `schema_snapshot` | 적용 뒤 `sqlite_schema`를 정렬해 `migrations/schema.sql`과 비교한다. 다르면 실패하고 새 스냅숏을 출력한다 | 스키마가 바뀐 것을 PR diff에 드러낸다. 리뷰어는 `schema.sql` diff만 보면 된다 |
| `migrations_frozen` | `migrations/LOCK`(파일 이름과 BLAKE3 해시 목록)과 실제 파일을 비교한다. 목록에 있는 파일의 해시가 다르면 실패한다. 새 파일은 목록에 더해야 통과한다 | 규칙 2(머지된 파일 고치기) |
| `released_library_*` | 릴리스한 판마다 그 판의 앱이 만든 시험 DB(지어낸 책·위치·북마크 몇 줄)를 `tests/fixtures/db/`에 두고, 지금 앱으로 연 뒤 값이 남았는지 본다. 판 1은 `open/tests/finished.rs`, 판 2는 `open/tests/released.rs`에 있다 | 데이터를 잃는 마이그레이션 |

시험 DB는 `library-v<판>.db`다. 만드는 규칙과 방법은 [testing.md](testing.md) "릴리스한 서재 DB"에 있다.

`cache.db`는 `meta`의 판 번호와 `RULES_VERSION`만 시험한다.

### 6.6 데이터 폴더와 백업

결정: 데이터 폴더는 Tauri `app_local_data_dir()`, 곧 `%LOCALAPPDATA%\io.github.zzunsik.moonpage\` 하나다(DATA-04: v1은 위치를 바꾸지 않는다).

```
%LOCALAPPDATA%\io.github.zzunsik.moonpage\
  library.db (+ -wal, -shm)
  cache.db
  running           실행 표시 파일. 정상 종료 때 지운다(8.3절)
  fonts\            사용자 글꼴 사본(TYPO-03)
  logs\             moon-page.log, moon-page.1.log …(7.6절)
  backups\          마이그레이션 사본(6.4절), 하루 사본(library-daily-<날짜>.db, 12.5)
  EBWebView\        WebView2 사용자 데이터(Tauri 기본 위치)
```

- 개발 빌드는 환경 변수 `MOON_PAGE_DATA_DIR`이 있으면 그 폴더를 데이터 폴더로 쓴다. 연기 시험이 실제 데이터를 건드리지 않게 한다. 릴리스 빌드는 이 변수를 보지 않는다.
- 정상 종료 때 저장소를 닫아 WAL을 `library.db`에 합친다. 뒤 작업이 끝난 뒤에 닫으면 `-wal`과 `-shm`이 남지 않는다. 저장소를 여는 중이나 하루 사본을 만드는 중에 끝내면 그 작업의 연결이 남아 `-wal`, `-shm`과 쓰다 만 사본의 `.tmp`가 남을 수 있다. 잃는 기록은 없다. 다음 실행이 이어받아 합치고 `.tmp`를 지운다(#70).
- 로밍 폴더(`%APPDATA%`)가 아니라 로컬을 고른 이유: 도메인 환경의 로밍 프로필 동기화가 열려 있는 SQLite 파일을 복사하면 깨질 수 있다. 장 색인 캐시와 WebView2 데이터도 기기마다 다시 만들면 되는 것이다. 모두 한 폴더에 두면 "데이터 폴더 열기"(DATA-06) 하나로 사용자가 전부 볼 수 있다.
- 창 상태(APP-05)는 `tauri-plugin-window-state`를 쓰지 않고 `setting`의 `window.state`에 직접 저장한다. 플러그인은 설정 폴더(`%APPDATA%`)에 따로 파일을 만든다(확인 필요). 데이터를 한 폴더에 모으려고 직접 한다. 저장한 위치가 지금 연결된 모니터 밖이면 주 모니터 가운데로 옮긴다.
  - 값은 `{ x, y, width, height, maximized }`다. 자리는 테두리를 포함한 창의 왼쪽 위(실제 픽셀)이고, 크기는 테두리를 빼고 화면 배율로 나눈 값이라 배율이 바뀌어도 보이는 크기가 같다. 최대화한 창은 최대화하기 전의 자리와 크기를 함께 둔다. 최소화와 전체 화면은 저장하지 않고 그 앞의 창을 남긴다.
  - 제목 표시줄을 마우스로 잡을 수 있으면 조금 벗어난 창도 옮기지 않는다. 잡을 수 없으면 가장 많이 겹친 모니터 안으로 옮긴다. 작업 영역보다 크면 줄이되 가장 작은 창(800×600)보다 작아지지는 않는다.
  - 창은 숨긴 채로 만들고(`tauri.conf.json`의 `visible: false`), 저장소에서 읽은 자리와 크기로 맞춘 뒤 보인다. 저장소를 여는 일은 창을 만들기 전에 시작하므로 보통 기다릴 것이 없다. 0.5초 안에 읽지 못하면(스키마 올리기, 손상 등) 기본 크기로 보이고, 보인 뒤에는 바꾸지 않는다.
  - 창 상태와 함께 테마 설정을 읽어, 보이기 전에 창과 웹뷰의 바탕색을 고른 테마의 `--bg`로 칠한다(#135). 칠하지 않으면 웹뷰가 첫 화면을 그릴 때까지 흰색이 보인다. 설정을 읽지 못했거나 0.5초를 넘기면 저장한 적 없는 설정처럼 OS의 밝기를 따른 색이다. 창은 화면이 그려지기를 기다리지 않으므로, 웹뷰나 화면 코드가 실패해도 뜬다.
  - 화면은 저장된 테마를 받은 뒤에 붙인다. 그때까지는 바탕을 비워 이 색을 보인다. 0.5초 안에 받지 못하면 OS를 따르는 테마로 붙이고, 늦게 받으면 그때 바꾼다. 색과 고르는 규칙이 Rust(`backdrop.rs`)와 화면(`theme.ts`, `tokens.css`)에 있어, `tests/fixtures/backdrops.json`을 양쪽 시험이 함께 읽는다.
  - 창을 보일 때 웹뷰는 창 옆(보이지 않는 자리)에 둔다. 화면이 테마를 입힌 첫 내용을 그리고 `window_show_page`로 알리면 제자리로 옮긴다. 2초 안에 알리지 못해도 옮긴다. 알림이 창을 보이기보다 먼저 왔으면 비켜 두지 않는다(#76). WebView2가 칠한 색이 아닌 색을 내기 때문이다. OS가 어둡게면 화면을 불러오기 전의 빈 문서가 `#121212`이고, 어두운 `color-scheme`을 입히는 순간에도 `#121212`가 한 번 나온다. 숨겨 두면 그리기를 멈췄다가 보이는 순간에 또 번쩍인다(CI의 Windows에서 잼).
  - 창이 바뀌고 0.3초 동안 가만히 있으면 저장하고, 끝날 때 바뀐 것이 있으면 읽던 위치를 쓴 뒤에 한 번 더 저장한다. 읽던 위치를 쓰지 못했으면 이때의 저장은 건너뛴다. 다른 프로그램이 DB를 잠그고 있으면 쓸 때마다 5초씩 기다려 끄는 시간만 길어진다(#76). 바꾸지 않았으면 쓰지 않는다. 모니터를 잠시 뺀 채로 켰다 꺼도 전에 저장한 자리가 남는다.
  - 값이 깨졌으면 기본 크기로 뜨고 로그에 키 이름만 남긴다.
- 수동 백업: 사용자는 앱을 닫고 폴더를 복사하면 된다(DATA-06). 앱이 켜져 있어도 `library.db`만 복사하면 WAL 때문에 최근 기록이 빠질 수 있다. 설정 화면의 "데이터 폴더 열기" 옆에 "앱을 닫고 복사하세요"를 적는다.
- 자동 백업: 결정(소유자, 2026-12-16): [12.5](#125-db-auto-backup--db-자동-백업) B. 앱을 켠 날 처음 한 번, SQLite 백업 API(`rusqlite::backup`)로 `backups/library-daily-<날짜>.db`를 만들고 최근 3개만 남긴다. 백업 API라 앱이 켜져 있어도 일관된 사본이다. `cache.db`는 복사하지 않는다. 마이그레이션 사본(6.4절 규칙 7)과는 따로 센다. 되돌리기 화면은 v1에 두지 않고, `db_corrupt` 문구(3.5절)처럼 "데이터 폴더 열기"로 안내한다. DATA-07에 반영했다.
  - 하루 사본은 `quick_check`(6.4절 규칙 6)를 통과한 뒤에만 만든다. 깨진 DB의 사본이 좋은 사본을 밀어내지 않게 하려는 것이다.
  - 정리할 때 오늘보다 뒤 날짜인 사본부터 지운다. PC 시계가 앞서 있을 때 만든 사본이 새 사본의 자리를 차지하지 않게 한다. 방금 만든 사본은 늘 남긴다. 마이그레이션 사본도 같다.
  - 쓰는 동안의 이름은 `.tmp`다. 실패하면 지우고, 꺼져서 남은 것은 다음 사본을 만들 때 지운다.
  - 첫 화면과 서재 표시(NF-PERF-11)를 막지 않게 뒤 작업으로 돈다(2.5절).
  - 마이그레이션하는 날에는 그날의 하루 사본을 마이그레이션 **전에** 만든다(#26, 2026-12-23). 이때만 뒤 작업이 아니라 DB를 여는 중에 만든다. 마이그레이션 전 사본(6.4절 규칙 4)은 따로 둔다. 그날 하루 사본이 이미 있으면 다시 만들지 않는다.
- 사본을 손으로 되돌릴 때는 앱을 닫고 `library.db`를 바꾼 뒤 `library.db-wal`과 `library.db-shm`을 지운다. 비정상 종료로 WAL이 남아 있으면 되돌린 파일에 옛 내용이 얹힐 수 있다. 사본을 버리고 빈 서재로 시작하려면 `library.db`, `library.db-wal`, `library.db-shm`과 `backups` 폴더를 함께 다른 곳으로 옮긴다.

## 7. 보안과 개인정보

### 7.1 경계

| 영역 | 믿는 정도 | 들어오는 것 | 지키는 방법 | ID |
|---|---|---|---|---|
| 원본 TXT 내용 | 믿지 않음(남이 만든 파일) | 바이트 | Rust가 디코드한다. 웹뷰에는 문자열로만 넘기고 텍스트 노드로만 넣는다. `{@html}` 금지. 정규식은 `regex` 크레이트(선형 시간)만 쓴다 | NF-SEC-06 |
| 웹뷰(Svelte) | 낮음. 뚫렸다고 가정하고 설계한다 | 사용자 입력, IPC 응답 | CSP(원격 출처 없음), 허용한 명령만, 경로 인자 없음, 외부 링크는 고정 목록 | NF-SEC-05·06·09 |
| IPC 경계 | 검사 지점 | 명령 인자 | 번호(`BookId` 등)는 DB에 있는지 보고, 문자열은 길이 상한(제목 500자, 검색어 1,000자. 결정(소유자, 2026-12-16), [12.6](#126-user-visible-limits--사용자에게-보이는-상한)). 넘어온 값은 `input_too_long`으로 거절한다. 칸은 `maxlength`로 막지 않는다(3.5절). 열거형은 serde가 거절 | NF-SEC-05 |
| Rust(`moon-library`, `src-tauri`) | 높음 | — | 원본은 읽기 전용으로만 연다. 쓰기는 데이터 폴더 안에서만 | NF-SEC-04 |
| 파일 시스템 | — | — | 원본: 읽기만, 원본 옆에 파일을 만들지 않음. 데이터 폴더: 읽기·쓰기 | NF-SEC-04·05, MARK-03 |
| 사용자 글꼴 | 믿지 않음 | ttf·otf 바이트 | Rust에서 `ttf-parser`로 해석해 보고 실패하면 거절, 크기 상한 50MB(넘으면 `font_too_large`. 결정(소유자, 2026-12-16), [12.6](#126-user-visible-limits--사용자에게-보이는-상한)). 웹뷰는 `FontFace`로 불러 실패를 잡는다. 실패하면 기본 글꼴로 보이고 띠로 알린다. 불러오는 중에 실패한 글꼴은 목록에 두지 않는다 | TYPO-03, NF-SEC-08 |
| 네트워크 | — | 업데이트 응답 | 한 곳만, Rust에서만, 응답은 버전 문자열만 쓴다 | NF-SEC-01·02 |
| 로그·보고서 | 사용자 밖으로 나갈 수 있음 | — | 경로·제목·본문을 남기지 않는다 | NF-SEC-07, APP-03 |

### 7.2 capabilities

결정
- `src-tauri/capabilities/default.json`은 `main` 창에 **앱 명령만** 명령마다 허용한다(`allow-<명령>`)([Tauri capabilities]). #18처럼 `core:default`를 포함한 core 권한과 플러그인 권한을 하나도 넣지 않는다.
- 플러그인은 Rust 쪽 API로만 쓴다. 웹뷰가 플러그인 명령을 부를 수 없으니 capabilities에 플러그인 권한이 필요 없다.
- `withGlobalTauri: false`, 에셋 프로토콜(`assetProtocol`) 끔.
- 창 조작(전체 화면 READ-09)은 `core:window` 권한을 주는 대신 앱 명령 `window_set_fullscreen`으로 한다. 전체 화면인지는 웹뷰가 기억하고 저장하지 않는다. 웹뷰가 화면을 새로 불러오면 잊으므로, 그때 Rust가 보통 창으로 되돌린다. 창 상태를 기억하는 기능(APP-05, 6.6절)도 전체 화면은 저장하지 않는다. 창 상태는 Rust만 다루므로 새 권한이 없다.

| 플러그인 | 버전·라이선스 | 쓰는 곳 | 웹뷰 권한 |
|---|---|---|---|
| `tauri-plugin-dialog` | 2.9.0 / Apache-2.0 OR MIT | 파일·폴더·글꼴 고르기(Rust 쪽) | 없음 |
| `tauri-plugin-single-instance` | 2.5.5 / Apache-2.0 OR MIT | 앱이 떠 있을 때 연결 프로그램으로 연 파일을 넘김(OPEN-05) | 없음(웹뷰 API가 없는 플러그인) |
| `tauri-plugin-opener` | 2.7.3 / Apache-2.0 OR MIT | 고정 주소를 시스템 브라우저로, 데이터 폴더를 탐색기로 | 없음 |
| `tauri-plugin-clipboard-manager` | 2.5.0 / Apache-2.0 OR MIT | 문제 보고서 복사(APP-03) | 없음 |

- 쓰지 않는 플러그인: `fs`(경로를 웹뷰에 열지 않으므로), `sql`(tech-stack 6장에서 버림), `store`, `http`(업데이트 확인은 Rust 클라이언트), `window-state`(6.6절), `log`(7.6절, 직접 쓴다), `updater`(APP-02: 설치는 이후).
- 확인함(#22): Tauri `Channel`은 core 권한 없이 동작한다. 큰 응답을 가져가는 내부 명령은 권한 검사에서 빠져 있다. 근거와 확인한 범위는 [13장](#13-확인하지-못한-것)에 있다.

### 7.3 CSP

결정: #18의 값을 유지한다([Tauri CSP]). 원격 출처(`http:`, `https:`)를 하나도 허용하지 않는다(NF-SEC-06).

| 지시어 | 배포 값(#18) | 이 설계에서 |
|---|---|---|
| `default-src` | `'self'` | 그대로 |
| `script-src` | `'self'` | 그대로. 본문은 스크립트가 아니다 |
| `style-src` | `'self'` | 그대로. 타이포 설정은 CSS 변수를 CSSOM(`style.setProperty`)으로 바꾼다. Svelte 5의 `style:` 지시어(#11), 값이 바뀌는 `style` 속성, 전환 효과(#23)는 이 CSP에서 막히지 않는다. 값이 고정된 `style="…"`은 위반으로 기록되므로 쓰지 않는다(13장) |
| `img-src` | `'self' data:` | 그대로. 표지는 이미지가 아니다 |
| `font-src` | `'self'` | 그대로. 마루 부리는 앱 자원(`'self'`). 사용자 글꼴은 `font_bytes`로 받은 `ArrayBuffer`를 `new FontFace(name, buffer)`로 넣는다. URL을 불러오지 않으므로 `blob:`·`data:`나 에셋 프로토콜을 열 필요가 없다(#23에서 확인함, 13장) |
| `connect-src` | `ipc: http://ipc.localhost` | 그대로. 업데이트 확인은 Rust가 하므로 웹뷰에 `https://api.github.com`을 열지 않는다 |
| `object-src`, `base-uri`, `form-action`, `frame-ancestors` | `'none'` | 그대로 |

- 화면 시험(Playwright)은 `vite preview`에 배포 CSP 헤더를 붙여 돌리고, `securitypolicyviolation` 이벤트가 하나라도 나면 실패하게 한다. 개발 서버의 `devCsp`는 `'unsafe-inline'`을 허용해 위반을 가리기 때문이다.
- EPUB(이후, OPEN-14)을 넣을 때: 본문을 `sandbox` iframe에 넣고 스크립트를 막는 방법은 [formats §8.3]에 정리돼 있다. 그때 `frame-src`와 iframe용 CSP를 따로 정한다. v1에는 iframe이 없다.

### 7.4 파일 접근

NF-SEC-05의 "사용자가 고른 파일(·폴더)과 앱 데이터 폴더로 제한"을 권한 설정이 아니라 **명령의 모양**으로 지킨다.

- 경로가 Rust에 들어오는 길은 넷뿐이다: Rust가 띄운 대화상자, 창 끌어다 놓기 이벤트, 명령줄 인자(첫 실행), 단일 인스턴스 콜백(이미 떠 있을 때). 모두 사용자가 직접 고른 파일·폴더다.
- 네 길은 `src-tauri/src/files.rs`의 대기열 하나로 모인다. 웹뷰가 `app_subscribe`를 부르기 전에 온 파일은 기다렸다가 온 차례대로 처리한다. 앱이 뜨는 중에 연 파일도 잃지 않는다.
- 넣기 전에 `moon-library`의 `intake`가 앞부분을 읽어 본다. 없는 파일, 빈 파일, 텍스트가 아닌 파일, 폴더는 넣지 않는다. 확장자는 보지 않는다. 잠겼거나 권한이 없는 파일은 넣는다. `reader_open`이 까닭을 알리고, 사용자가 풀고 나서 [다시 시도]로 열 수 있다.
- 명령줄 인자는 절대 경로면 없는 파일이어도 받아 `file_not_found`로 알리고, 상대 경로면 파일이 있을 때만 받는다. 웹뷰나 시험 도구가 넘기는 다른 인자를 파일로 잘못 알지 않기 위해서다.
- `tauri.conf.json`에 `fileAssociations`를 적지 않는다. 적으면 설치기가 `.txt`의 기본 앱을 바꾼다(OPEN-05). "연결 프로그램" 목록에만 넣는 등록은 설치기 훅(`src-tauri/windows/hooks.nsh`)이 한다([release.md](release.md)).
- 그 경로는 `book_path`에 들어가고, 그 뒤로는 `BookId`로만 다룬다. 웹뷰는 경로를 보내지 못한다.
- 폴더 추가는 고른 폴더 아래의 `.txt`만 본다. 결정(소유자, 2026-12-16), [12.6](#126-user-visible-limits--사용자에게-보이는-상한): 바로 가기(심볼릭 링크, 정션)는 따라가지 않는다. 깊이 상한은 8단계, 파일 수 상한은 한 번에 10,000개다(넘으면 거기까지 넣고 `FolderResult.limit_reached`로 알린다, 3.3절).
  - 깊이는 고른 폴더 바로 아래가 1단계다. 10,000개는 새로 넣은 책으로 센다(#36). 이미 있는 책까지 세면 큰 폴더를 다시 추가해도 나머지를 넣을 수 없다. 얕은 폴더부터, 한 폴더에서는 이름 차례로 넣는다.
  - 파일을 열지 않고 경로, 크기, 수정 시각만 적는다. 텍스트인지는 책으로 열 때 안다. 내용을 읽으면 클라우드에만 있는 파일을 모두 내려받게 된다. 빈 파일, 읽을 수 없는 폴더, 훑는 중에 사라진 파일은 건너뛰고 `skipped_unreadable`로 센다. 링크는 세지 않는다.
  - 숨김 폴더에는 들어가지 않고 숨김 파일은 넣지 않는다. 어느 수에도 세지 않는다. 드라이브 루트를 고르면 휴지통에 있는 `.txt`까지 책이 되기 때문이다. `$RECYCLE.BIN`, `System Volume Information`, Windows의 숨김 속성이 붙은 것을 숨김으로 본다. 점으로 시작하는 이름은 Windows가 아닌 OS에서만 숨김이다. Windows에서는 점이 숨김 표시가 아니고 탐색기에도 보인다. 시스템 속성만 있는 폴더에는 들어간다. 아이콘을 바꾼 보통 폴더에도 붙는 속성이다. 사용자가 고른 폴더 자신은 숨김이어도 훑는다.
  - 파일 100개마다 트랜잭션 하나로 넣는다. 그사이에는 저장소를 잠그지 않아 책 열기와 위치 저장이 기다리지 않는다.
  - 다 훑으면 폴더를 묶음으로 등록한다(6.2절). 폴더의 경로는 DB에만 있고 웹뷰와 로그로 보내지 않는다. 웹뷰는 번호와 폴더 이름만 받는다.
  - 이미 있는 책의 주 경로는 바꾸지 않는다. 사용자가 그 파일을 고른 것이 아니다.
- 예외: 등록한 폴더가 사라졌을 때 가까운 폴더의 이름, 크기, 수정 시각만 본다(6.2절). 사용자가 고르지 않은 폴더를 보는 것은 이때뿐이다. 파일을 열지 않고, 숨김 폴더와 링크에 들어가지 않는다. 찾은 경로는 Rust의 메모리와 DB에만 있고, 로그에는 폴더 이름도 남기지 않는다. 웹뷰가 돌려준 번호는 Rust가 매긴 것인지 다시 확인한다.
- 원본은 `File::open`(읽기 전용)으로만 연다. 원본 경로에 쓰기·만들기·이름 바꾸기를 하는 코드가 없어야 한다. `moon-library`의 시험이 열기·색인·검색 흐름 뒤 시험 파일의 바이트와 수정 시각이 그대로인지 본다(NF-SEC-04, NF-TEST-01과 같은 검사).

### 7.5 네트워크

| 곳 | 주소 | 누가 | 언제 | 보내는 것 | 끄는 법 |
|---|---|---|---|---|---|
| 업데이트 확인 | `https://api.github.com/repos/zzunsik/moon-page/releases/latest` | Rust(`src-tauri/src/update.rs`, `ureq` 3.6.0, MIT OR Apache-2.0, rustls) | 시작 후 마지막 확인이 24시간 넘었을 때 한 번, 또는 "지금 확인" | `GET`, `User-Agent: moon-page/<버전>`(GitHub API가 요구), 그 밖의 식별 정보 없음. 제한 시간 10초. 다른 주소로 넘기는 응답은 따라가지 않는다. 시작할 때 한 확인은 실패해도 조용히 넘어가고 종류만 로그 | 설정의 업데이트 확인 끄기(첫 실행 때 묻고 기본은 켬) |
| 시스템 브라우저로 여는 주소 | 릴리스 페이지, 새 이슈 쓰기 페이지, 저장소 | 사용자 브라우저 | 사용자가 누를 때 | 앱은 연결하지 않는다 | — |

- 첫 실행 질문에 답하기 전에는 요청하지 않는다. `settings_set`으로 `update.enabled`를 고르면 답한 것이고, `null`(기본값으로 되돌리기)은 답이 아니다. 기본값과 같은 설정은 저장하지 않으므로(6.3절) 답했는지는 `app_state`에 따로 둔다.
- 확인한 시각은 요청하기 전에 남긴다. 실패해도 그날은 다시 요청하지 않아, 앱을 여러 번 켜도 하루 한 번을 넘지 않는다. "지금 확인"과 첫 실행 질문의 [확인하기]는 간격을 보지 않는다.
- 릴리스가 없는 것(404)은 새 버전이 없는 것으로, 요청 제한(403·429)은 알 수 없는 것으로 본다. 둘 다 오류로 알리지 않는다. 시험판과 버전 모양이 아닌 태그는 알리지 않는다.
- 업데이트 확인이 꺼져 있으면 앱과 WebView2 모두 네트워크를 쓰지 않는다(NF-SEC-02). WebView2가 스스로 하는 연결은 `tauri.conf.json`의 `additionalBrowserArgs`로 끈다(아래 "WebView2가 스스로 하는 연결"). 이 인자는 Rust가 하는 업데이트 확인에는 닿지 않는다.

확인 방법(NF-SEC-02)

| 층 | 검사 | 언제 |
|---|---|---|
| 정적: CSP | `scripts/security-check.mjs`가 `tauri.conf.json`의 `app.security` 전체를 정한 값(7.3절)과 맞대 본다. 한 글자라도 다르거나 설정이 늘면 실패한다. `http:`·`https:`·`ws:` 출처는 둘뿐이다: `connect-src`의 `http://ipc.localhost`(Windows IPC, 7.3절·#18 값), `devCsp`의 `ws://localhost:1420`(개발 서버). `withGlobalTauri`, 창의 `url`, `build.frontendDist`, `build.devUrl`, 덮어쓰는 설정 파일도 본다 | `npm run check` |
| 정적: capabilities | 같은 스크립트가 허용 목록이 `build.rs`의 앱 명령 목록과 같고, `core:`·플러그인 권한이 없는지 본다 | `npm run check` |
| 정적: 코드 | Rust: `clippy.toml`의 `disallowed-methods`·`disallowed-types`로 `std::net`, `ureq`를 막고 `update.rs`에서만 `#[allow]`(다른 파일의 `#[allow]`와 `Cargo.toml`의 `[lints]`는 `scripts/security-check.mjs`가 잡는다). 웹: ESLint `no-restricted-globals`로 `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` 등을 `src/`에서 막는다. 규칙을 끄는 `eslint-disable`은 같은 스크립트가 잡는다 | `npm run check` |
| 정적: 의존성 | 같은 스크립트가 Windows 기준 `cargo tree --edges normal`에서 `ureq`를 의존하는 크레이트가 `moon-page` 하나인지 본다. 네트워크 크레이트(`reqwest`, `hyper` 등)가 들어오면 실패. Tauri는 모바일에서만 `reqwest`를 쓴다 | `npm run check` |
| 동적 | 실제 앱 연기 시험(`tests/smoke/scenario.test.mjs`)이 앱과 WebView2 프로세스의 연결을 기록한다. 업데이트 확인을 끈 실행은 책을 열고 닫기까지 0건이어야 한다. 컴퓨터 안의 연결도 앱이 만든 것이면 센다. 상대가 시험 도구(msedgedriver)인 것만 따로 센다. 켠 실행은 앱의 연결을 방화벽으로 막고, 443 포트로 나가려던 `moon-page.exe`의 시도만 있는지 본다. 기록 도구: 짧게 열렸다 닫힌 연결도 남는 Windows 필터링 플랫폼 연결 감사 로그(보안 로그 이벤트 5156·5157, `tests/smoke/connections.mjs`). `auditpol`로 켜며 관리자 권한이 필요하다. `Get-NetTCPConnection -OwningProcess` 반복 수집은 수집 사이의 짧은 연결을 놓칠 수 있어 쓰지 않는다 | PR과 develop 머지 뒤 CI |

#### WebView2가 스스로 하는 연결

2026-12-23에 `windows-latest` 러너(Windows Server 2025, WebView2 158.0.4370.61)에서 새 데이터 폴더로 앱을 60초씩 띄우고 연결 감사 로그와 WebView2의 넷로그(`--log-net-log`)로 쟀다([기록](https://github.com/zzunsik/moon-page/actions/runs/51209507796)).

| 연결 | 무엇인지 | `--disable-background-networking`만 | `--host-resolver-rules`만 |
|---|---|---|---|
| `config.edge.skype.com:443`과 그 주소를 찾는 DNS | Edge가 켜질 때 받는 설정과 실험 목록 | 없어짐 | 없어짐 |
| `::1:80` 2건 | 앱 화면의 주소 `tauri.localhost`로 미리 여는 연결. 화면은 Tauri가 바로 주므로 쓰이지 않는다 | 남음 | 없어짐 |

- `--host-resolver-rules="MAP * ^NOTFOUND, EXCLUDE localhost"`: 웹뷰 안에서는 어떤 이름도 주소로 바뀌지 않는다. `localhost`는 개발 서버 때문에 뺀다. `tauri.localhost`는 다른 이름이라 함께 막힌다. 앱 화면과 IPC는 연결하기 전에 Tauri가 가로채므로 그대로 된다.
- `--disable-background-networking`: 막힌 연결을 되풀이해 시도하지 않게 한다. 두 인자를 함께 쓰고 420초를 띄워도 연결이 0건이었다. 이 측정의 인자는 지금 값과 다르다. `--host-resolver-rules`에 `EXCLUDE localhost`가 없었고, `--disable-component-update`, `--disable-domain-reliability`, `--no-pings`가 더 있었다. 지금 값으로는 연기 시험이 앱을 띄워 두는 20초쯤만 쟀다.
- 꺼지는 보안 기능: SmartScreen. wry가 원래 끄고 있었고(`msSmartScreenProtection`) 이번에 새로 끄지 않았다. 인증서 폐기 목록 같은 브라우저 구성 요소도 웹뷰를 통해 새로 받지 못한다. 웹뷰는 앱에 묶은 화면만 열어(7.3절) 이것으로 지킬 원격 페이지가 없다. 원격 페이지를 열게 되면 다시 정한다. WebView2 런타임의 보안 업데이트는 Edge 업데이트 서비스가 따로 받으므로 그대로다.
- `additionalBrowserArgs`를 적으면 wry의 기본 인자가 빠지므로 `--disable-features=…`를 함께 적는다. 소리를 자동으로 트는 인자도 빠지는데 앱은 소리를 쓰지 않는다. 값은 `scripts/security-check.mjs`가 지킨다.
- Microsoft는 WebView2의 [브라우저 인자](https://learn.microsoft.com/microsoft-edge/webview2/concepts/webview-features-flags)를 배포한 앱에 권하지 않는다. 예고 없이 바뀔 수 있고, 여기 쓴 두 인자는 그 문서에 없다. 공식 정책(`ExperimentationAndConfigurationServiceControl`)은 관리자가 PC 전체에 거는 것이라 앱이 쓸 수 없다. 그래서 런타임이 바뀌어 연결이 되살아나는지 연기 시험이 CI마다 본다.

### 7.6 로그에서 가리기

결정: 로그에 **경로, 파일 이름, 책 제목·작가, 본문, 검색어** 를 남기지 않는다. 제목도 무엇을 읽는지 드러내므로 개인정보로 본다(NF-SEC-07).

- 로그 줄에는 시각, 수준, 모듈, 오류 코드, `BookId`(DB 번호), 크기, 걸린 시간, 인코딩 이름만 쓴다.
- 경로·제목·본문을 담는 값은 `moon_library::redact::Redacted<T>`로 감싼다. `Display`와 `Debug`가 `‹가림›`을 출력한다. 실수로 `{:?}`로 찍어도 내용이 나가지 않는다.
- 운영체제 오류(`io::Error`)는 `ErrorKind`만 남긴다. Windows 오류 문구에 경로가 들어갈 수 있기 때문이다.
- 시험: `moon-library` 통합 시험이 "표지 문자열"(예: `MARKER-PATH-…`)을 경로·파일 이름·본문·검색어에 넣고 열기·색인·검색·오류 흐름을 돈 뒤, 로그 출력에 그 문자열이 없는지 본다. `src-tauri/src/logging.rs`의 시험은 오류와 작업 패닉으로, `src-tauri/src/commands/reader.rs`의 시험은 열기·색인·검색·실패 흐름으로 본다.
- 패닉 메시지는 의존성이 만든 것일 수 있어 내용을 통제할 수 없다. 패닉 훅은 메시지에서 경로 모양(`X:\…`, `\\…`, `/…`)을 `‹경로›`로 바꾸고 500자에서 자른다(8.3절). 파일 이름에 빈칸이 들어갈 수 있어, 큰따옴표로 감싼 경로가 아니면 메시지 끝까지 가린다. 실수로 찍은 `io::Error`에도 듣게 모든 로그 메시지에 똑같이 한다.
- 의존성이 남기는 로그는 내용을 통제할 수 없어 기록하지 않는다. `moon_page_lib`, `moon_library`, `moon_text`의 로그만 쓴다.

### 7.7 웹뷰가 스스로 쓰는 단축키

결정(#211): `tauri.conf.json`의 `browserAcceleratorKeys`를 `false`로 두어 WebView2의 브라우저 단축키를 모두 끈다(`AreBrowserAcceleratorKeysEnabled`). 값은 `scripts/security-check.mjs`가 지키고, 실제로 듣지 않는지는 `tests/smoke/browser-keys.test.mjs`가 본다.

2026-12-28에 `windows-latest` 러너(WebView2 158)에서 디버그 빌드에 실제 키보드(`SendInput`)로 눌러 견줬다([기록](https://github.com/zzunsik/moon-page/actions/runs/52216376018)).

| 키 | 켜 두었을 때 | 껐을 때 |
|---|---|---|
| Ctrl+F, Ctrl+G, Ctrl+Shift+G, F3, Shift+F3 | 앱이 막지 않은 곳에서 웹뷰의 찾기 창이 열리고 초점을 가져간다 | 열리지 않는다 |
| Ctrl+P, Ctrl+Shift+P | 인쇄 창이 열린다 | 듣지 않는다 |
| F5, Ctrl+F5, Ctrl+R, Ctrl+Shift+R | 화면을 새로 불러온다. 읽던 책에서 서재로 돌아간다 | 듣지 않는다 |
| Ctrl+J | 빈 다운로드 창이 열린다 | 듣지 않는다 |
| F12, Ctrl+Shift+I, J, C(디버그 빌드) | 개발자 도구가 열린다 | 듣지 않는다. 서재의 오른쪽 단추 메뉴 "검사"로 연다 |
| Ctrl++, Ctrl+-, Ctrl+0 | 웹뷰를 확대하지 않는다(Tauri가 확대를 꺼 둔다) | 같다 |
| 키 지도의 키 전부 | 앱에 온다 | 같다 |
| Ctrl+A, C, X, V, Z, Y, Shift+Insert 등 편집하는 키 | 듣는다 | 같다 |

- 키를 하나씩 막는 방법도 찾기를 막는다. 그러나 막을 키를 앱이 모두 알아야 하고, 웹뷰가 새 키를 더하면 다시 열린다. 끄는 쪽은 설정 한 줄이라 되돌리기 쉽다.
- 꺼도 키는 페이지에 그대로 온다. 이 키들을 앱의 단축키로 쓸 수 있다. 사용자가 바꿀 수 있는 키 가운데 웹뷰나 자판이 다른 일에도 쓰는 F6, F7, F12, Ctrl+Space, Shift+Space가 앱에 오고 다른 것을 열지 않는지는 같은 시험이 본다(#227).
- 오른쪽 단추 메뉴는 이 설정과 관계없다.

## 8. 오류 처리, 로그, 패닉

### 8.1 오류 처리

- `moon-text`와 `moon-library`는 `thiserror`로 만든 자기 오류 타입을 돌려준다. `src-tauri`가 이것을 `AppError { code, retry }`로 바꾼다(3.5절). 변환 표는 한 파일(`src-tauri/src/ipc/error.rs`)에 둔다.
- `unwrap()`·`expect()`는 시험과 "일어나면 버그"인 곳에만 쓴다. clippy `unwrap_used`를 `moon-text`·`moon-library`에서 경고로 켠다(`-D warnings`라 사실상 금지).
- 웹뷰는 명령 래퍼에서 `AppError`를 받아 `strings/ko.ts`로 문구를 고른다. 화면을 막는 오류(책 열기 실패)는 대화상자로, 그렇지 않은 것(색인 실패, 업데이트 확인 실패)은 짧은 알림으로 보인다. 둘 다 "문제 보고서 복사"를 단다(APP-03).
- 뒤 작업이 실패해도 본문 읽기는 계속된다. 예: 색인 실패 → 목차는 만들지 못했다고 보이고 장 이름 없이 진행률만 남으며 `JobFailed`로 알린다.

### 8.2 로그

결정: `log` 파사드 + `src-tauri/src/logging.rs`의 작은 파일 기록기. `tauri-plugin-log`는 쓰지 않는다(웹뷰 로그 명령이 딸려 오고, 가리기 규칙을 걸 자리가 기록기 쪽이어야 해서 직접 쓴다).

- 파일: `logs/moon-page.log`. 한 줄을 더 쓰면 1MB를 넘을 때 `moon-page.1.log`로 밀고, 3개까지 남긴다. 시각은 UTC다. 합쳐서 최대 약 4MB다(APP-03 "크기 상한").
- 수준: 릴리스는 `info` 이상, 개발 빌드는 `debug`. 쪽 넘김 같은 잦은 일은 로그를 남기지 않는다.
- 웹뷰 오류는 `app_report_ui_error(code)`로 코드만 보낸다. 웹뷰의 예외 메시지는 본문을 담을 수 있어 받지 않는다. 같은 오류가 되풀이돼 로그를 채우지 않게, 화면에 새로 알릴 때만 보낸다.
- 문제 보고서(APP-03): 앱 버전, Windows 빌드 번호, WebView2 버전, 로그 끝 200줄(GitHub 이슈 본문 상한 65,536자에 맞게 6만 자까지). 지금 로그 파일이 200줄보다 짧으면 바로 앞 파일에서 이어 채운다. Rust가 만들어 클립보드에 넣고, 새 이슈 쓰기 페이지를 연다. 사용자가 붙여 넣기 전에 내용을 볼 수 있다.

### 8.3 패닉

결정: 루트 `Cargo.toml`의 릴리스 프로필 `panic = "abort"`(#18)를 지우고 기본값 `unwind`로 둔다.

- 이유: `abort`면 뒤 작업(색인, 검색, 폴더 추가) 하나의 패닉이 앱 전체를 끝낸다. 읽던 화면이 사라지고 마지막 1초의 위치를 잃을 수 있다. `unwind`면 작업 스레드의 패닉을 `JoinHandle`(또는 `catch_unwind`)에서 잡아 그 작업만 `internal` 오류로 끝내고 본문 읽기는 계속된다. 장 감지 같은 규칙 코드는 이상한 입력 파일에서 버그가 날 수 있는 곳이다.
- 비용: 릴리스 바이너리가 풀기 정보만큼 조금 커진다. 크기는 세팅 이슈에서 재서 기록한다.
- 패닉 훅: 가린 메시지(7.6절)와 위치를 **로그에만** 쓴다. DB를 만지지 않는다. DB `Mutex`를 잡은 스레드에서 패닉이 나면 훅이 같은 잠금을 다시 잡으려다 멈추기 때문이다. 잡아서 처리하는 작업 패닉(아래)도 훅을 거치므로, 훅이 표시를 남기면 정상 실행이 비정상 종료로 잘못 알려진다.
- 비정상 종료 알아채기: 시작할 때(단일 인스턴스 검사를 통과한 뒤, DB를 열기 전) 데이터 폴더에 실행 표시 파일 `running`을 만든다. 정상 종료 때(마지막 위치를 DB에 쓰고 저장소를 닫은 뒤, `RunEvent::Exit`) 지운다. 시작할 때 이 파일이 이미 있으면 지난 실행이 정상 종료하지 못한 것이다. 메인 스레드 패닉, 작업 관리자 강제 종료, 전원 차단이 모두 여기 든다. 이때 `RecoveredFromCrash`를 보내 "지난번에 앱이 예기치 않게 종료되었습니다. [문제 보고서 복사]"를 한 번 보이고, 파일을 새로 만든다. 잡아서 처리한 작업 패닉은 앱이 끝나지 않으므로 표시가 남지 않는다.
- 앱이 둘 뜨면 뒤에 뜬 쪽이 `running`을 보고 비정상 종료로 잘못 안다. 그래서 단일 인스턴스 플러그인을 맨 먼저 등록한다. 뒤에 뜬 쪽은 `running`을 보기 전에 끝난다. 플러그인은 Tauri `build()`에서 돌고 실행 표시는 그 뒤에 만든다(`src-tauri/src/lib.rs`).
- `RecoveredFromCrash`는 `app_subscribe`를 부를 때 한 번 보낸다. 웹뷰는 화면을 붙인 뒤에 부르고(`src/main.ts`) 오류 띠로 보인다(#43). 띠를 알리는 영역이 먼저 있어야 화면 읽기 프로그램이 읽는다.
- Tauri 명령 안의 패닉: 모든 무거운 명령이 `spawn_blocking` 안에서 돌므로(2.5절) 그 작업의 `JoinError`를 `internal`로 바꿔 돌려준다.

## 9. 성능 측정 방법

결정: 세 층으로 잰다. CI는 큰 회귀만 잡고, NF-PERF 수치 판정은 기준 PC(NF-PERF-01)에서 한다. 공유 CI 러너는 시간이 흔들려 100ms 단위 판정에 쓸 수 없기 때문이다.

| 층 | 도구 | 무엇을 | 어디서 |
|---|---|---|---|
| Rust 벤치 | `crates/*/benches/`(criterion, 개발 의존성). 시험 파일은 formats 13장의 지어낸 문장 생성기를 Rust 시험 도우미로 옮겨 실행 때 만든다(저장소에 큰 파일을 넣지 않음) | 감지·디코드, 첫 조각, 저장 위치 조각, 색인+해시, 검색, 1,000권 서재 질의 | 기준 PC에서 `npm run perf:rust`. CI에서는 `npm run perf:check`가 `--quick`으로 돌려 기준값(`scripts/perf-baseline.json`)의 5배를 넘으면 실패 |
| 화면 측정 | Playwright + 목 IPC(실제 크기의 조각 응답) + Chromium | 조각 그리기, 장 안·장 경계 쪽 넘김 시간 분포, 스크롤 프레임 간격, 렌더러 메모리 | 기준 PC에서 `npm run perf:web`. CI는 돌리지 않거나 참고값만 |
| 실제 앱 계측 | 기능 플래그 `perf`로 빌드한 앱. Rust는 `Instant`, 웹뷰는 `performance.mark`로 구간 시각을 남긴다(`src-tauri/src/perf.rs`, `src/lib/perf.ts`). `npm run perf:app`이 두 기록과 메모리를 모아 JSON 파일로 쓴다. 프로세스 메모리는 PowerShell `Get-Process`(앱 + WebView2 자식) | 파일 고름 → 첫 화면, 콜드 캐시, IPC 조각 전달 시간, 앱 시작 → 서재 | 기준 PC에서 `npm run perf:app`([절차](perf/reference-pc.md)). 실제 앱 연기 시험 도구(#11)로 앱을 띄운다 |

- 결과는 `docs/perf/<날짜>.md`에 조건(기기, 빌드, 캐시 상태, 반복 수)과 함께 남긴다. 성능에 닿는 PR은 바뀐 항목의 전후 값을 PR 본문에 붙인다.
- 계측은 `perf`를 켠 빌드에만 들어간다. 기록에는 코드에 적어 둔 이름과 시각만 남는다. 앱 명령과 웹뷰 권한은 더하지 않는다. 웹뷰의 표시는 WebDriver로 읽는다. 기본 빌드에 계측이 없는지는 `src/lib/perf.test.ts`와 연기 시험이 본다.
- 콜드 캐시: Windows에서 파일 캐시를 비우는 확실한 방법은 재부팅이다. 측정 스크립트는 "재부팅 직후 첫 실행" 절차를 적고, 그 밖의 방법(큰 파일로 캐시 밀어내기)은 참고값으로만 쓴다.

| ID | 잴 것 | 층 | 통과 기준 |
|---|---|---|---|
| NF-PERF-01 | 측정 조건 | 모든 측정 기록 머리에 적는다 | — |
| NF-PERF-02 | 50MB UTF-8·CP949, 앞에서·저장 위치에서 열 때 첫 화면(웜) | 실제 앱 계측(+ Rust 벤치로 Rust 쪽 몫) | 1초 |
| NF-PERF-03 | 같은 것, 콜드 캐시 | 실제 앱 계측, 재부팅 직후 | 2초 |
| NF-PERF-04 | 10MB와 100MB의 첫 화면 차이 | Rust 벤치 + 실제 앱 계측 | 100ms 이하 |
| NF-PERF-05 | 색인 완료 50·100MB, 그동안 쪽 넘김 | Rust 벤치(색인) + 실제 앱 계측(넘김) | 1.5초·3초 |
| NF-PERF-06 | 키 입력 → 다음 쪽 그리기, 장 안·장 경계 | 화면 측정(목) + 실제 앱 계측(IPC 포함) | p95 100ms / 300ms |
| NF-PERF-07 | 스크롤 프레임 간격, 수백 프레임 이상 | 화면 측정 + 실제 앱 계측 | p50 모니터 주기, 33ms 넘는 프레임 1% 이하 |
| NF-PERF-08 | 100MB 읽는 동안 Rust 프로세스 증가, 렌더러 메모리 | 실제 앱 계측(`Get-Process`) | +50MB / 150MB |
| NF-PERF-09 | 20MB 전체 해시(웜) | Rust 벤치 | 100ms. 5.1절 scratch 값은 M4 Pro 8.8ms |
| NF-PERF-10 | 50MB 검색 첫 결과·끝 | Rust 벤치 + 실제 앱 계측 | 1초 / 3초 |
| NF-PERF-11 | 실행 → 서재(1,000권) | 실제 앱 계측(지어낸 1,000권 DB) | 2초 |
| NF-PERF-12 | 시험 범위 | 시험 파일 생성기가 100MB까지 만든다 | — |
| NF-PERF-13 | 수치를 검증 기준으로 | 이 표 | 실제 앱 값이 크게 다르면 요구사항을 고친다 |
| NF-PERF-14 | 무거운 일 중 넘김·스크롤 | 화면 측정 + 실제 앱 계측에서 색인·검색·폴더 추가를 돌리며 NF-PERF-06·07을 잰다 | NF-PERF-06·07과 같다 |

## 10. 요구사항 ID와 절 연결표

[요구사항 8장](requirements.md#8-설계-이슈와의-연결)이 #10에 맡긴 데이터·성능·보안 ID와, 설계에 걸리는 그 밖의 ID다.

| ID | 다루는 절 |
|---|---|
| OPEN-09 | [4.1](#41-조각), [4.5](#45-대용량과-메모리-상한), [2.2](#22-moon-text-모듈) `scan` |
| OPEN-10 | [5.1](#51-해시-구현), [6.2](#62-표) `book_path` |
| OPEN-11 | [5.2](#52-열기-흐름), [3.4](#34-채널로-오는-것) `Identity`, [4.4](#44-읽기-위치-표현과-변환) 앵커 글, [12.2](#122-same-file-merge--다른-경로의-같은-파일-합치기) 질문 2(다른 경로 빼기) |
| READ-01 | [4.4](#44-읽기-위치-표현과-변환) |
| READ-02 | [5.2](#52-열기-흐름), [4.1](#41-조각) |
| READ-03 | [3.3](#33-명령-표) `reader_toc`, [3.5](#35-오류-코드와-사용자-문구) `index_pending`, [6.2](#62-표) 진행률, [12.4](#124-progress-before-index--색인-전-진행률) |
| READ-04 | [5.2](#52-열기-흐름), [12.1](#121-unopened-book-resume--아직-열지-않은-책의-이어-읽기), [12.3](#123-aux-hash-input--보조-해시의-입력) |
| DATA-01 | [6.1](#61-db-파일), [6.2](#62-표) |
| DATA-02 | [4.4](#44-읽기-위치-표현과-변환) 저장, [2.3](#23-src-tauri는-얇게) 닫을 때 저장 |
| DATA-03 | [6.4](#64-마이그레이션-규칙), [6.5](#65-ci에서-스키마-변경-잡기) |
| DATA-04 | [6.6](#66-데이터-폴더와-백업)(v1은 한 위치) |
| DATA-05 | 이후. [6.6](#66-데이터-폴더와-백업)의 수동 백업, [12.5](#125-db-auto-backup--db-자동-백업) |
| DATA-06 | [6.6](#66-데이터-폴더와-백업), [3.3](#33-명령-표) `app_open_data_folder` |
| DATA-07 | [6.6](#66-데이터-폴더와-백업) 자동 백업, [12.5](#125-db-auto-backup--db-자동-백업) |
| NF-PERF-01~14 | [9](#9-성능-측정-방법)(ID별 표), [2.5](#25-스레드와-작업)(NF-PERF-14), [4.2](#42-페이지-나누기)(NF-PERF-06·08) |
| NF-SEC-01 | [7.5](#75-네트워크) |
| NF-SEC-02 | [7.5](#75-네트워크) 확인 방법 |
| NF-SEC-03 | [8.2](#82-로그) 문제 보고서(텔레메트리 없음) |
| NF-SEC-04 | [7.4](#74-파일-접근), [7.1](#71-경계) |
| NF-SEC-05 | [3.1](#31-원칙), [7.2](#72-capabilities), [7.4](#74-파일-접근) |
| NF-SEC-06 | [7.3](#73-csp) |
| NF-SEC-07 | [7.6](#76-로그에서-가리기), [8.2](#82-로그) |
| NF-SEC-08 | [7.1](#71-경계) 사용자 글꼴, [3.5](#35-오류-코드와-사용자-문구) `font_invalid`·`font_too_large` |
| NF-SEC-09 | [3.3](#33-명령-표) `app_open_external`, [7.5](#75-네트워크) |
| LIB-04, LIB-12 | [3.3](#33-명령-표) `library_add_folder`의 `limit_reached`, [5.2](#52-열기-흐름), [5.3](#53-다른-경로의-같은-파일-합치기), [7.4](#74-파일-접근), [12.2](#122-same-file-merge--다른-경로의-같은-파일-합치기), [12.6](#126-user-visible-limits--사용자에게-보이는-상한) |
| LIB-06 제목 상한 | [3.3](#33-명령-표) `library_update_meta`, [3.5](#35-오류-코드와-사용자-문구) `input_too_long`, [7.1](#71-경계), [12.6](#126-user-visible-limits--사용자에게-보이는-상한) |
| LIB-07, LIB-08, LIB-11, LIB-13 | [6.2](#62-표), [3.3](#33-명령-표) |
| OPEN-05, OPEN-04 | [7.4](#74-파일-접근), [3.4](#34-채널로-오는-것) `OpenRequested` |
| OPEN-07, OPEN-08 | [4.4](#44-읽기-위치-표현과-변환), [6.2](#62-표) `encoding_override`·`unwrap_override` |
| OPEN-12 | [3.5](#35-오류-코드와-사용자-문구) |
| SEARCH-01 | [3.3](#33-명령-표) `search_start`, [3.4](#34-채널로-오는-것) `Done.truncated`, [3.5](#35-오류-코드와-사용자-문구) `input_too_long`, [4.5](#45-대용량과-메모리-상한), [7.1](#71-경계), [12.6](#126-user-visible-limits--사용자에게-보이는-상한) |
| SEARCH-02 | [2.5](#25-스레드와-작업), [3.4](#34-채널로-오는-것) |
| TYPO-03 | [3.3](#33-명령-표) `font_import`, [3.5](#35-오류-코드와-사용자-문구) `font_too_large`, [7.1](#71-경계), [7.3](#73-csp), [12.6](#126-user-visible-limits--사용자에게-보이는-상한) |
| APP-02, APP-03 | [7.5](#75-네트워크), [8.2](#82-로그), [8.3](#83-패닉) |
| APP-04 | [3.3](#33-명령-표) `app_info`, `app_notices`, [11](#11-세팅-이슈-초안) 라이선스 고지 |
| APP-05 | [6.6](#66-데이터-폴더와-백업) 창 상태 |
| NF-TEST-01 | [7.4](#74-파일-접근)(원본 불변 검사), [7.5](#75-네트워크)(연결 기록) |

## 11. 세팅 이슈 초안

이슈 완료 기준의 "의존성과 코드 구조 뼈대를 맞추는 세팅 이슈"에 넣을 내용이다. 이 PR은 이슈를 등록하지 않는다. 12장은 2026-12-16에 정해졌다. #18(뼈대)이 머지된 상태에서 등록한다.

- 워크스페이스: `crates/moon-text`, `crates/moon-library`를 더하고 `members`에 넣는다. `src-tauri`가 `moon-library`를 의존한다.
- 릴리스 프로필: `panic = "abort"`를 지운다(8.3절). 바이너리 크기 전후를 기록한다.
- 창: `minWidth`·`minHeight`를 800×600으로(NF-ENV-04). #18은 480×360이다.
- 의존성(버전은 세팅 때 다시 확인): `encoding_rs`, `chardetng`, `regex`, `memchr`, `blake3`, `thiserror`, `serde`, `rusqlite`(`bundled`, `backup`), `rusqlite_migration`, `ts-rs`, `ureq`(rustls), `ttf-parser`, Tauri 플러그인 넷(7.2절), 개발 의존성 `criterion`, `tempfile`.
- IPC: `src-tauri/src/ipc/`, `src/lib/ipc/`(types, commands, channels, mock), ts-rs 내보내기 폴더 설정(`.cargo/config.toml`의 `[env]` `TS_RS_EXPORT_DIR`, 3.2절), 생성 타입 diff 검사, 명령 이름 대조 시험(3.2절). #18의 `app_version`을 `app_info`로 바꾸고 capabilities를 `allow-app-info`로(3.3절).
- 검사 추가: `clippy.toml`(네트워크 금지, `unwrap_used`), ESLint(`invoke` 가져오기 제한, `{@html}` 금지, 네트워크 전역 금지), CSP·capabilities 검사 스크립트, 의존성 네트워크 검사(7.5절).
- 저장: 마이그레이션 `0001_init.sql`, `schema.sql`, `LOCK`, 시험 셋(6.5절). 하루 사본과 최근 3개 남기기(6.6절, DATA-07).
- 로그·패닉: `logging.rs`, 가림 타입, 표지 문자열 시험(7.6절), 실행 표시 파일(8.3절).
- 확인할 것: 7.2절의 `Channel` 권한, 7.3절의 Svelte `style` 처리와 `FontFace(ArrayBuffer)`, 13장의 나머지 중 세팅에서 확인할 수 있는 것.
- 열기 흐름 시험: 5.2 표 1·2의 각 갈래를 단위 시험 표로 옮긴다(갈래마다 `book` 줄·`path_key`·위치 줄·카드 결과를 단언). F-4 뒤 뺀 옛 판 경로를 다시 넣어 여는 경우(5.2절 F-4의 알려진 한계)도 넣는다. 문서의 갈래 점검은 읽고 따진 것이라 시험으로 굳힌다.
- 구현 때 처리(PR #19 4회차 검증 참고). **#28에서 처리함**(5.2절 규칙, `crates/moon-library/src/open/tests.rs`):
  - 표 1의 2-5 "P의 캐시 키"는 열어 본 기록 있음이면 "바뀜", 없음이면 "그대로·바뀜"으로 나눠 시험한다.
  - 주 경로 파일이 없고 대체 경로만 있을 때: 있는 대체 경로를 주 경로(`is_primary`)로 올리고 그것을 P로 한다(캐시 키 비교도 그 경로로). 1-3·1-4·F-2에서 주 경로를 잃은 책도 같다.
  - S가 정해지면 S가 속한 작품의 `work.last_book_id`를 S로 쓰고, 지운 O를 가리키던 값도 S로 바꾼다(2-2·2-3, `last_book_id`는 FK가 아님).
- 구현 때 처리(PR #21 검증 참고, 설계 결정이 필요해 해당 이슈로 넘김):
  - #26(DB·백업): 하루 사본과 마이그레이션의 순서. **정함**(2026-12-23): 마이그레이션 전에 만들고, 마이그레이션 전 사본은 따로 둔다(6.6절).
  - #28(열기 흐름): 2-2·2-3에서 S가 이미 다른 작품에 있어 O가 있던 작품에서 한 권이 빠질 때 사용자에게 알릴지. **정함**(2026-12-23): 알린다. `LeftWork`를 보내고(3.4절) 화면은 #30·#35가 만든다.
- 라이선스 고지(APP-04): 설치 파일을 만들 때 Rust(`cargo-about`)와 웹 번들 의존성, 글꼴의 고지를 `/licenses/third-party.txt` 하나로 만들어 앱 자원(`'self'`)으로 넣는다([release.md](release.md) "라이선스 고지"). 앱 정보 화면은 그 파일을 보인다.

## 12. 결정 항목

소유자가 2026-12-16에 여섯 항목 모두 추천안을 골랐다. 항목마다 "결정(소유자, 2026-12-16)"으로 적고, 추천 때의 후보와 이유를 함께 남겼다. 결정에 걸린 본문 절과 [요구사항](requirements.md)의 행은 결정대로 고쳤다. 이슈 #10에 PR #17에서 넘어온 확인 사항은 넷(옮긴 파일, 아직 열지 않은 책, LIB-12 합치기, 보조 해시 입력)이다. 옮긴 파일은 [9.6] 흐름대로 5.2절에서 구현을 정했고, 넷 중 뒤의 셋이 12.1~12.3이다. 나머지 셋(12.4~12.6)은 이 설계에서 새로 생긴 선택이다. 항목마다 질문, 후보, 결정, 근거 절을 적는다.

### 12.1 `unopened-book-resume` — 아직 열지 않은 책의 이어 읽기

질문: 열어 본 기록이 없는 책(파일 ID도 저장된 위치도 없음. 폴더나 파일 고르기로 넣고 한 번도 세션의 책이 된 적 없는 책, 5.2절)을 처음 열 때, [READ-04] (1)(같은 경로, 캐시 키 그대로 → 바로 이어 읽기)을 그대로 적용할까?

배경: 이 책은 저장된 위치가 없으므로 (1)을 타면 처음부터 열린다. 그런데 같은 파일을 다른 경로로 이미 읽고 있었다면, 보조 해시로 그 책을 찾아 이어 읽을 기회를 놓친다. 전체 해시가 끝나 합쳐진 뒤에야 같은 책인 줄 안다.

| 후보 | 설명 | 장점 | 단점 |
|---|---|---|---|
| A. 지금 문장대로 | 열어 본 기록이 없어도 캐시 키가 그대로면 (1) | 바꿀 것이 없다 | 다른 경로 사본을 이어 읽지 못한다. 전체 해시 뒤 합치면 읽던 화면과 저장된 위치가 다르다(12.2의 화면 문제가 생긴다) |
| B. (1)을 "열어 본 기록(파일 ID 또는 저장된 위치)이 있는 책"으로 좁힘 | 열어 본 기록이 없는 책은 캐시 키와 상관없이 C·D로 보내 보조 해시로 후보를 찾는다. 자기 자신은 이 경우에만 후보에서 뺀다. 다른 책을 찾으면(하나이거나 (3)에서 고름) 그 책으로 열고, 연 책의 경로는 그 책으로 옮기며 연 책의 줄은 지운다(5.2절 표 1의 2-2·2-3). 후보가 없거나 (3)에서 "새 책"을 고르면 새 `book` 줄을 만들지 않고 그 책 자신을 처음부터 연다(2-1·2-4). 열어 본 기록이 있는 책은 지금처럼 (1)이고, (2)로 갈 때도 자기 자신이 후보라 연재분이 붙은 같은 경로 파일은 저장된 위치에서 열린다 | 다른 경로 사본을 처음부터 이어 읽는다. 옮긴 파일을 파일 고르기로 넣어 열어도 원래 책 하나로 열리고 연 책의 빈 카드가 남지 않는다. 같은 파일은 대부분 열 때 이미 한 책이 되어 12.2의 합치기와 화면 문제가 드물다. 한 번 열었지만 전체 해시가 끝나지 않은 책도 (1)로 이어 읽는다 | 처음 여는 책마다 64KB 해시가 한 번 더 든다(약 25µs, 5.1절). 무시할 만하다. 전체 해시 전에 보조 해시만 보고 연 책의 줄을 지우므로, 앞 64KB만 같고 내용이 다른 파일이면 새 판 알림(F-4)으로 알린다. 이때 그 책의 예전 경로 처리는 12.2 질문 2를 따른다 |

결정(소유자, 2026-12-16): **B.** 추천안이다. 비용이 사실상 없고, 9.6에서 소유자가 원한 "기다리지 않고 이어 읽기"를 폴더나 파일 고르기로 넣은 책에도 준다. 자기 자신 제외를 열어 본 기록이 없는 책으로 한정하므로 [READ-04] (2)의 같은 경로 연재 파일 이어 읽기는 그대로다. 다른 책을 찾으면 연 책의 줄을 지우고, 후보가 없으면 그 책 자신으로 열어, 어느 쪽이든 기록 없는 빈 카드나 "파일 없음" 빈 책이 남지 않는다(5.2절 "스스로 확인한 것"). 12.2의 합치기와 화면 문제도 대부분 없어진다. 반영한 행: [READ-04] (1)에 "열어 본 기록이 있는 책" 조건을, (2)에 "열어 본 기록이 없는 책(이때만 자기 자신을 빼고, 다른 책을 찾으면 그 책으로 열고 방금 연 항목은 지운다. 고친 제목·작품 소속은 LIB-12대로 찾은 책 것을 남긴다)"을, (4)에 "열어 본 기록이 없는 책은 그 책 자신"을 더했다. "열어 본 기록"은 LIB-07의 "읽기 기록"과 다른 말이다(5.2절).

근거 절: [5.2](#52-열기-흐름)

### 12.2 `same-file-merge` — 다른 경로의 같은 파일 합치기

질문 1: 처음 연 책의 전체 해시가 서재의 다른 책과 같을 때(LIB-12, 5.2절 표 2의 F-1·F-2), 무엇을 남기고 화면은 어떻게 할까? 12.1 B에서 열어 본 기록 없는 책을 다른 책으로 열며 지울 때(표 1의 2-2·2-3)도 제목·작품은 이 답을 따른다.

| 후보 | 남기는 것 | 경로 | 화면 | 장점 | 단점 |
|---|---|---|---|---|---|
| A. 기존 책 기록 유지(요구사항의 제안) | 이미 있던 책의 읽기 위치, 북마크, 고친 제목, 작품 소속 | 방금 연 경로를 주 경로로. 예전 경로에 파일이 아직 있으면 대체 경로로 남기고, 없으면 지운다 | 지금 화면을 그대로 둔다. 12.1 B를 고르면 같은 파일은 대부분 열 때 이미 그 책으로 열려(5.2절 표 1의 2-2) 여기까지 오지 않는다. 여기 오는 것은 (3)에서 다른 책이나 "새 책"을 골랐던 경우라 화면이 그 책 위치와 다르다. 그때 "이 책의 읽던 곳으로" 알림 한 줄을 띄운다 | 오래 쌓인 기록을 잃지 않는다. 화면이 갑자기 뛰지 않는다 | 방금 연 쪽에서 만든 기록(몇 쪽 넘김)은 위치로만 남는다 |
| B. 최근 것 유지 | 두 책 중 최근에 읽은 쪽 기록 | A와 같음 | 같음 | 최근 상태를 따른다 | 처음 연 책은 기록이 거의 없어 사실상 A와 같다. 규칙만 복잡해진다 |
| C. 합치지 않고 묻기 | — | — | "같은 파일이 서재에 있습니다. 합칠까요?" | 사용자가 정한다 | 폴더 추가 뒤 처음 열 때마다 질문이 뜰 수 있다 |

질문 2: 열어서 전체 해시가 세션의 책 S의 파일 ID와 다를 때(새 판, OPEN-11, 5.2절 표 2의 F-4), S의 다른 경로는 어떻게 할까? 대표 경우는 9.6처럼 옮긴 새 판을 열어 보조 해시로 원래 책 X를 찾았는데, X의 예전 경로에 옛 판이 그대로 있는 때다. 그대로 두면 X의 파일 ID와 예전 경로의 내용이 어긋나고, 그 경로의 캐시 키는 그대로라 나중에 그 경로로 열 때 다시 확인하지 않는다.

| 후보 | 설명 | 장점 | 단점 |
|---|---|---|---|
| A. 다른 경로를 뺀다 | S는 방금 연 새 파일을 따른다. 다른 경로는 S에서 지운다(파일은 건드리지 않는다) | 한 책의 경로가 모두 같은 내용이다. 캐시 키와 내용이 어긋날 일이 없다 | 옛 판 파일이 서재에서 빠진다. 옛 판을 다시 넣어 열면 보조 해시로 S를 찾아 S가 다시 옛 판을 따른다 |
| B. 대체 경로로 두고 캐시 키를 비움 | 다른 경로를 남기되 다음에 그 경로를 쓸 때 다시 확인한다 | 경로를 잃지 않는다 | 주 경로가 없어 대체 경로로 열면 다시 새 판 알림이 뜨고 파일 ID가 옛 값으로 돌아간다. 두 판 사이를 오간다 |
| C. 새 판을 따로 떼어 냄 | 방금 연 경로를 새 책으로 떼어 내고 세션의 위치를 그 책으로 옮긴다. S는 예전 경로와 파일 ID를 그대로 둔다 | 두 판이 서재에 따로 남는다 | OPEN-11의 "그 책의 읽던 위치에서 그대로 이어 간다"와 달리 기록이 둘로 갈린다. 북마크를 어느 쪽에 둘지 또 정해야 한다 |

결정(소유자, 2026-12-16): 질문 1은 **A.** 추천안이다. 요구사항 LIB-12의 제안과 같고, 12.1 B와 함께 쓰면 화면 처리가 거의 필요 없다. 북마크는 두 책 것을 모두 남긴다(바이트가 같은 북마크는 하나로). 질문 2도 **A.** 추천안이다. OPEN-11은 새 판을 같은 책의 이어 읽기로 보므로, 책이 새 파일을 따르고 옛 판 경로를 빼는 것이 가장 단순하다. 반영한 행: LIB-12의 "제안" 표기를 "협의"로 바꾸고 북마크 규칙을 적었다. OPEN-11에 "그 책의 다른 경로는 서재에서 뺀다"를 더했다.

근거 절: [5.3](#53-다른-경로의-같은-파일-합치기), [6.2](#62-표) `book_path`

### 12.3 `aux-hash-input` — 보조 해시의 입력

질문: 보조 해시를 원본 앞 64KB 바이트로 구할까, 디코드·정규화한 본문 앞부분으로 구할까?

배경: 같은 작품을 CP949로 받았다가 UTF-8로 다시 받으면 바이트가 달라 지금 방식으로는 후보를 찾지 못한다(5.2절의 "같은 이름으로 다른 인코딩 판"). 디코드한 본문으로 해시하면 찾을 수 있다. 그러나 **바이트 오프셋이 인코딩마다 다르다.** CP949에서 한글 한 글자는 2바이트, UTF-8에서는 3바이트다. 찾은 책의 저장 위치(바이트)를 그대로 쓰면 엉뚱한 곳이 열린다. [9.6]의 C가 "바이트 오프셋이 그대로 맞다"고 한 것은 인코딩이 같을 때만 맞다.

| 후보 | 설명 | 장점 | 단점 |
|---|---|---|---|
| A. 원본 바이트(지금) | 앞 64KB 바이트의 BLAKE3 | 단순하다. 찾은 책의 바이트 위치가 그대로 맞다 | 인코딩을 바꿔 다시 받은 파일은 새 책이 된다 |
| B. 디코드·정규화한 본문 | BOM을 빼고 디코드, 줄바꿈 LF, 앞 16,384자를 UTF-8로 해시 | 인코딩이 달라도 찾는다 | 위치를 옮기는 변환이 필요하다: 저장된 앵커 글(4.4절)을 새 파일에서 찾거나, 저장된 바이트를 옛 인코딩 기준 글자 수로 바꿔 새 파일에서 같은 글자 수 위치를 구한다(위치까지 디코드해야 해 큰 파일 뒤쪽 위치는 느리다). 감지가 틀린 파일은 해시도 틀린다 |
| C. 둘 다 저장 | A로 먼저 찾고, 없으면 B로 찾는다. B로 찾으면 앵커 글로 위치를 옮기고, 못 찾으면 "읽던 곳을 찾지 못했습니다" 알림과 함께 처음부터 | 같은 인코딩은 A처럼 정확하고, 다른 인코딩도 대부분 이어 읽는다 | 열 두 개와 흐름 한 갈래가 는다. 앵커로 못 찾는 경우의 화면이 하나 는다 |

결정(소유자, 2026-12-16): **A.** 추천안이다. v1은 원본 바이트로 내고, 디코드·정규화한 본문으로 구하는 방법(B, C)은 요청이 있을 때 넣는다. 앵커 글은 A에서도 저장하므로(4.4절) 나중에 C로 가는 길이 열려 있다. 인코딩을 바꿔 다시 받는 경우가 얼마나 흔한지 근거가 없다(확인 필요). 그만큼 v1의 흐름과 시험을 키울 이유가 약하다.

근거 절: [5.1](#51-해시-구현), [5.2](#52-열기-흐름), [4.4](#44-읽기-위치-표현과-변환)

### 12.4 `progress-before-index` — 색인 전 진행률

질문: 장 색인이 끝나기 전에 진행률(%)을 "준비 중"으로 둘까, 바로 보일까?

배경: [READ-03](requirements.md#33-읽기-read)은 색인 전에 장 이름, 진행률, 목차를 "준비 중"으로 둔다. 이 설계는 진행률을 `위치 바이트 / 파일 크기`로 계산하므로(6.2절) 진행률은 색인이 필요 없다. 장 이름과 목차만 색인이 필요하다.

| 후보 | 설명 | 장점 | 단점 |
|---|---|---|---|
| A. 요구사항대로 "준비 중" | 색인이 끝나면 % 표시 | 바꿀 것이 없다 | 계산할 수 있는 값을 잠깐 숨긴다. 서재 카드의 %와 읽기 화면의 %가 잠깐 다르게 보인다 |
| B. 진행률은 바로 보임 | 장 이름·목차만 "준비 중" | 서재 카드와 같은 값을 바로 보인다 | READ-03 문장을 고쳐야 한다 |

결정(소유자, 2026-12-16): **B.** 추천안이다. 바이트 비율이라 색인 전후 값이 같고 화면이 덜 바뀐다. 진행 정보 줄(NAV-07)의 모양은 #9가 정한다. 반영한 행: READ-03.

근거 절: [6.2](#62-표), [3.3](#33-명령-표) `reader_toc`

### 12.5 `db-auto-backup` — DB 자동 백업

질문: 마이그레이션 전 사본(DATA-03) 말고, 평소에도 `library.db`를 자동으로 복사해 둘까?

배경: DB가 깨지면(디스크 오류, 갑작스런 전원 차단 등) `quick_check`로 알아챌 수는 있지만 되돌릴 최근 사본이 없다. 내보내기·백업 기능(DATA-05)은 이후로 정했다.

| 후보 | 설명 | 장점 | 단점 |
|---|---|---|---|
| A. 하지 않음 | 마이그레이션 사본과 수동 복사(DATA-06)만 | 가장 단순하다 | 깨지면 서재와 위치를 잃는다 |
| B. 하루 한 번 사본 | 앱을 켠 날 처음 한 번, SQLite 백업 API로 `backups/library-daily-<날짜>.db`를 만들고 최근 3개만 남긴다. `cache.db`는 빼므로 작다 | 사용자가 할 일 없이 최근 사흘 안으로 되돌릴 수 있다. 백업 API라 앱이 켜져 있어도 일관된 사본이다 | 디스크를 조금 쓴다(1,000권 서재도 수 MB로 본다, 확인 필요). 되돌리기 화면은 v1에 두지 않고 "데이터 폴더 열기"로 안내한다 |
| C. B + 앱 안 되돌리기 화면 | 설정에서 백업 날짜를 골라 되돌린다 | 가장 편하다 | 화면과 시험이 는다. DATA-05(이후)와 겹친다 |

결정(소유자, 2026-12-16): **B.** 추천안이다. 비용이 작고, 목적 2(이어 읽기)의 바탕인 위치 기록을 지킨다. 되돌리기 화면은 DATA-05와 함께 이후에 넣는다. 반영한 곳: [6.6](#66-데이터-폴더와-백업), 요구사항 DATA-07(새 행).

근거 절: [6.4](#64-마이그레이션-규칙), [6.6](#66-데이터-폴더와-백업)

### 12.6 `user-visible-limits` — 사용자에게 보이는 상한

질문: 요구사항에 없던 다음 상한을 v1에 둘까? 검색 결과 10,000개에서 멈춤("결과가 너무 많습니다"), 제목 500자·검색어 1,000자, 사용자 글꼴 50MB, 폴더 추가 깊이 8단계·한 번에 10,000파일, 폴더 추가 때 바로 가기(심볼릭 링크, 정션) 안 따라감.

| 후보 | 설명 | 장점 | 단점 |
|---|---|---|---|
| A. 위 값으로 둠 | 넘으면 거기까지 하고 알린다(검색·폴더), 입력을 거절한다(제목·검색어·글꼴) | 메모리·시간·무한 순환(바로 가기 고리)을 막는다. 시험할 경계가 생긴다 | 드물게 이 값을 넘는 사용자가 막힌다 |
| B. 상한은 두고 값은 구현 때 재서 정함 | 같은 항목, 값은 기준 PC 측정(9장)으로 | 근거 있는 값 | 화면 문구(#9)와 시험이 값이 정해질 때까지 기다린다 |
| C. 사용자에게 보이는 상한 없음 | 내부 보호(블록 단위 처리, 취소)만 | 막히는 일이 없다 | 큰 결과·깊은 폴더에서 메모리·시간이 커지고, 바로 가기 고리를 따로 막아야 한다 |

결정(소유자, 2026-12-16): **A.** 추천안이다. 값은 흔한 사용 범위보다 넉넉하고, 넘는 경우에도 멈추고 알릴 뿐 데이터를 잃지 않는다. 기준 PC 측정에서 문제가 보이면 값만 고친다. 반영한 행: SEARCH-01(결과 10,000개, 검색어 1,000자), LIB-04(깊이 8단계, 한 번에 10,000파일, 바로 가기 안 따라감), TYPO-03(50MB), LIB-06(제목 500자). 알리는 길은 IPC 계약에 적었다: `SearchEvent`의 `Done.truncated`, `FolderResult.limit_reached`, 오류 코드 `font_too_large`·`input_too_long`(3.3~3.5절).

근거 절: [4.5](#45-대용량과-메모리-상한), [7.1](#71-경계), [7.4](#74-파일-접근)

## 13. 확인하지 못한 것

- [x] Tauri `Channel`이 core 권한 없이 동작하는지(7.2절). **동작한다**(#22, 2026-12-22).
  - 소스: tauri 2.13.1 `src/webview/mod.rs`의 권한 검사가 채널 데이터를 가져가는 내부 명령(`plugin:__TAURI_CHANNEL__|fetch`)을 예외로 둔다. `src/ipc/channel.rs`는 JSON 8,192바이트, 원시 바이트 1,024바이트부터 이 명령을 쓴다.
  - 실행: 앱 명령만 허용한 디버그 앱(macOS)에서 10자, 200,000자, 20자 문자열을 차례로, 그리고 300,000바이트를 채널로 보냈고 웹뷰가 모두 받았다. 확인용 명령은 커밋하지 않았다.
  - 미검증: Windows(WebView2)에서는 실행해 보지 않았다.
- [x] 배포 CSP(`style-src 'self'`)에서 Svelte 5의 `style:` 지시어가 막히지 않는지(7.3절). **막히지 않는다**(#11, 2026-12-22).
  - 실행: `Slider.svelte`의 `style:--filled`를 배포 CSP를 붙인 시험용 페이지에서 Playwright의 Chromium으로 열었다. 슬라이더 채움이 값대로 그려지고 CSP 위반과 콘솔 오류가 없었다. 화면 시험이 계속 본다.
  - 미검증: 실제 앱의 WebView2. 앱 화면은 아직 이 부품을 쓰지 않는다.
- [x] 같은 CSP에서 `style` 속성과 Svelte 전환 효과가 막히지 않는지(7.3절). **값이 바뀌는 `style` 속성과 전환 효과는 막히지 않는다. 값이 고정된 `style="…"`은 위반으로 기록된다**(#23, 2026-12-23).
  - 실행: 배포 CSP를 붙인 시험용 페이지 `csp.html`을 Playwright의 Chromium으로 열었다. `style="width: {width}px"`와 펼친 속성(`{...props}`)의 `style`은 적용됐고 값을 바꿔도 따라왔다. `transition:fade`도 돌았다. 위반은 없었다. `tests/ui/csp.test.ts`가 계속 본다.
  - 이유: Svelte 5는 바뀌는 값을 `style.cssText`로, 전환 효과를 `element.animate()`로 넣는다. CSP는 이 방법을 막지 않는다. 고정된 `style="width: 50px"`은 템플릿의 `innerHTML`에 들어가 "Applying inline style violates …" 오류가 난다. Chromium에서는 그래도 모양이 적용됐지만, 위반이 기록되므로 쓰지 않는다. 화면 시험은 위반이 하나라도 있으면 실패한다.
  - 미검증: 실제 앱의 WebView2.
- [x] `new FontFace(name, ArrayBuffer)`가 `font-src 'self'`에서 막히지 않는지(7.3절). **막히지 않는다**(#23, 2026-12-23).
  - 실행: 같은 페이지에서 마루 부리 파일의 바이트로 만든 `FontFace`를 불러 글자를 그렸고, 그 글꼴이 쓰였다. 위반은 없었다. 견주려고 `data:` 주소로 만든 `FontFace`를 불러 보니 `font-src` 위반으로 막혔다. `tests/ui/csp.test.ts`가 계속 본다.
  - 미검증: 실제 앱의 WebView2.
- [ ] `tauri-plugin-window-state`가 상태 파일을 어느 폴더에 만드는지(6.6절). 직접 저장하기로 했으므로 결정에는 영향이 없다.
- [x] Tauri가 WebView2에 넘기는 기본 인자(`msSmartScreenProtection` 끄기 등)와, 업데이트 확인을 끈 실행에서 WebView2가 스스로 연결하는 곳이 있는지(7.5절). **있었고 인자로 껐다**(#47, 2026-12-23).
- [ ] 기준 PC(Ryzen 5 3600, Windows 11)에서 BLAKE3·SHA-256 해시 속도, 콜드 캐시(5.1절). scratch 측정은 Apple M4 Pro에서만 했다.
- [ ] 2021년 이전 Intel 데스크톱 CPU의 SHA 확장 명령 지원 범위(5.1절의 BLAKE3 선택 근거 중 하나).
- [ ] Tauri IPC로 조각(약 100KB 문자열)을 넘기는 시간과, 조각 상한 약 43K자가 장 경계 넘김 목표(NF-PERF-06)에 맞는지, 더 올려도 되는지(4.1절). 실제 앱 없이 재지 못했다. 이 세션은 앱 창을 띄우지 않았다.
- [x] `caretPositionFromPoint`가 다단 컨테이너의 `transform` 안에서 맞는 위치를 주는지(4.4절). **준다**(#30, 2026-12-23).
  - 실행: 배포 CSP를 붙인 시험용 페이지를 Playwright의 Chromium으로 열었다. 쪽을 넘길 때마다 저장한 위치의 글이 그 쪽의 첫 글자와 같았다. `tests/ui/reader.test.ts`가 계속 본다.
  - 지금은 쓰지 않는다. 본문이 `inert`이면 글자를 주지 않아 글자가 놓인 자리로 계산한다(#31, 4.4절).
  - 미검증: 실제 앱의 WebView2(#66).
- [x] WebView2가 Windows 밝게·어둡게 설정 변화를 `prefers-color-scheme`으로 바로 알리는지(THEME-03). **알린다**(#34, 2026-12-23). 그래서 Rust의 창 테마 이벤트는 쓰지 않는다.
  - 실행: CI의 Windows 러너에서 실제 앱을 띄운 채 레지스트리의 `AppsUseLightTheme`을 바꾸고 설정 앱처럼 `WM_SETTINGCHANGE`를 보냈다. 앱을 다시 켜지 않아도 바탕색이 어둡게로, 다시 밝게로 바뀌었다. `tests/smoke/app.test.mjs`가 계속 본다.
  - 미검증: Windows 11의 설정 앱에서 직접 바꿀 때(#66).
- [ ] 1,000권 서재의 `library.db`와 하루 사본 크기(12.5).
- [ ] 같은 작품을 다른 인코딩으로 다시 받는 일이 얼마나 흔한지(12.3).
- [x] `.cargo/config.toml`의 `TS_RS_EXPORT_DIR`(`relative = true`)로 ts-rs가 `src/lib/ipc/types/`에 쓰는지(3.2절). **쓴다**(#22, 2026-12-22). `cargo nextest run --workspace`가 `src/lib/ipc/types/AppInfo.ts`를 만들었다(macOS). `src-tauri`의 시험 `types_are_exported_to_web_source`가 이 경로를 계속 확인하고, CI에서는 Windows에서 돈다.

## 14. 바뀐 기록

- 2026-12-16: 초안. 모듈 구조, IPC 계약, 본문 표시, 열기 흐름, 데이터 모델, 보안 경계, 오류·로그·패닉, 성능 측정, 요구사항 연결표, 세팅 이슈 초안, 결정 항목 5개.
- 2026-12-16: PR #19 검증 지적 반영. 5.2 흐름의 (1) 조건과 자기 자신 제외를 "읽기 기록" 기준으로 고침(같은 경로 연재 파일이 (2)로 이어짐), 12.1 후보·추천을 맞춤. 4.1 조각 상한을 측정 범위(약 43K자)로 내림. 7.5 CSP 검사 예외에 `http://ipc.localhost`를 적음. 8.3 비정상 종료 표시를 실행 표시 파일로 바꾸고 패닉 훅은 로그만 쓰게 함. 사용자에게 보이는 상한을 12.6으로 올림. `book_path` 경로 정규화, ts-rs 내보내기 폴더, MARK-02 스키마 메모, 2.5·4.4·6.1 버린 후보, 동적 연결 기록 도구 후보, `app_version` 정리, 12장 머리말을 고침.
- 2026-12-16: PR #19 재검증 지적 반영. 5.2 (4)에서 열어 본 기록이 없는 책은 새 줄을 만들지 않고 그 책 자신을 처음부터 열고, 같은 경로 옮기기는 열어 본 기록이 있는 책에만 적용함(12.1 B, `reader_choose` 맞춤). 5.2의 "읽기 기록"을 LIB-07과 겹치지 않게 "열어 본 기록"으로 바꿈. 첫 화면 때 위치 줄을 만드는 규칙을 3.3 `reader_open`과 4.4 "저장"에 더함. 4.1 색인 전 창을 글자 수(약 43K자)와 인코딩별 바이트로 적음. 6.2 `path_key` 정규화에서 UNC 앞머리 `\\`를 남김.
- 2026-12-16: PR #19 2차 재검증 지적 반영. 5.2에 세션의 책 S를 두고, 연 책과 다른 책으로 열면 그 순간 경로를 옮기고(캐시 키 비움) 열어 본 기록 없는 연 책은 지우게 함. 열 때(표 1)와 전체 해시 뒤(표 2)의 모든 갈래에서 `book`·`book_path`·위치 줄·카드를 표로 적고 UNIQUE 충돌과 빈 카드가 없음을 확인함. F에 다른 책 Y와 같은 경우를 먼저 보게 하고(F-2 추가), 새 판일 때 다른 경로 처리를 12.2 질문 2로 올림. 위치 줄을 만드는 때를 Rust가 `Ready`를 돌려줄 때로 정하고 3.3 `reader_open`·`reader_choose`, 4.4에 맞춤. `Ready`와 `Identity`에 `book`을 더함. 12.1 B 설명·추천, 5.3, 6.2 숨김 풀기를 맞춤. 4.1 색인 전 창 문구를 "한글 기준"으로 고침.
- 2026-12-16: PR #19 4회차 검증 지적 반영. 표 2의 F-1·F-5에서 S의 P가 아닌 경로(전체 해시로 확인되지 않음)의 캐시 키를 비우게 하고 "스스로 확인한 것"을 맞춤. F-2에서 `Ready` 때 들고 있던 S의 원래 위치 줄로 되돌리게 함. 검증 4회 동안 막음이 2회차부터 0건이라, 소유자 결정으로 이 두 건만 고치고 문서 검증을 끝낸다. 표 1·2의 갈래는 세팅/구현 이슈의 단위 시험 표로 넘기고, 참고 4건은 11장에 "구현 때 처리"로 옮겨 적음.
- 2026-12-16: 소유자 결정 반영. 12장 여섯 항목을 모두 추천안으로 "결정(소유자, 2026-12-16)"으로 바꿈(12.1 B, 12.2 질문 1·2 A, 12.3 A, 12.4 B, 12.5 B, 12.6 A). 12장 제목을 "결정 항목"으로 바꾸고 링크를 맞춤. 본문 4.5·5.1·5.2·5.3·6.2·6.6·7.1·7.4의 "결정 대기"·"제안" 표기를 결정으로 고침. 합칠 때 같은 바이트의 북마크는 하나만 남기게 함(표 2의 F-1, 5.3). 6.6에 하루 사본 규칙을 적음. 10장에 DATA-07·SEARCH-01·LIB-06 제목 상한 행을 더하고 OPEN-11·READ-03·LIB-04·TYPO-03 행을 맞춤. 11장의 12.1 A 전제 항목을 지움. 요구사항 READ-03, READ-04, LIB-04, LIB-06, LIB-12, OPEN-11, SEARCH-01, TYPO-03, DATA-05, DATA-07(새 행)에 반영함.
- 2026-12-16: PR #21 검증 지적 반영. 12.6 상한을 알리는 길을 IPC 계약에 더함: `SearchEvent`의 `Done.truncated`, `FolderResult.limit_reached`, 오류 코드 `font_too_large`·`input_too_long`(웹뷰 `maxlength`가 먼저 막음). 3.3·3.4·3.5, 4.5, 7.1, 7.4, 10장의 SEARCH-01·LIB-04·LIB-06·TYPO-03·NF-SEC-08 행을 맞춤. 6.6 하루 사본은 `quick_check` 통과 뒤 뒤 작업으로 만들게 함. 5.2에 F-4의 알려진 한계와 2-2·2-3에서 작품 소속을 잃는 경우를 적음. 마이그레이션과의 순서(#26)와 작품에서 빠짐 알림(#28)은 11장 "구현 때 처리"로 넘김. 12.1 반영 문구의 "빈 항목"을 고침.
- 2026-12-22: #22 세팅 반영. 13장의 `Channel` 권한과 `TS_RS_EXPORT_DIR`을 확인함으로 바꾸고 7.2를 맞춤. 2.1 의존성에 `thiserror`, `ttf-parser`(`moon-library`), rusqlite `backup`을 적음. 2.4에 `Channel` 다시 내보내기, 3.2에 명령 목록 파일과 생성 타입 검사 스크립트, 3.3에 `app_info` 값 설명을 더함.
- 2026-12-22: PR #59 검증 지적 반영. 3.2의 생성 타입 검사를 처음부터 다시 만들어 비교하는 방식으로 고치고, 생성 파일만 두는 규칙과 경로 확인 결과를 맞춤.
- 2026-12-23: #26 저장소 반영. 6.6과 11장에 하루 사본과 마이그레이션의 순서를 정해 적음. 6.3에 잘못된 키를 알리는 길, 6.4에 외래 키 규칙과 사본 이름의 N, 6.5에 `upgrade_from_released`를 더할 때, 6.6에 손으로 되돌리는 방법을 더함.
- 2026-12-23: PR #67 검증 지적 반영. 3.5에 `db_restore_failed`를 더하고 `db_corrupt`가 생기는 때를 넓힘. 6.4에 되돌리는 조건, 같은 날 두 번째 사본, 내용을 잃은 DB를 거절하는 규칙을, 6.6에 사본을 정리하는 순서와 `.tmp` 규칙을 더함.
- 2026-12-23: #23 세팅 반영. 13장의 CSP 두 항목을 확인함으로 바꾸고 7.3을 맞춤. 7.5의 정적 검사 방법, 7.6의 가림 타입과 가리는 범위, 8.2의 로그 파일 밀기, 8.3의 실행 표시 파일과 단일 인스턴스의 순서를 구현에 맞춤. 3.4에 `AppEvent`의 JSON 모양을 적음.
- 2026-12-23: #43 반영. 3.3 `app_copy_problem_report`의 반환값, 3.5 `retry`의 뜻과 `io`·`db_corrupt`·`db_restore_failed`·`network_unavailable`의 할 일 문장, 8.2 보고서의 로그 상한, 8.3 알림을 받는 곳을 구현에 맞춤.
- 2026-12-23: #70 반영. 2.3에 `library.rs`, 2.5에 저장소를 뒤 작업으로 여는 것과 열지 못했을 때, 3.3 `settings_*`의 필드 이름과 오류, 3.5 `internal`의 범위, 6.4에 첫 스키마 뒤 체크포인트, 6.6에 `MOON_PAGE_DATA_DIR`과 종료 때 WAL을 합치는 것을 적음.
- 2026-12-23: #27 반영. 2.2 `scan`이 모든 줄을 디코드하는 이유와 긴 줄 처리, 2.3에 `cache.db` 연결, 2.5에 작업 묶음과 `build_index`, 4.1에 상한을 넘는 문단을 나누는 방법, 글자 경계 맞추기, 빈 조각, `heading` 판정, 6.1에 깨진 `cache.db`를 비우는 방법을 적음.
- 2026-12-23: #34 반영. 13장의 OS 밝기 변화 항목을 확인함으로 바꿈.
- 2026-12-23: #28 반영. 3.3 `reader_open`·`reader_choose`·`reader_close`의 결과와 오류, 3.4에 `Identity.saved_byte`, `LeftWork`와 알림이 오는 순서, 4.4에 앵커 글을 견주는 때, 5.1에 앞 64KB를 해시하는 방법, 5.2에 작품·주 경로·트랜잭션·여러 세션의 규칙과 F-2에서 되돌리는 것, 7.6에 흐름의 표지 시험을 적음. 11장의 #28 항목을 정함으로 바꿈.
- 2026-12-23: #28 검증 지적 반영. 5.2에 줄을 바꾸기 전에 파일을 읽는 순서, 커밋과 세션 등록을 함께 하는 것, 경로가 옮겨졌거나 빠졌을 때의 처리를 적고, F-1을 고른 책에 열어 본 기록이 없던 경우로 좁힘. 6.2의 `book`·`book_path`·`work` 번호를 `AUTOINCREMENT`로 바꾸고 6.4에 예외를 적음.
- 2026-12-23: #35 반영. 3.3 `library_relocate`·`library_update_meta`의 결과와 오류, 3.5에 `file_in_library`, 6.2에 파일 다시 찾기와 파일 이름에서 제목·작가를 뽑는 규칙을 적음.
- 2026-12-23: #35 검증 지적 반영. 2.1에 `icu_normalizer`, 3.3 `library_remove`의 오류, 3.4 `FilesAdded.added`에 다시 넣은 책을 세는 것, 6.2에 작가를 나누는 규칙과 제목 순의 견주는 값을 적고, 7.1의 `maxlength` 설명을 3.5에 맞춤.
- 2026-12-23: #30 반영. 3.3 `reader_save_position`의 오류와 보내는 차례, 4.2에 나뉜 문단, 4.3에 조각을 빼지 않는 때, 4.4에 위치를 모아 쓰는 시간과 확인 전의 위치, 5.2의 F-2에서 Y에 적는 위치를 적고, 13장의 `caretPositionFromPoint` 항목을 확인함으로 바꿈. 검증 지적으로 3.4에 `PositionNotSaved`, 4.4에 스크롤하는 동안의 저장과 대응표를 잊는 순서를 더함. 재검증 지적으로 3.3에 `resume`과 `app_close_ready`, 3.4에 `CloseRequested`, 4.4에 다시 배치하기 전의 위치, 창을 닫을 때의 위치와 기다리는 상한, 다시 열 때 이어지는 위치를 더함.
- 2026-12-23: #29 반영. 2.3에 `files.rs`, 3.3 `library_pick_files`의 결과를 `AppEvent`로 받는 것, 3.4에 `FilesAdded`·`OpenFailed`·`FileDrag`, 7.4에 파일을 넣기 전에 보는 것과 명령줄 인자 규칙, 8.3에 단일 인스턴스 플러그인의 순서를 적음.
- 2026-12-23: #36 반영. 3.3에 `library_cancel_folder`와 `FolderResult.cancelled`, 3.4에 `FolderProgress`가 오는 때, 7.4에 깊이와 개수를 세는 법, 파일을 열지 않고 넣는 까닭을 적음.
- 2026-12-23: #36 검증 지적 반영. 7.4에 숨김 파일과 폴더를 지나가는 규칙을 적음.
- 2026-12-23: #32 반영. 3.3 `reader_open`의 `byte`·`size`, `reader_toc`의 결과, `reader_save_position`이 돌려주는 바이트, `app_take_reader_guide`를 적고, 6.2에 첫 실행 안내의 키, 8.1에 색인 실패 때 보이는 것을 적음.
- 2026-12-23: #47 반영. 7.5에 WebView2가 스스로 하는 연결과 끄는 인자, 연결 기록 시험이 보는 것을 적음.
- 2026-12-23: #33 반영. 3.3에 글꼴 명령이 돌려주는 것과 오류, 6.2에 `font` 번호를 다시 쓰는 문제, 6.3에 값의 범위와 바꾼 값을 화면에 얹는 방법, 4.4에 창을 닫을 때 설정 저장을 기다리는 것, 7.1에 웹뷰가 받지 않는 글꼴을 적음.
- 2026-12-23: #37 반영. 3.3에 `work_add`와 `reader_next_file`을 더하고 `work_create`의 제목, `work_*`의 오류, `library_list`의 `work`를 적음. 5.2에 합치기로 한 권만 남은 작품을, 6.2에 작품의 순서·소속·진행률 규칙을 적음.
- 2026-12-23: #37 검증 지적 반영. 3.3 `library_list`에 `hidden_work`와 `removed`를 적음.
- 2026-12-23: #39 반영. 3.3에 `reader_places`를 더하고 `bookmark_*`의 결과와 오류를, 6.2에 `bookmark` 번호를 다시 쓰는 것을 적음.
- 2026-12-23: #31 반영. 3.3 `window_set_fullscreen`의 오류, 4.2에 2단에서 조각의 마지막 쪽, 6.3에 `reader.turn_animation`, 7.2에 전체 화면 상태를 누가 기억하는지 적음. 검증 지적으로 4.4에 위치를 글자가 놓인 자리로 구하는 것, 그려진 글자가 없는 문단, 떠나기 전에 알리는 자리를 적고, 13장의 `caretPositionFromPoint` 항목을 고침.
- 2026-12-23: #40 반영. 2.2에 같은 글자로 보는 규칙, 3.3에 검색어를 세는 법과 요청이 뒤바뀌어 올 때의 순번, 3.4에 `SearchEvent`의 `Failed`와 결과에서 장 이름을 뺀 까닭, 3.5·7.1에 검색 칸에도 `maxlength`를 두지 않는 것을 적음.
- 2026-12-23: #38 반영. 3.3에 `reader_encoding_preview`·`reader_set_encoding`·`reader_set_unwrap`의 결과와 오류, `Ready`의 `unwrap`·`suspect`를, 5.2에 고른 값이 어느 책에 남는지를 적음. 3.4의 `EncodingSuspect`를 `Ready.suspect`로 바꿈.
- 2026-12-23: #119 반영. 3.3·3.4·5.2에 북마크의 글을 뒤에서 고치는 것과 `BookmarksChanged`를, 3.4·5.2에 여러 후보에서 고른 책의 `LeftWork`를 보내는 때와 잘못 고른 책의 주 경로·작품 자리 되돌리기, 새 기록을 시작할 때 캐시 키를 적는 규칙을, 6.1에 표가 없는 `cache.db`를, 6.2에 번호를 다시 쓰지 않는 것을, 6.6에 종료 때 `-wal`이 남는 경우를, 7.4에 Windows에서 점으로 시작하는 이름을 숨김으로 보지 않는 것을 적음.
- 2026-12-23: #44 반영. 2.3에 `window_state.rs`, 3.3에 `app_notices`와 `app_open_external`의 세 대상, 3.5에 `data_folder_missing`·`data_folder_failed`, 6.3·6.6에 `window.state`의 값과 저장하는 때, 화면 밖 창을 옮기는 규칙, 7.2에 창 상태의 권한을 적음.
- 2026-12-24: #151 반영. 4.2에 화면 읽기 프로그램이 읽는 곳을 쪽이 따라가는 방법과 한계를 적음.
- 2026-12-24: #135 반영. 2.3에 `backdrop.rs`, 3.3에 `window_show_page`, 6.6에 창을 보이기 전에 테마의 바탕색을 칠하는 것, 웹뷰를 비켜 두는 것, 화면이 테마를 받을 때까지 하는 일을 적음.
- 2026-12-24: #76 반영. 6.6에 화면의 알림이 창을 보이기보다 먼저 온 경우를 적음.
- 2026-12-25: #151 반영. 4.2에 NVDA의 이어 읽기에서는 쪽이 따라오지 않는 한계를 적음.
- 2026-12-25: #151 반영. 4.2에 화면 읽기 프로그램이 장을 넘어 읽는 방법과 한계, 이어 읽기에서 신호를 찾아본 결과, WebView2 인자를 바꾸지 않는 까닭을 적음.
- 2026-12-27: #221 반영. 3.3에 `reader_seen_end`와 `Candidate.finished`, 4.4에 다 읽은 것을 적는 때, 5.2에 새 판에서 지우는 것, 6.2에 `finished_at`과 진행률을 적음.
- 2026-12-28: #212 반영. 4.2에 화면 읽기 프로그램이 읽기 시작하는 곳을 옮기는 방법을 적음.
- 2026-12-28: #212 반영. 4.2에 NVDA가 여러 줄로 읽는 문단을 줄마다 나누는 방법을 적고, 다시 연 뒤 앞 쪽으로 돌아가던 한계를 지움.
- 2026-12-28: #204 반영. 3.3에 다음 파일을 묻는 때를, 4.2에 화면 읽기 프로그램이 책의 끝에서 다음 파일을 읽는 방법을 적음.
- 2026-12-29: #212 반영. 4.2에 내레이터가 긴 문단을 줄마다 읽는 것과 그것을 받아들인 까닭을 적음.
- 2026-12-29: #214 반영. 4.2에 화면 읽기 프로그램으로 빠르게 읽는 동안 지나온 글을 남기는 방법, 기다리는 시간과 상한의 근거, ↑·스크롤 모드의 한계를 적음. 줄마다 나눈 긴 문단(#212)에 맞춰 줄로 세는 방법을 더하고 다시 잰 값으로 고침.
- 2026-12-29: #216 반영. 4.2에 목차나 검색으로 옮기거나 막대와 패널을 닫은 뒤 읽는 곳을 옮기는 방법을 적음.
- 2026-12-30: #228 반영. 6.5의 `upgrade_from_released`를 실제 시험 이름으로 고치고, 판 2의 시험 DB를 적음.
- 2026-12-30: #227 반영. 2.4에 바꾼 단축키를 합치는 곳, 6.3에 `keys.custom`의 모양과 Rust가 보는 것, 합치는 순서를 적음.
- 2026-12-30: #238 반영. 3.3에 `library_book_chapter`를, 6.3에 `library.details`를 적음.
- 2026-12-31: #268 반영. 6.3에 이어서 바꾼 키를 저장하는 방법을 적음.
- 2026-12-31: #225 반영. 3.3에 `reader_open`이 돌려주는 `last_opened_at`과 `resumed`를, 6.2에 책을 닫거나 앱을 끝낼 때도 `updated_at`을 적는 것을 적음.
- 2026-12-31: #228 반영. 3.3에 `group_*`와 `library_list`의 `groups`를, 6.2에 `shelf_group`과 묶음의 규칙을, 6.3에 `library.view`를 적음.
- 2026-12-31: #228 반영. 3.3에 `group_put_back`과 폴더 묶음의 값을, 6.2와 7.4에 폴더를 등록하는 방법을 적음.
- 2026-12-31: #228 반영. 3.3에 `library_check_folders`, `library_resolve_folders`, `library_find_folder`를, 3.5에 `folder_without_books`를, 6.2와 7.4에 폴더의 이름이 바뀌거나 옮겨진 것을 찾는 방법을 적음.
