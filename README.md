# moon-page

Tauri와 Rust로 만드는 데스크톱 소설 뷰어입니다.

## 상태

개발 초기입니다. 지금은 앱 이름과 버전을 보여 주는 시작 화면만 있습니다.

## 준비물

정식 지원 OS는 Windows뿐입니다([기술 스택 1절](docs/tech-stack.md)).

| 도구          | 버전               | 비고                                                                                                                                     |
| ------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Rust (rustup) | 1.100.1            | `rust-toolchain.toml`이 고정한다. rustup만 깔면 처음 빌드할 때 이 버전과 rustfmt·clippy를 받는다                                         |
| Node.js       | 26.15.0 (`.nvmrc`) | npm 11이 같이 깔린다                                                                                                                     |
| cargo-nextest | 최신               | `cargo install cargo-nextest --locked` ([공식 문서](https://nexte.st/docs/installation/from-source/)). `--locked` 없이는 설치되지 않는다 |

OS별 의존성은 [Tauri 준비물 문서](https://v2.tauri.app/start/prerequisites/)를 따릅니다.

- Windows
  - Microsoft C++ Build Tools: "C++를 사용한 데스크톱 개발" 워크로드
  - WebView2 런타임: Windows 10(1803 이상)과 11에는 기본으로 들어 있다
  - Rust는 MSVC 툴체인(`x86_64-pc-windows-msvc`)을 쓴다
- Linux(정식 지원 아님): `libwebkit2gtk-4.1-dev`, `build-essential`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev` 등. 배포판별 목록은 위 문서를 본다
- macOS(정식 지원 아님): Xcode 또는 Xcode Command Line Tools

## 명령

처음 한 번 의존성을 받습니다. 이때 git pre-push 훅(식별 정보 스캔)도 켜집니다. push하려면 금지어 목록 파일이 필요합니다([AGENTS.md](AGENTS.md) "식별 정보 스캔").

```sh
npm ci
```

| 할 일                        | 명령                                                             |
| ---------------------------- | ---------------------------------------------------------------- |
| 개발 모드로 앱 실행          | `npm run tauri dev`                                              |
| 디버그 빌드(설치 파일 없이)  | `npm run tauri build -- --debug --no-bundle`                     |
| 릴리스 빌드(설치 파일 포함)  | `npm run tauri build`                                            |
| 전체 검사                    | `npm run check`                                                  |
| 프론트엔드만 브라우저로 보기 | `npm run dev` (IPC가 없어 버전은 "불러오지 못했습니다"로 나온다) |

`npm run check`는 아래를 순서대로 돌리고, 하나라도 실패하면 멈춥니다.

1. `cargo fmt --all --check`
2. `cargo clippy --workspace --all-targets --locked -- -D warnings`
3. `cargo nextest run --workspace --locked --retries 0` (자동 재시도 끔. `.config/nextest.toml`)
4. `cargo test --workspace --doc --locked` (nextest는 doctest를 돌리지 않는다)
5. `eslint .`
6. `prettier --check .`
7. `svelte-check --fail-on-warnings`
8. `vitest run`
9. `vite build`
10. `node --test "scripts/*.test.mjs"` (test-guard, 식별 정보 스캔·pre-push 훅, CI 설정 자체 테스트)

CI(`.github/workflows/ci.yml`)도 같은 npm 스크립트를 부릅니다. nextest만 `--profile ci`로 돕니다([AGENTS.md](AGENTS.md) "검사 명령").

빌드 결과는 저장소 루트의 `target/`에 생깁니다(Cargo 워크스페이스).

## 구조

| 경로                      | 내용                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `src/`                    | 웹 화면(Svelte 5 + TypeScript)                                                                                     |
| `src-tauri/`              | Tauri 앱. IPC 명령과 앱 수명 주기                                                                                  |
| `src-tauri/capabilities/` | 웹뷰에 허용하는 권한                                                                                               |
| `Cargo.toml`              | Cargo 워크스페이스. 순수 로직 크레이트를 나눌지는 [#10](https://github.com/zzunsik/moon-page/issues/10)에서 정한다 |

## 문서

- 작업 계획과 진행 상황: [이슈](https://github.com/zzunsik/moon-page/issues)
- 작업 규칙(사람과 코딩 에이전트 공통): [AGENTS.md](AGENTS.md)
- 코드·테스트 규칙: [docs/code-conventions.md](docs/code-conventions.md), [docs/testing.md](docs/testing.md)
- 조사·설계 문서: [`docs/`](docs/)
- 보안 문제 제보: [SECURITY.md](SECURITY.md)

## 라이선스

[MIT](LICENSE)
