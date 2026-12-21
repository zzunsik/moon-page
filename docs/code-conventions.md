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
- clippy는 기본 린트 묶음을 `-D warnings`로 돌린다. `clippy.toml`과 `[lints]` 설정은 없다.
- 공개 함수에는 `///` 문서 주석을 단다. 패닉할 수 있으면 `# Panics` 절을 둔다. 값을 돌려주기만 하는 함수에는 `#[must_use]`를 붙인다(`src-tauri/src/lib.rs`).
- 문서 주석의 예제(doctest)는 `cargo test --doc`으로 돈다(`npm run test:rust`).
- 라이브러리 크레이트 이름은 바이너리와 겹치지 않게 `_lib`를 붙인다: `moon_page_lib`(`src-tauri/Cargo.toml`).
- IPC 명령은 `src-tauri/src/lib.rs`의 `commands` 모듈에 두고, 이름을 바꾸면 `build.rs`의 명령 목록과 `capabilities/`도 바꾼다. 웹뷰는 capabilities에서 허용한 명령만 부를 수 있다(`src-tauri/build.rs`, `src-tauri/capabilities/default.json`).
- `src-tauri/src/main.rs`의 `windows_subsystem` 속성은 릴리스 빌드에서 콘솔 창을 막는다. 지우지 않는다.

## TypeScript·Svelte

- Svelte 5, `<script lang="ts">`(`src/App.svelte`).
- TypeScript는 `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`를 켠다(`tsconfig.json`). 타입만 가져올 때는 `import type`을 쓴다(`verbatimModuleSyntax`).
- 포맷은 Prettier: 작은따옴표, 한 줄 100자, Svelte 플러그인(`.prettierrc.json`). `docs/`와 `.github/`는 손으로 정리한 문서라 Prettier 검사에서 뺀다(`.prettierignore`).
- 린트는 ESLint flat config: `@eslint/js` 권장, `typescript-eslint` 권장, `eslint-plugin-svelte` 권장, Prettier와 겹치는 규칙 끔(`eslint.config.js`).
- Rust 명령 호출은 `src/lib/`의 함수로 감싼다. 화면 컴포넌트는 `invoke`를 직접 부르지 않는다(`src/lib/app-version.ts`, `src/App.svelte`).
- 빌드 대상은 WebView2(Chromium) 기준 `chrome120`(`vite.config.ts`).

## scripts/

- CI와 저장소 관리용 Node 스크립트는 `scripts/*.mjs`에 둔다. Node 내장 모듈만 쓴다(`scripts/test-guard.mjs`, `scripts/identifier-scan.mjs`).
- 스크립트마다 `scripts/<이름>.test.mjs` 자체 테스트를 두고 `npm run test:scripts`(`node --test`)로 돌린다.
- 종료 코드: 0 통과, 1 검사 실패, 2 사용법·git 오류. 식별 정보 스캔은 금지어 목록 파일이 없을 때도 push를 막으려고 1을 낸다(`scripts/identifier-scan.mjs`).
- git 훅은 `.githooks/`에 두고 내용은 `scripts/`의 Node 스크립트를 부르기만 한다(`.githooks/pre-push`).
