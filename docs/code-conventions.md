# 코드 규칙

소스를 고치기 전에 읽는다. 지금 저장소의 설정과 코드에서 확인한 규칙만 적는다. 새 규칙은 설정 파일이나 코드로 확인할 수 있게 된 뒤에 더한다.

- 상태: 첫 판(#4, 2026-12-21). 근거 파일을 괄호에 적었다.

## 공통

- 줄바꿈은 LF다. Windows 전용 스크립트(`.bat`, `.cmd`, `.ps1`)만 CRLF다(`.gitattributes`).
- 주석과 문서 주석은 한국어로 쓴다. 왜 그렇게 했는지와 지우면 안 되는 이유를 적는다(`src-tauri/src/main.rs`, `src-tauri/build.rs`, `vite.config.ts`).
- 근거가 되는 외부 문서는 주석에 링크로 남긴다(`Cargo.toml`, `src-tauri/Cargo.toml`, `vite.config.ts`).
- 버전은 정확히 고정한다. npm은 `save-exact=true`, `engine-strict=true`(`.npmrc`), Rust 툴체인은 `rust-toolchain.toml`의 `1.100.1`, Node는 `.nvmrc`. 근거는 docs/tech-stack.md "버전 고정 방식 정리".
- 검사는 `npm run check` 하나로 돈다(AGENTS.md "검사 명령"). 경고도 실패로 다룬다: clippy `-D warnings`, svelte-check `--fail-on-warnings`.

## Rust

- 에디션 2024, `rust-version = "1.100"`, 워크스페이스 공통 값은 `[workspace.package]`에 두고 크레이트는 `.workspace = true`로 받는다(`Cargo.toml`, `src-tauri/Cargo.toml`).
- 포맷은 rustfmt 기본값이다. `rustfmt.toml`이 없다.
- clippy는 기본 린트 묶음을 `-D warnings`로 돌린다. `[lints]`에는 아래의 Cargo 린트 하나만 있다.
- `moon-text`와 `moon-library`에서는 시험이 아닌 코드에 `unwrap()`을 쓰지 않는다(두 크레이트의 `lib.rs`, `clippy.toml`).
- 네트워크 API(`std::net`, `ureq`)는 `src-tauri/src/update.rs`에서만 쓰고, 그 파일에만 `#[allow(clippy::disallowed_methods, clippy::disallowed_types)]`를 단다. `Cargo.toml`의 `[lints]`에서도 이 린트의 수준을 정하지 않는다(`clippy.toml`, `scripts/security-check.mjs`). `ureq`를 올리면 `clippy.toml`에 새 함수가 빠지지 않았는지 보고, 더한 항목은 `src-tauri/tests/network_lints.rs`에도 적는다.
- 로그는 `log` 매크로로 남긴다. 경로, 파일 이름, 제목, 작가, 본문, 검색어는 `moon_library::redact::Redacted`로 감싸고, `io::Error`는 `kind()`만 적는다(`src-tauri/src/logging.rs`).
- 뒤 작업은 `moon_library::jobs::JobRunner`에 맡긴다. 취소해야 하는 것은 `JobGroup`에 맡기고 그 묶음을 버려 취소한다(`src-tauri/src/commands/library.rs`의 `FolderJob`). 책에 딸린 작업은 그 책의 `JobGroup`에 맡기고 블록마다 `Cancel`을 본다. 작업이 패닉하면 그 작업의 `join()`만 실패한다(`crates/moon-library/src/jobs.rs`).
- 책과 경로는 `crates/moon-library/src/store/books.rs`에서만 바꾸고, 한 갈래를 트랜잭션 하나로 한다. 열린 책과 저장소를 함께 잠글 때는 저장소를 먼저 잠근다(`crates/moon-library/src/open.rs`의 `Reader`).
- 공개 함수에는 `///` 문서 주석을 단다. 패닉할 수 있으면 `# Panics` 절을 둔다. 값을 돌려주기만 하는 함수에는 `#[must_use]`를 붙인다(`src-tauri/src/lib.rs`).
- 문서 주석의 예제(doctest)는 `cargo test --doc`으로 돈다(`npm run test:rust`).
- 라이브러리 크레이트 이름은 바이너리와 겹치지 않게 `_lib`를 붙인다: `moon_page_lib`(`src-tauri/Cargo.toml`).
- 크레이트 의존 방향은 `src-tauri` → `moon-library` → `moon-text`다. `moon-text`와 `moon-library`는 `tauri`를 의존하지 않는다(`Cargo.toml`, `crates/*/Cargo.toml`).
- 쓰지 않는 의존성 경고(`cargo::unused_dependencies`)는 구현 이슈가 의존성을 쓸 때까지 끈다(`Cargo.toml`의 `[workspace.lints.cargo]`).
- IPC 명령은 `src-tauri/src/commands/`에 화면별 파일로 둔다. 명령을 더하거나 이름을 바꾸면 `src-tauri/src/ipc/command_names.rs`(`build.rs`가 읽는 목록), `lib.rs`의 `generate_handler!`, `capabilities/`, `src/lib/ipc/commands.ts`를 함께 바꾼다. 목록과 `commands.ts`가 어긋나면 Rust 시험이 실패한다(`src-tauri/src/ipc/mod.rs`).
- IPC로 나가는 타입은 `src-tauri/src/ipc/`에만 두고 `#[derive(Serialize, TS)]`와 `#[ts(export)]`를 붙인다. 바꾸거나 지우면 `npm run check:ipc-types`를 돌려 `src/lib/ipc/types/`에서 바뀌거나 지워진 파일을 함께 커밋한다. 이 폴더에는 생성 파일만 두고 손으로 고치지 않는다(`scripts/ipc-types-check.mjs`). 웹뷰는 capabilities에서 허용한 명령만 부를 수 있다(`src-tauri/build.rs`, `src-tauri/capabilities/default.json`).
- `src-tauri/src/main.rs`의 `windows_subsystem` 속성은 릴리스 빌드에서 콘솔 창을 막는다. 지우지 않는다.

## TypeScript·Svelte

- Svelte 5, `<script lang="ts">`(`src/App.svelte`).
- `class:` 지시어와 `{@const}`를 쓰지 않는다. Svelte 5.62부터 지원 중단 경고가 나와 `svelte-check`가 실패한다. `class={['칸', { picked }]}`와 `{const x = $derived(…)}`를 쓴다(`BookCard.svelte`, `Article.svelte`).
- TypeScript는 `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`를 켠다(`tsconfig.json`). 타입만 가져올 때는 `import type`을 쓴다(`verbatimModuleSyntax`).
- 포맷은 Prettier: 작은따옴표, 한 줄 100자, Svelte 플러그인(`.prettierrc.json`). `docs/`와 `.github/`는 손으로 정리한 문서라 Prettier 검사에서 뺀다(`.prettierignore`).
- 린트는 ESLint flat config: `@eslint/js` 권장, `typescript-eslint` 권장, `eslint-plugin-svelte` 권장, Prettier와 겹치는 규칙 끔(`eslint.config.js`).
- Rust 명령 호출은 `src/lib/ipc/commands.ts`의 함수로 감싼다. `@tauri-apps/api/core`는 이 파일에서만 가져온다(`eslint.config.js`의 `no-restricted-imports`). `invoke`에는 명령 이름을 문자열로 바로 적는다. Rust 시험이 그 이름을 읽는다.
- `src/`에서 `fetch`, `XMLHttpRequest`, `WebSocket` 같은 네트워크 API를 쓰지 않는다(`eslint.config.js`의 `no-restricted-globals`, `scripts/eslint-network.test.mjs`). 이 규칙을 `eslint-disable`로 끄면 `scripts/security-check.mjs`가 실패한다.
- 값이 고정된 `style="…"` 속성을 쓰지 않는다. 배포 CSP 위반으로 기록된다. 클래스나 `style:` 지시어를 쓴다(docs/architecture.md 13장).
- 채널은 `src/lib/ipc/channels.ts`의 `openChannel`로 만든다.
- `{@html}`을 쓰지 않는다(`eslint.config.js`의 `svelte/no-at-html-tags`).
- 화면 문구는 `src/lib/strings/ko.ts`에만 두고 `text('키')`로 쓴다. 키 이름 규칙은 그 파일 머리에 있다. `.svelte`에 한글을 직접 쓰면 `src/lib/strings/ko.test.ts`가 실패한다(주석은 괜찮다).
- 색·글자 크기·간격·모서리는 `src/lib/theme/tokens.css`의 변수를 쓴다. 색 값은 DESIGN.md 3.1절 표와 같아야 한다(`src/lib/theme/tokens.test.ts`).
- 테마의 바탕색(`--bg`), 고친 적 없는 사용자 색, 테마를 고르는 규칙은 Rust에도 있다(`src-tauri/src/backdrop.rs`). 고치면 `tests/fixtures/backdrops.json`까지 함께 고친다. 한쪽만 고치면 `backdrop.rs`나 `src/lib/theme/backdrop.test.ts`의 시험이 실패한다.
- `<html data-theme>`이 없는 동안에는 바탕이 비어 있다(`tokens.css`). `main.ts`는 `applySavedTheme`(`src/lib/startup.ts`)으로 테마를 정한 뒤에 화면을 붙인다.
- 테마는 `setTheme`으로 바꾼다. `<html data-theme>`을 다른 곳에서 고치지 않는다(`src/lib/theme/theme.ts`). 지금 보이는 테마는 `activeTheme`에서 읽는다(`src/lib/state/theme.svelte.ts`). 본문이 아닌 패널과 대화 상자에는 `data-theme={activeTheme.base}`를 붙여 사용자 색에서도 읽히게 한다(`src/App.svelte`).
- 설정은 `settings.current`에서 읽고 `settings.save`로 바꾼다. 실패를 알리고 되돌리는 일은 `save`가 한다(`src/lib/state/settings.svelte.ts`).
- 글꼴 파일은 원 배포처의 것을 고치지 않고 쓴다(`src/lib/theme/fonts.css`, `fonts.test.ts`).
- 잡은 오류는 `alerts.show(오류, { on, background })`로 알린다. 주 단추가 할 일은 `on`으로 넘기고, 뒤에서 하던 일의 오류는 `background: true`로 띠에 보인다(`src/lib/state/alerts.svelte.ts`).
- 화면은 `view.openBook(책)`과 `view.showLibrary()`로 바꾼다. 서재에서 들어가 있는 칸은 `view.current.path`에 바깥부터 차례로 있고, `view.enter`와 `view.leaveTo`로 바꾼다. 책을 닫으면 그 자리로 돌아온다. 지금 화면은 `view.current`에서 읽는다. 화면이 사라지기 전에 할 일은 `view.beforeLeave`로 넘긴다(`src/lib/state/view.svelte.ts`).
- 끝난 일을 알릴 때는 `toasts.show`를 쓴다. 행동 단추(`action`)가 있거나 `stays`면 닫을 때까지 남는다. `passing`이면 행동 단추가 있어도 10초 뒤에 사라지고 다른 알림 뒤에 선다(`src/lib/state/toasts.svelte.ts`).
- 기본 단축키는 `src/lib/keys/key-map.ts`에만 적는다. DESIGN.md 10장 표와 어긋나면 `key-map.test.ts`가 실패한다.
- 화면에서는 사용자가 바꾼 키가 든 `keys.current`(`src/lib/state/keys.svelte.ts`)를 쓴다. 키를 듣는 곳은 `keys.current.actionOf`로 동작을 얻고, 툴팁과 문장은 `keys.current.keyText`로 표기를 얻는다. `key-map.ts`가 내보내는 `actionOf`, `keyText`, `sections`는 기본 키라 시험에서만 쓴다. 키는 없을 수 있으므로(`null`) 그때의 문구를 둔다. 문장에 넣는 키의 조사는 `ko.ts`의 `keyAsObject`("을/를")와 `keyAsMeans`("로/으로")로 붙인다.
- 초점이 있는 부품에 키를 넘길지는 동작 이름이 아니라 키의 종류로 가른다. 같은 동작에 다른 키를 넣을 수 있다(`src/lib/reader/keys.ts`의 `yieldsToControl`, `key-map.ts`의 `isEditing`).
- 한글 조합을 끝낸 키는 `src/lib/keys/composed-key.ts`가 뗄 때까지 창에서 한 번에 막는다. 부품은 조합 중의 키(`isComposing`)만 본다. 시험은 `tests/ui/ime.ts`로 입력기의 순서를 그대로 보낸다.
- 누르고 있는 Enter와 Space는 `src/lib/keys/held-press.ts`가 창에서 한 번에 막는다. 부품에서 `event.repeat`를 따로 막지 않는다. 누르고 있으면 되풀이해야 하는 단추에는 `data-repeats`를 단다(`Stepper.svelte`).
- 끝까지 스크롤했는지는 `isAtBottom`으로 본다. `scrollTop`만 소수라 1px로 비교하면 화면 배율에 따라 틀린다(`src/lib/reader/scroll-end.ts`).
- 대화 상자는 `<dialog>`를 `src/lib/modal.ts`의 `showModal`로 띄운다. `dialog.showModal()`을 직접 부르면 뒤 화면이 스크롤된다(#234). 새로 만들면 `tests/ui/dialogs.test.ts`의 목록에도 더한다. 대화 상자가 떠 있을 수 있을 때 뒤 화면의 초점을 옮기려면 `afterModals`로 미룬다. 떠 있는 동안에는 뒤 화면이 초점을 받지 못하고, 닫히지 않은 채 치워진 대화 상자에서는 `close` 이벤트가 오지 않는다(#289).
- 단추, 도구 막대, 슬라이더, 스위치, 고르기 상자는 `src/lib/components/`의 부품을 쓴다.
- 빌드 대상은 WebView2(Chromium) 기준 `chrome120`(`vite.config.ts`).

## scripts/

- CI와 저장소 관리용 Node 스크립트는 `scripts/*.mjs`에 둔다. Node 내장 모듈만 쓴다(`scripts/test-guard.mjs`, `scripts/identifier-scan.mjs`). ESLint 설정을 시험하는 `scripts/eslint-network.test.mjs`만 `eslint`를 가져온다. 화면과 실제 앱을 재는 `scripts/perf-web.mjs`와 `scripts/perf-app.mjs`는 브라우저 도구를 쓴다.
- 보안 설정(CSP, capabilities)과 네트워크 크레이트의 정한 값은 `scripts/security-check.mjs`에 있다. 값을 바꾸려면 docs/architecture.md 7장의 결정을 먼저 고친다.
- 스크립트마다 `scripts/<이름>.test.mjs` 자체 테스트를 두고 `npm run test:scripts`(`node --test`)로 돌린다.
- `import.meta.main`을 보고 시작하는 스크립트는 `./node-version.mjs`를 맨 먼저 가져온다. 이 값이 없는 낮은 Node에서 아무 일도 하지 않고 성공으로 끝나는 것을 막는다(`scripts/node-version.test.mjs`).
- 종료 코드: 0 통과, 1 검사 실패, 2 사용법·git 오류. 식별 정보 스캔은 금지어 목록 파일이 없을 때도 push를 막으려고 1을 낸다(`scripts/identifier-scan.mjs`).
- git 훅은 `.githooks/`에 두고 내용은 `scripts/`의 Node 스크립트를 부르기만 한다(`.githooks/pre-push`).
