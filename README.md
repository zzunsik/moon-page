# moon-page

Tauri와 Rust로 만드는 데스크톱 소설 뷰어입니다.

## 상태

TXT 소설을 서재에 모아 읽던 곳에서 이어 읽을 수 있습니다. 첫 정식 버전은 v0.1.0이고, 지금까지 낸 버전은 [Releases](https://github.com/zzunsik/moon-page/releases)에 있습니다. 계속 개발하고 있습니다. 버전마다 달라진 점은 [CHANGELOG.md](CHANGELOG.md)에 적습니다.

## 설치

Windows 11(x64)용입니다. [Releases](https://github.com/zzunsik/moon-page/releases)에서 `moon-page-v<버전>-x64-setup.exe`를 받아 실행합니다. 관리자 권한은 필요 없습니다.

설치 파일에 유료 인증서로 만드는 코드 서명이 없어 "Windows의 PC 보호" 창이 뜹니다. 받은 파일이 맞는지 먼저 확인하고 **추가 정보** → **실행**을 누르세요. Windows 11의 스마트 앱 컨트롤이 켜져 있으면 실행이 막힐 수 있습니다.

- 해시: 받은 폴더에서 PowerShell을 열고(탐색기에서 폴더의 빈 곳을 오른쪽 클릭 → **터미널에서 열기**) `Get-FileHash <받은 파일>`을 실행해 릴리스 노트의 SHA-256과 견줍니다. 대문자와 소문자는 달라도 됩니다. 글자가 다르면 실행하지 말고 지우세요.
- 출처 증명: [GitHub CLI](https://cli.github.com)로 이 저장소의 릴리스 워크플로가 만든 파일인지 확인할 수 있습니다. GitHub 계정이 필요하고, 처음 한 번 `gh auth login`으로 로그인해야 합니다.

  ```powershell
  gh attestation verify <받은 파일> -R zzunsik/moon-page --signer-workflow zzunsik/moon-page/.github/workflows/release.yml
  ```

새 버전은 지우지 않고 그대로 설치하면 됩니다. 앞 버전을 제거할지 묻는 화면이 나오면 골라져 있는 **설치하기 전에 제거하기**를 그대로 두고 넘어가세요. 이어서 뜨는 지우는 화면에서 **애플리케이션 데이터 삭제하기**를 켜지 않으면 서재와 읽던 곳은 남습니다. **제거하지 않기**를 골라도 됩니다.

앱만 지울 때도 서재와 읽던 곳은 남습니다. 함께 지우려면 지우는 화면에서 **애플리케이션 데이터 삭제하기**를 켭니다.

## 준비물

정식 지원 OS는 Windows뿐입니다([기술 스택 1절](docs/tech-stack.md)).

| 도구           | 버전               | 비고                                                                                                                                     |
| -------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Rust (rustup)  | 1.100.1            | `rust-toolchain.toml`이 고정한다. rustup만 깔면 처음 빌드할 때 이 버전과 rustfmt·clippy를 받는다                                         |
| Node.js        | 26.15.0 (`.nvmrc`) | npm 11이 같이 깔린다                                                                                                                     |
| cargo-nextest  | 최신               | `cargo install cargo-nextest --locked` ([공식 문서](https://nexte.st/docs/installation/from-source/)). `--locked` 없이는 설치되지 않는다 |
| tauri-driver   | 2.2.0              | `cargo install tauri-driver --version 2.2.0 --locked`. 실제 앱 연기 시험에 쓴다. msedgedriver는 시험이 WebView2 버전에 맞춰 받는다       |
| cargo-about    | 0.9.3              | `cargo install cargo-about --version 0.9.3 --locked`. 설치 파일을 만들 때만 쓴다                                                         |
| Docker Desktop | 최신               | 스크린샷 비교에 쓴다. Linux 컨테이너 모드로 켜 둔다. 없으면 그 단계만 건너뛰고 CI가 확인한다                                             |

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
npx playwright install --only-shell chromium
```

둘째 줄은 화면 시험용 브라우저를 받습니다. Playwright 버전이 바뀌면 다시 실행합니다.

| 할 일                            | 명령                                                             |
| -------------------------------- | ---------------------------------------------------------------- |
| 개발 모드로 앱 실행              | `npm run tauri dev`                                              |
| 디버그 빌드(설치 파일 없이)      | `npm run tauri build -- --debug --no-bundle`                     |
| 설치 파일 만들기(Windows)        | `npm run build:installer`([docs/release.md](docs/release.md))    |
| 전체 검사                        | `npm run check`                                                  |
| 화면 시험만                      | `npm run test:ui`                                                |
| 스크린샷 비교만                  | `npm run test:ui:shots`                                          |
| 스크린샷 기준 이미지 다시 만들기 | `npm run ui:update-shots`([AGENTS.md](AGENTS.md) "화면 작업")    |
| 실제 앱 연기 시험만              | `npm run test:smoke`                                             |
| 프론트엔드만 브라우저로 보기     | `npm run dev` (IPC가 없어 "서재를 불러오지 못했습니다"가 나온다) |

`npm run check`는 아래를 순서대로 돌리고, 하나라도 실패하면 멈춥니다.

1. `cargo fmt --all --check`
2. `cargo clippy --workspace --all-targets --locked -- -D warnings`
3. `cargo nextest run --workspace --locked --retries 0` (자동 재시도 끔. `.config/nextest.toml`)
4. `cargo test --workspace --doc --locked` (nextest는 doctest를 돌리지 않는다)
5. `node scripts/ipc-types-check.mjs` (`src/lib/ipc/types/`의 생성 파일을 처음부터 다시 만들어 git에 있는 것과 같은지 본다)
6. `eslint .`
7. `prettier --check .`
8. `svelte-check --fail-on-warnings`
9. `vitest run`
10. `vite build`
11. `node --test "scripts/*.test.mjs"` (test-guard, 식별 정보 스캔·pre-push 훅, 변경 기록과 릴리스, CI 설정 자체 테스트)
12. `playwright test` (axe-core 접근성, 키보드, 테마, 글꼴)
13. `node scripts/ui-shots.mjs` (고정한 Linux 이미지 안의 브라우저로 찍어 기준 이미지와 비교. Docker가 없으면 건너뛴다)
14. `node scripts/smoke.mjs` (앱을 디버그로 빌드해 띄우고 책 열기, 위치 복원, 닫기 등을 확인. macOS에서는 건너뛴다. Windows에서는 관리자 권한이 아닌 터미널에서 돌린다)

CI(`.github/workflows/ci.yml`)도 같은 npm 스크립트를 부릅니다. nextest만 `--profile ci`로 돌고, 연기 시험은 `app-build`가 만든 앱을 씁니다([AGENTS.md](AGENTS.md) "검사 명령").

빌드 결과는 저장소 루트의 `target/`에 생깁니다(Cargo 워크스페이스).

## 구조

| 경로                                     | 내용                                           |
| ---------------------------------------- | ---------------------------------------------- |
| `src/`                                   | 웹 화면(Svelte 5 + TypeScript)                 |
| `src-tauri/`                             | Tauri 앱. IPC 명령과 앱 수명 주기              |
| `src-tauri/capabilities/`                | 웹뷰에 허용하는 권한                           |
| `Cargo.toml`                             | Cargo 워크스페이스                             |
| `crates/moon-text/`                      | 순수 텍스트 처리(인코딩, 문단, 장, 검색, 해시) |
| `crates/moon-library/`                   | 서재 저장, 열기 흐름, 뒤 작업                  |
| `src/lib/ipc/`                           | IPC 명령 래퍼와 Rust에서 만든 타입(`types/`)   |
| `src/lib/theme/`, `src/lib/components/`  | 디자인 토큰과 테마, 공통 부품                  |
| `public/`                                | 앱에 넣는 글꼴과 라이선스                      |
| `tests/ui/`, `tests/smoke/`              | 화면 시험과 기준 이미지, 실제 앱 연기 시험     |
| `src-tauri/windows/`, `tests/installer/` | Windows 설치기 설정과 설치 시험                |
| `changelog.d/`, `docs/releases/`         | 다음 릴리스의 변경 기록 조각, 릴리스 노트      |

## 문서

- 작업 계획과 진행 상황: [이슈](https://github.com/zzunsik/moon-page/issues)
- 작업 규칙(사람과 코딩 에이전트 공통): [AGENTS.md](AGENTS.md)
- 코드·테스트 규칙: [docs/code-conventions.md](docs/code-conventions.md), [docs/testing.md](docs/testing.md)
- 화면 검토 기준: [docs/ui.md](docs/ui.md)
- 설치 파일과 릴리스: [docs/release.md](docs/release.md)
- 조사·설계 문서: [`docs/`](docs/)
- 보안 문제 제보: [SECURITY.md](SECURITY.md)

## 라이선스

[MIT](LICENSE)

앱에 넣는 글꼴은 SIL Open Font License 1.1을 따릅니다: [마루 부리](public/licenses/MaruBuri-OFL.txt)(네이버), [Pretendard](public/licenses/Pretendard-OFL.txt)(길형진). Pretendard의 바탕이 된 글꼴(Adobe, Inter, M+)의 저작권 고지는 [따로 넣었습니다](public/licenses/Pretendard-sources-OFL.txt).
