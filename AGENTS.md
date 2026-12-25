# moon-page 작업 규칙

사람과 코딩 에이전트가 함께 지키는 규칙이다. `CLAUDE.md`는 이 파일을 가리키기만 한다. 근거와 처음 결정은 [#4](https://github.com/zzunsik/moon-page/issues/4)에 있다.

## 이슈부터 시작

- 모든 변경(기능, 버그, 리팩터링, 테스트, 빌드 설정, 문서)은 GitHub 이슈부터 만든다. 같은 범위의 열린 이슈가 있으면 그것을 쓴다.
- 서로 독립된 작업은 이슈와 PR을 나눈다.
- 라벨은 GitHub 기본 영어 라벨(`enhancement`, `bug`, `documentation`)과 `chore`를 쓴다. 맞는 것이 없을 때만 영어로 새로 만든다.
- 요구사항이 정해지지 않은 기능은 구현 이슈로 만들지 않는다.

## 작업 계획(brief)과 승인

- 구현 이슈 본문(또는 이슈 댓글)에 다음을 적는다. 소유자가 승인하기 전에는 코드를 쓰지 않는다.
  - 범위와 비범위
  - 검증 케이스: 입력 → 기대 결과
  - 바뀔 곳(파일·모듈)
  - 검증 명령
- 검증 세션은 이 내용을 기준으로 판정한다.

## 세션과 워크트리 분리

- 메인 채팅 세션은 조율만 한다. 이슈 작성, 워크트리 생성, 작업 세션 시작, 결과 취합, 머지 판단을 맡고 코드를 직접 고치지 않는다.
- 구현 세션
  - 위치: `../moon-page-worktrees/<이슈번호>-<요약>`
  - 최신 `origin/develop`에서 `--no-track`으로 브랜치를 만든다: `git fetch && git worktree add --no-track -b <브랜치> ../moon-page-worktrees/<이슈번호>-<요약> origin/develop`
  - 새 세션에서 시작하고, 입력은 이슈 본문(승인된 작업 계획 포함)과 `AGENTS.md`뿐이다.
  - 끝나면 push하고 PR을 연 뒤 인계 보고를 남긴다.
- 검증 세션
  - 위치: `../moon-page-worktrees/<이슈번호>-verify`
  - PR 브랜치를 `git worktree add --detach <경로> origin/<브랜치>`로 받는다. 같은 브랜치는 두 워크트리에서 동시에 체크아웃할 수 없다.
  - 새 세션에서 시작한다. 구현 세션의 대화와 요약은 넘기지 않는다. 입력은 이슈의 작업 계획과 완료 기준, PR diff, `AGENTS.md`뿐이다.
  - 코드를 고치지 않는다.
  - 하는 일
    - 검사 명령을 실행한다.
    - 완료 기준을 항목별로 확인한다.
    - 실제 앱을 띄워 확인한다. 화면 작업이면 `docs/ui.md`의 검토 기준을 따른다.
    - 테스트 품질을 본다(아래 "테스트").
    - 바뀐 코드와 문서가 모순되지 않는지 본다.
  - 결과는 PR 댓글로 남긴다(아래 "지적 형식").
- 수정이 필요하면 구현 세션(또는 새 구현 세션)이 고친다. 고친 뒤에는 새 검증 세션에서 다시 검증한다.
- PR이 머지되면 두 워크트리를 지운다. 지우기 전에 push하지 않은 커밋(`git log origin/<브랜치>..HEAD`)과 커밋하지 않은 변경(`git status`)이 없는지 확인한다. 그다음 `git worktree remove <경로>`.

### Rust 빌드 폴더(`target/`)

- 공유 타깃 폴더(`CARGO_TARGET_DIR`)를 쓰지 않는다. 워크트리마다 자기 `target/`을 쓴다.
  - 구현·검증 세션이 동시에 빌드하면 공유 폴더는 Cargo 잠금 때문에 서로 기다린다.
  - 브랜치마다 의존성이 달라 공유해도 다시 빌드가 잦다.
- 정리: `target/`은 무시 파일이라 `git worktree remove`가 워크트리와 함께 지운다. 메인 체크아웃의 `target/`은 커지면 `cargo clean`으로 지운다.
- 디스크가 모자라게 되면 공유로 바꾸는 것을 다시 정한다.

## 역할별 쓰기 범위

| 역할                 | 고칠 수 있는 것                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 테스트 담당          | 테스트 파일만. 아래 "테스트 파일"                                                                                                   |
| 구현 담당            | 테스트 파일이 아닌 것. 기존 테스트는 고치지 않는다. 동작을 일부러 바꿔 기존 테스트를 고쳐야 하면 "테스트 기대값 변경" 절차를 따른다 |
| 검증 담당, 조사 담당 | 없음. 읽기만 한다                                                                                                                   |

테스트 파일

- Rust: `tests/` 폴더 아래의 `.rs`, `#[cfg(test)] mod tests;`로 뺀 `tests.rs`, `.rs` 파일 안의 `#[cfg(test)] mod … { }` 블록
- TypeScript: `src/**/*.test.ts`, `scripts/*.test.mjs`
- 화면 시험과 연기 시험: `tests/ui/`(기준 이미지 포함), `tests/smoke/`, `tests/installer/`
- 고정 파일: `tests/fixtures/` 아래(어느 폴더의 `tests/fixtures/`든)
- 목 응답: `src/lib/ipc/mock/` 아래. 역할별 쓰기 범위에만 해당한다. test-guard는 이 폴더의 변경을 판정하지 않으므로 검증 세션이 diff에서 본다.

범위 밖 파일을 고친 것을 발견하면 변경을 지우지 않는다. 멈추고 diff를 그대로 둔 채, 그 파일을 맡을 역할을 보고한다.

## 인계 보고 형식

작업 세션이 끝날 때 PR 댓글이나 메인 세션에 남긴다.

```
한 것:
안 한 것과 이유:
확인하지 못한 것:
다음 담당: <역할>: <할 일 — 파일:줄> | 없음
```

## 지적 형식

검증 결과는 이 형식으로 쓴다.

- 지적 한 건: `파일:줄 · blocking|non-blocking · 문제 · 근거 · 제안`
- 근거 단계: 1 주장 → 2 코드 위치(파일:줄) → 3 테스트나 명령 결과 → 4 재현 절차 → 5 실행 중인 앱에서 재현
  - 2단계에 못 미친 지적은 `unproven`으로 따로 적고 수정 요구로 보내지 않는다.
- 근거 없는 취향 지적은 non-blocking으로도 내지 않는다.
- 확인한 뒤 문제없던 항목은 `Cleared` 목록에 적는다.

## 흐름 불변식

- blocking 지적이 남은 채로 완료할 수 없다.
- 수정하면 검사 명령과 재검증을 다시 거친다.
- 원격 CI 결과를 확인하지 못했으면 "완료"가 아니라 "미검증"으로 보고한다.
- 같은 원인으로 같은 실패가 2번 반복되면 더 고치지 않고 소유자에게 넘긴다.

## 브랜치, 커밋, PR

- 브랜치
  - `develop`: 기본 브랜치. 평소 작업이 모인다.
  - `main`: 릴리스한 상태만 담는다.
  - 작업 브랜치: `feat|fix|chore/<이슈번호>-<요약>`
  - `hotfix/*`: `main`에서 갈라지고 `main`으로 PR을 보낸다.
  - `develop`과 `main`은 저장소 ruleset으로 보호한다. PR과 필수 검사 `ci-passed` 없이는 머지할 수 없다. 자세한 값은 아래 "저장소 설정"에 있다.
- 커밋
  - 형식: `<종류>: <한국어 요약> (#이슈번호)`. 본문에 무엇을 왜 바꿨는지 적는다.
  - 파일을 하나씩 골라 `git add <파일>`한다. `git add -A`와 `git commit -a`를 쓰지 않는다.
  - force push(`--force-with-lease` 포함)와 `--no-verify`를 쓰지 않는다.
- PR 본문: `Closes #번호`, 변경, 확인한 내용, 검증 세션 결과 링크. 템플릿은 `.github/pull_request_template.md`.
- 저장소 상태는 `git fetch` 뒤의 `origin/develop`으로 판단한다.

## 저장소 설정

GitHub에 걸려 있는 값이다(2026-12-22에 `gh api`로 읽음, [#5](https://github.com/zzunsik/moon-page/issues/5)). 설정을 바꾸면 이 절도 같은 이슈에서 고친다.

### 브랜치 보호(ruleset)

| 항목                    | `develop 보호`                   | `main 보호`                      |
| ----------------------- | -------------------------------- | -------------------------------- |
| PR 없이 push            | 막음                             | 막음                             |
| 필요한 승인 수          | 0명                              | 0명                              |
| force push, 브랜치 삭제 | 막음                             | 막음                             |
| 필수 검사               | `ci-passed`(GitHub Actions 것만) | `ci-passed`(GitHub Actions 것만) |
| 머지 전 최신 반영       | 필수                             | 걸지 않음                        |
| 머지 방식               | squash만                         | 머지 커밋만                      |
| 우회할 수 있는 사람     | 없음(소유자 포함)                | 없음(소유자 포함)                |

- `main`에 최신 반영 필수를 걸지 않은 이유: `develop`은 squash만 받으므로 `main`에 생긴 머지 커밋이 `develop`에 들어갈 수 없다. 걸어 두면 첫 릴리스 뒤부터 `develop`이 늘 뒤처진 것으로 판정돼 릴리스 PR(`develop` → `main`)이 막힌다.
- PR이 `develop`보다 뒤처지면 `origin/develop`을 작업 브랜치에 머지해 반영한다. rebase는 force push가 필요하므로 쓰지 않는다.
- 확인: `gh api repos/zzunsik/moon-page/rules/branches/develop`(`main`도 같음)

### 머지

- 저장소는 squash와 머지 커밋을 허용하고 rebase 머지는 껐다. 브랜치별 방식은 위 ruleset이 정한다.
- 자동 머지(auto-merge)를 PR마다 걸 수 있다. 걸면 필수 조건을 모두 채웠을 때 머지된다.
- 머지한 PR의 브랜치는 자동으로 지워진다.

### 보안

- 시크릿 스캐닝과 푸시 차단을 켰다. 금지어(실명, 로컬 경로 등)는 이것이 아니라 로컬 훅이 막는다(아래 "식별 정보 스캔").
- 비공개 취약점 제보를 켰다.
- Dependabot 알림과 보안 업데이트를 켰다.

### Dependabot 버전 업데이트

- 설정은 `.github/dependabot.yml`에 있다. cargo, npm, github-actions를 주 1회 확인하고 생태계마다 PR 하나에 모은다. 커밋 접두어는 `chore`다.
- 보안 업데이트 PR은 이 묶음에 들어가지 않고 따로 온다.
- Tauri는 Rust 크레이트와 npm 패키지의 부 버전이 다르면 `tauri build`가 실패한다. 부 버전이 오르는 주에는 cargo PR과 npm PR의 `app-build`가 각각 실패할 수 있다. 이때는 두 쪽을 한 PR에서 함께 올린다.
- 의존성을 올린 PR이 라이선스 고지 검사(`npm run build:release`)에서 막히면 [docs/release.md](docs/release.md) "라이선스 고지"의 순서대로 고친다.
- Playwright는 npm 패키지와 스크린샷 이미지(`scripts/ui-shots.mjs`의 `IMAGE`, `ci.yml`의 `ui`에 적은 이미지)의 버전이 같아야 한다. npm PR이 Playwright를 올리면 `web`이 실패하므로 같은 PR에서 두 곳의 이미지 태그와 다이제스트를 고친다. 그림이 달라지면 기준 이미지도 다시 만든다.
- TypeScript 7은 `typescript-eslint`가 지원할 때까지 건너뛴다. 까닭과 다시 풀 조건은 `.github/dependabot.yml`에 있다(#165).
- Rust 툴체인(`rust-toolchain.toml`), Node(`.nvmrc`), CI의 cargo-nextest 버전, NVDA를 모는 도구(`tests/smoke/nvda/package.json`)는 이 설정이 올리지 않는다. 사람이 올린다.

### Actions

- 워크플로 토큰의 기본 권한은 읽기다. Actions가 PR을 만들거나 승인할 수 없다.
- 포크에서 온 PR의 워크플로는 외부 기여자면 매번 승인한 뒤에 돈다.
- 쓸 수 있는 액션은 제한하지 않았고 SHA 고정도 설정으로 강제하지 않는다. 커밋 SHA 고정은 "공개 저장소에서 지킬 것"의 규칙으로 지킨다.

### 환경 `release`

- 태그 `v*`에서만 배포할 수 있다. 승인자는 두지 않았고, 관리자는 이 규칙을 건너뛸 수 있다.
- 지금은 쓰지 않는다. 코드 서명과 앱 안 업데이트를 하지 않아 서명 키가 없다([docs/release.md](docs/release.md) "코드 서명"). 서명 키가 생기면 이 환경에만 둔다.

## 검사 명령

검사 명령은 `npm run check` 하나다. 처음에는 `npm ci`로 의존성을 받는다(이때 `prepare`가 git 훅도 켠다. 아래 "식별 정보 스캔"). 순서대로 돌고 하나라도 실패하면 멈춘다.

| 단계                                                                              | npm 스크립트      | CI job·단계                         |
| --------------------------------------------------------------------------------- | ----------------- | ----------------------------------- |
| `cargo fmt --all --check`                                                         | `fmt:check`       | `rust`: `npm run fmt:check`         |
| `cargo clippy --workspace --all-targets --locked -- -D warnings`                  | `clippy`          | `rust`: `npm run clippy`            |
| `cargo nextest run`(재시도 끔)과 `cargo test --doc`                               | `test:rust`       | `rust`: `npm run test:rust:ci`      |
| `node scripts/ipc-types-check.mjs`                                                | `check:ipc-types` | `rust`: `npm run check:ipc-types`   |
| `node scripts/security-check.mjs`                                                 | `check:security`  | `rust`: `npm run check:security`    |
| eslint, prettier --check, svelte-check, vitest, vite build, 글꼴 라이선스         | `check:web`       | `web`: `npm run check:web`          |
| `scripts/*.test.mjs`(test-guard, 식별 정보 스캔·pre-push 훅, CI 설정 자체 테스트) | `test:scripts`    | `web`: `npm run test:scripts`       |
| 화면 시험: axe-core, 키보드, 테마, 글꼴(`playwright test`)                        | `test:ui`         | `ui`: `npm run test:ui`             |
| 스크린샷 비교(`node scripts/ui-shots.mjs`)                                        | `test:ui:shots`   | `ui-shots`: `npm run test:ui:shots` |
| 실제 앱 연기 시험(`node scripts/smoke.mjs`)                                       | `test:smoke`      | `smoke`: `npm run test:smoke:ci`    |

- CI의 `test:rust:ci`는 `test:rust`에 nextest `--profile ci`만 더한 것이다(fail-fast 끔, 느린 테스트 시간 제한, JUnit 출력). 둘 다 `--retries 0`을 넘긴다. 프로필의 `retries = 0`만으로는 `NEXTEST_RETRIES` 환경 변수나 테스트별 overrides가 재시도를 다시 켤 수 있다.
- `test:scripts`는 Windows에서도 돈다. 표에는 `web`만 적었고, `perf` job이 벤치 뒤에 같은 명령을 부른다.
- 로컬에서 건너뛰는 경우가 둘 있다. 건너뛰면 안내 문구를 찍고, CI에서는 건너뛰지 않고 실패한다.
  - `test:ui:shots`: Docker가 없거나 꺼져 있을 때
  - `test:smoke`: macOS(tauri-driver가 지원하지 않음)
- 라이선스 고지(`npm run build:release`)는 cargo-about이 필요해 `npm run check`에 넣지 않았다. CI의 `web`에서 돈다([docs/release.md](docs/release.md) "라이선스 고지").
- `test:smoke`는 앱을 디버그로 빌드한 뒤 띄운다. CI의 `test:smoke:ci`는 `app-build`가 만든 실행 파일을 쓴다.
- 이 대응은 `scripts/ci-workflow.test.mjs`가 확인한다. 검사 명령을 바꾸면 이 표, `package.json`, `ci.yml`을 함께 바꾼다.

## CI

`.github/workflows/ci.yml`. PR과 `develop`·`main` push에서 돈다. 기본 권한은 `contents: read`이고 시크릿을 쓰지 않는다. 식별 정보 스캔은 CI가 아니라 로컬 pre-push 훅에서 한다(아래).

| job           | 러너                      | 하는 일                                                                                                                        |
| ------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `build-plan`  | Linux                     | PR 본문·라벨만 바뀌었으면 같은 커밋의 `rust`부터 `smoke`까지 여덟 job의 결과를 다시 쓰기로 정한다                              |
| `rust`        | Windows                   | fmt, clippy, nextest(`--profile ci --retries 0`), doctest, 보안 경계. 테스트 수를 단계 요약에 남기고, nextest 0개면 실패       |
| `web`         | Linux                     | `npm ci` 뒤 `check:web`, `test:scripts`, 라이선스 고지(`build:release`). vitest·scripts 테스트 수를 남기고 0개면 실패          |
| `ui`          | Linux                     | 화면 시험을 세 묶음으로 나눠 동시에 돌린다. 실패한 묶음은 추적과 보고서를 `ui-results-<묶음 번호>` 아티팩트로 올린다           |
| `ui-windows`  | Windows                   | Windows에서 달라질 수 있는 화면 시험을 Edge로 돌린다(docs/testing.md). `ui`처럼 세 묶음이다                                    |
| `ui-shots`    | Linux                     | 스크린샷 비교. 실패하면 실제·차이 이미지와 보고서를 `ui-results` 아티팩트로 올린다                                             |
| `app-build`   | Windows(지원 OS 매트릭스) | `npm run tauri build -- --debug --no-bundle`                                                                                   |
| `perf`        | Windows                   | `npm run perf:check`. Rust 벤치가 기준값의 5배를 넘게 느려지면 실패한다(docs/testing.md "성능"). 이어서 `test:scripts`         |
| `smoke`       | Windows                   | `app-build` 앱으로 `tests/smoke/`를 돌린다(NVDA 포함). 결과와 Windows 버전을 요약에, 화면을 `smoke-screens` 아티팩트에 남긴다  |
| `smoke-issue` | Linux                     | develop push에서 `smoke`가 통과하지 못하면 이슈를 연다. 같은 이슈가 열려 있으면 댓글을 단다. `issues: write`는 이 job에만 준다 |
| `test-guard`  | Linux                     | PR에서 기존 테스트를 지우거나 약하게 바꿨는지 판정(아래 "테스트")                                                              |
| `ci-passed`   | Linux                     | 위 job을 모두 모은 머지 판단용 검사                                                                                            |

- 정식 지원 OS가 Windows뿐이라(docs/tech-stack.md 1절) Rust와 앱 빌드는 Windows에서만 돈다. Linux 시스템 의존성(webkit2gtk)은 Linux를 지원하게 되면 더한다.
- **job을 추가하면 `ci-passed`의 `needs`에 넣는다.** `build-plan`의 조건으로 건너뛰는 job이면 `build-plan`의 결과 목록·개수와 `ci-passed`의 `case`에도 넣는다. `scripts/ci-workflow.test.mjs`가 빠진 job을 잡는다.
- **`run`에서 `명령 | tee`를 쓰는 job에는 `defaults.run.shell: bash`를 둔다.** 없으면 `pipefail`이 꺼져 앞 명령의 실패가 가려진다. 값이 정확히 `bash`여야 한다(`bash -l {0}`은 `pipefail`을 켜지 않는다). `echo`로 시작하는 파이프는 예외다. 같은 테스트가 확인한다. 한계: 줄 단위로 `| tee`만 찾는다. `tee`가 아닌 파이프(`npm test | tail` 등)와 `|` 뒤에서 줄을 바꾼 `tee`는 잡지 못하므로 검증 세션이 diff에서 본다.
- `.github/workflows/perf.yml`은 실제 앱과 화면을 재는 참고 측정이다. 손으로 돌리거나 측정 도구를 바꾼 PR에서만 돌고 머지 판단에 쓰지 않는다.
- `test-guard`는 PR에 변경 기록 조각이 있는지도 본다(아래 "릴리스").
- `.github/workflows/installer.yml`은 설치 파일을 만들어 설치부터 지우기까지 시험한다. 설치 파일이 달라질 수 있는 PR과 릴리스에서만 돌고 `ci-passed`에 들어가지 않는다. 이 검사가 돈 PR은 성공한 것을 보고 머지한다.
- `.github/workflows/windows-input.yml`은 실제 키보드와 마우스, 한국어 입력기로 앱을 써 본다(docs/testing.md "실제 앱 연기 시험"). 앱(`src/`, `src-tauri/`, `crates/`, 빌드 설정과 의존성)이나 `tests/smoke/`를 고친 PR에서 돌고 `ci-passed`에 들어가지 않는다. 이 검사가 돈 PR은 성공한 것을 보고 머지한다.
- `.github/workflows/release.yml`은 `v*` 태그에서만 돈다(아래 "릴리스").
- Rust 빌드 결과는 캐시하지만 테스트는 매번 돈다.
- `ui`나 `ui-windows`의 묶음 하나가 10분을 넘기 시작하면 `ci.yml`의 `shard`에 번호를 더해 더 나눈다. 시간 제한을 늘리거나 시험을 빼지 않는다. 취소된 묶음이 있는 실행은 `build-plan`이 다시 쓰지 않는다.
- `ui-windows`는 `npm run check`에 없다. 같은 시험을 `test:ui`가 이미 돌리고, Edge와 Windows가 있어야 한다.
- `ui`는 스크린샷을 찍는 이미지 안에서 돈다. Playwright를 올리면 `scripts/ui-shots.mjs`의 `IMAGE`와 `ci.yml`의 `ui`에 적은 이미지를 함께 고친다. 다르면 `scripts/ci-workflow.test.mjs`가 실패한다.
- 연기 시험은 릴리스 전에 반드시 통과해야 한다(NF-TEST-01). `smoke`가 `ci-passed`에 들어 있으므로 `release.yml`은 태그 커밋의 `ci-passed`를 확인한다.
- `smoke-issue`가 연 이슈는 공개된다. 본문에는 커밋과 실행 주소만 적고 로그를 옮기지 않는다.

## 테스트

- 미리 읽기: 테스트를 쓰기 전에 `docs/testing.md`.
- 버그 수정: 실패하는 재현 테스트를 먼저 넣고, 고치기 전 코드에서 실패하는 것을 PR 본문에 적는다.
- 가짜 Red 금지
  - 컴파일 오류, 없는 파일, 명령 없음, 고정 파일 누락은 Red로 인정하지 않는다. assert 실패만 인정한다.
  - 테스트를 구현보다 먼저 쓰지 못했다면 동작을 일부러 한 번 깨서 테스트가 실패하는지 확인하고 PR 본문에 적는다.
- 검증 세션이 지적할 약한 테스트
  - 존재만 확인하는 단언(`toBeTruthy`, `is_some()`만 보기 등)
  - 구현 세부나 내부 함수 인자를 확인하는 단언
  - 값을 확인하지 않는 스냅숏
- 실패한 검사를 끄거나 기준을 낮춰 통과시키지 않는다. `#[ignore]`, `it.skip`, `.only`, 빈 테스트, `TODO`는 완료 근거가 아니다.

### test-guard

`scripts/test-guard.mjs`가 PR의 merge-base와 head를 비교해 아래를 위반으로 본다.

- Rust(`.rs`)
  - `#[test]`, `#[tokio::test]`, `#[rstest]` 함수 삭제나 이름 변경
  - 기존 테스트 함수의 줄 변경: 지우기, 바꾸기, 끼워 넣기(`if false { … }`로 감싸기, `std::process::exit(0)` 등) 모두. 함수 바로 위의 속성 줄(`#[should_panic]`, `#[cfg(…)]` 등)도 함수에 포함한다
  - 테스트 영역(`#[cfg(test)]` 모듈과 그 위에 붙은 속성 줄, `tests/` 폴더, `tests.rs`) 안의 다른 함수(도우미)도 테스트 함수처럼 통째로 비교한다. 도우미에 `return`을 끼워 검증을 건너뛰게 하는 것을 막기 위해서다
  - 테스트 영역에서 함수 밖의 `assert!`, `assert_eq!`, `assert_ne!`, `panic!`, `.expect(`, `.unwrap(` 줄 삭제
  - 테스트를 끄는 속성 추가(바깥 `#[…]`·안쪽 `#![…]` 모두): `#[ignore]`, `#[cfg_attr(…, ignore)]`, 항상 거짓인 `#[cfg(any())]`·`#[cfg(not(all()))]`·`#[cfg(false)]`. 이것도 한 줄 속성만 본다
  - 기존 테스트(테스트 함수, `#[cfg(test)]` 모듈, `mod tests;` 선언)가 있는 파일에서 `cfg`·`cfg_attr`·`ignore`·`should_panic`이 들어간 속성 줄(`#[…]`, `#![…]`)을 더하거나 바꾸기. rustfmt가 정리한 한 줄 속성만 본다. 이 모양이면 파일 안 어디에 있든, 테스트와의 사이에 주석·빈 줄이 있든 위반이다. CI가 Windows에서만 돌므로 `#[cfg(unix)]` 같은 조건으로 테스트가 빠지는 것을 막기 위해서다. 다른 모양은 아래 "한계"에 있다. 제품 코드에 붙이는 것도 걸리므로 의도한 변경이면 예외 표기를 쓴다. 새 파일에는 적용하지 않는다
  - `#[cfg(test)]` 줄을 지우거나 바꾸기
- TS(`*.test.ts` 등 `.test.`·`.spec.` 파일, `tests/ui/`와 `tests/smoke/`의 모든 TS·JS 파일. 시험용 페이지 `tests/ui/pages/`는 뺀다)
  - `it(`·`test(` 삭제나 본문 줄 변경(끼워 넣기 포함. `if (false) { … }`로 감싸기 등)
  - `expect(`·`assert` 줄 삭제
  - `.skip`, `.only`, `.todo`, `.fails`, `.fixme`, `.skipIf`, `.runIf` 추가(`describe.concurrent.skip`, `it.each([…]).only`처럼 점 표기로 쓴 수식어 체인의 중간·끝 어디든), `xit`·`xtest`·`xdescribe` 추가
  - axe 검사에서 규칙이나 화면 일부를 빼는 `.disableRules(`, `.exclude(` 추가
- 테스트 고정 파일(`tests/fixtures/`) 변경과 삭제
- 스크린샷 기준 이미지(`tests/ui/baseline/`) 변경과 삭제
- 빈 줄과 주석만 있는 줄의 변경은 보지 않는다.
- 한계: 아래는 판정하지 못한다. 검증 세션이 diff에서 본다.
  - 기존 테스트의 줄을 건드리지 않고 바깥에서 끄는 변경. 예: TS `describe.each([])`·`if (…) describe(…)`로 감싸기, `expect`를 같은 이름의 가짜로 바꾸기, Rust 테스트를 `macro_rules!` 매크로로 감싸 컴파일에서 빼기, 테스트 선택 설정 변경(`.config/nextest.toml`의 `default-filter`, `vite.config.ts`의 `test.exclude`)
  - 한 줄 속성이 아니거나 줄 판정이 어긋나는 Rust 속성
    - `#`과 `[` 사이에 공백을 둔 속성(`# [cfg(unix)]`)
    - 여러 줄에 걸친 속성(`#[`와 `cfg(unix)`를 다른 줄에 쓰거나, 여러 줄 `cfg`의 안쪽 줄만 바꾸는 것)
    - `#[rustfmt::skip]`을 붙여 rustfmt가 위 모양을 되돌리지 못하게 남긴 것
    - `cr"…"`(raw C 문자열) 뒤의 속성. 판정이 `cr"…"`를 일반 문자열로 읽어, 내용에 따라 뒤의 속성까지 문자열 안으로 볼 수 있다
  - Rust 테스트 모듈을 다른 곳에서 빼는 것: `#[path = "…"]`로 테스트 모듈 파일 바꾸기, 테스트가 없는 상위 파일의 `mod` 선언에 `cfg` 붙이기(테스트는 하위 파일에 있음)
  - TS 대괄호 표기(`describe['skip']`)와 별칭(`const d = describe` 뒤의 `d.skip`)

예외: 동작을 일부러 바꿔 기존 테스트를 고쳐야 하면 PR 본문 줄 맨 앞(목록 기호 `- `는 허용)에 `테스트 기대값 변경: <사유>`를 적는다. 사유를 비우지 않는다. 본문을 고치면 CI가 다시 돌고 사유가 로그와 단계 요약에 남는다.

## 릴리스

설치 파일이 하는 일, 라이선스 고지, 코드 서명은 [docs/release.md](docs/release.md)에 있다.

### 변경 기록 조각

- 제목이 `feat`나 `fix`인 PR은 `changelog.d/<이슈번호>-<요약>.md`를 하나 더한다. 형식은 [changelog.d/README.md](changelog.d/README.md)에 있다. CI(`test-guard` job)가 확인한다.
- 앱을 쓰는 사람에게 달라지는 것이 없으면 제목을 `chore`, `docs`, `test` 등으로 쓴다.
- 작업 PR에서 버전과 `CHANGELOG.md`를 고치지 않는다. 릴리스 PR에서만 고친다.

### 버전

- SemVer를 쓰고 당분간 0.x에 머문다. 사용자에게 달라지는 기능이 있으면 MINOR, 고친 것만 있으면 PATCH를 올린다.
- 태그는 `v0.2.0` 모양이다. 시험판은 `v0.2.0-rc.1`이고 Pre-release로 올라간다. 앱은 시험판을 새 버전으로 알리지 않는다.
- 버전은 `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`에 있다. 손으로 고치지 않고 `release.mjs`로 바꾼다. 서로 다르면 `test:scripts`가 실패한다.

### 순서

`release.mjs`는 `.nvmrc`의 Node 26으로 돌린다(`nvm use`). 낮은 Node에서는 오류로 끝난다.

1. `node scripts/release.mjs prepare`가 제안하는 버전을 보고 정한다.
2. `develop`에서 작업 브랜치를 만들고 `node scripts/release.mjs prepare <버전>`을 실행한다. 버전을 모두 바꾸고 `docs/releases/v<버전>.md`(릴리스 노트)를 만든다. 정식 버전이면 `CHANGELOG.md`에도 적고 조각을 지운다. 시험판은 조각을 남긴다.
3. 릴리스 노트를 읽고 문장을 다듬는다. `{{SHA256}}`은 CI가 채우므로 그대로 둔다. v0.1.0을 준비하는 PR에서는 README "상태"의 "아직 정식으로 낸 버전은 없습니다"도 고친다. `chore` PR로 `develop`에 머지한다.
4. `develop` → `main` PR을 머지 커밋으로 머지한다. 앞 릴리스 뒤에 핫픽스를 냈으면 아래 "핫픽스 다음 릴리스"대로 한다.
5. 소유자가 `main`의 머지 커밋에 태그를 달고 올린다: `git fetch && git tag -a v<버전> -m v<버전> origin/main && git push origin v<버전>`
6. `release.yml`이 태그, 버전, 릴리스 노트, `ci-passed`를 확인하고, 설치 파일을 만들어 시험한 뒤 GitHub Releases에 올린다. `ci-passed`가 아직 돌고 있으면 60분까지 기다린다.
7. 올라간 설치 파일을 받아 해시와 출처 증명을 확인하고 한 번 설치해 본다.

- 핫픽스는 `main`에서 `hotfix/*`를 만들어 2~3단계를 같은 PR에서 하고 `main`에 머지한다. 태그를 단 뒤 같은 변경(버전, `CHANGELOG.md`, 릴리스 노트 포함)을 `develop`에도 PR로 넣는다.
- 핫픽스 다음 릴리스: `develop`은 squash만 받아 `main`의 핫픽스 커밋이 이력에 들어오지 않는다. 그대로 `develop` → `main` PR을 열면 버전 파일과 `CHANGELOG.md`가 충돌한다. 4단계를 이렇게 바꾼다.
  1. 3단계까지 `develop`에 머지한 뒤 릴리스 브랜치에 `main`을 머지한다: `git fetch && git switch --no-track -c chore/<이슈번호>-release-<버전> origin/develop && git merge origin/main`
  2. 충돌한 파일이 버전 파일 5개와 `CHANGELOG.md`뿐이면 `develop` 쪽을 쓴다: `git checkout --ours -- <파일>`. `git add <파일>` 뒤 `git commit`한다. 다른 파일도 충돌하면 그 핫픽스가 `develop`에 들어갔는지 먼저 본다. 넣지 않은 변경을 `develop` 쪽으로 덮으면 3에서 드러나지 않는다.
  3. `git diff origin/develop HEAD`에 아무것도 나오지 않아야 한다. 나오면 `develop`에 넣지 않은 핫픽스 변경이다. `develop`에 PR로 먼저 넣고 1부터 다시 한다.
  4. 이 브랜치에서 `main`으로 PR을 열어 머지 커밋으로 머지한다. 그다음 릴리스부터는 4단계 그대로 한다.
- 확인에서 멈추면 릴리스는 생기지 않는다. GitHub 장애처럼 저장소와 관계없는 실패면 그 실행을 다시 돌린다. 저장소를 고쳐야 하면 다음 버전으로 다시 낸다. 올린 태그를 다른 커밋으로 옮기지 않는다.
- 올린 릴리스에 문제가 있으면 파일을 바꾸지 않고 다음 PATCH를 낸다.

## 화면 작업

검토 기준과 화면 목록은 `docs/ui.md`에 있다.

- 화면을 새로 만들면 `tests/ui/screens.ts`에 더한다. 그러면 테마 3종 × 글자 100%·200%의 스크린샷 비교와 axe 검사가 함께 돈다. 화면마다 키보드 이동 시험을 쓴다.
- 기준 이미지(`tests/ui/baseline/`)
  - 화면을 일부러 바꾼 PR에서만 `npm run ui:update-shots`로 다시 만든다. Docker가 필요하다.
  - Docker를 쓸 수 없으면 PR을 올려 `ui-shots` job을 실패시키고 `ui-results` 아티팩트의 `-actual.png`를 쓴다.
  - 다른 방법으로 찍은 이미지는 넣지 않는다. 글꼴이 OS마다 다르게 그려진다.
  - 바뀐 이미지를 모두 열어 본 뒤 화면 변경과 같은 커밋에 넣는다.
  - 기존 이미지를 바꾸면 PR 본문에 `테스트 기대값 변경: <사유>`를 적는다(test-guard).
  - 지어낸 문장과 값만 찍는다.
- 접근성 예외: axe 위반은 고친다. 고칠 수 없어 규칙이나 화면 일부를 빼야 하면 PR 본문에 근거를 적고 소유자 승인을 받은 뒤 뺀다.
- 검증 세션이 볼 것
  - `docs/ui.md`의 체크리스트를 렌더링한 화면과 조작 결과로 판정한다. 시험 통과만으로 판정하지 않는다.
  - 더하거나 바뀐 기준 이미지를 열어 DESIGN.md와 맞는지 본다.
  - 새 화면이 `screens.ts`에 있는지, `toHaveScreenshot`의 허용 오차나 axe 태그를 느슨하게 바꾸지 않았는지 본다.

## 에이전트용 문서

- 소스를 고치기 전: `docs/code-conventions.md`
- 테스트를 쓰기 전: `docs/testing.md`
- 구조를 바꾸기 전: `docs/architecture.md`(#10)
- 화면을 고치기 전: `docs/ui.md`와 `docs/DESIGN.md`(#9)
- 설치 파일이나 릴리스 워크플로를 고치기 전: `docs/release.md`

`code-conventions.md`와 `testing.md`에는 실제로 확인한 규칙만 적고 추측은 적지 않는다.

## 공개 저장소에서 지킬 것

- 비밀 정보는 GitHub Secrets에만 둔다.
- 테스트 데이터는 지어낸 문장과 퍼블릭 도메인 문장만 쓴다. 실제로 읽는 소설 파일, 서재 목록, 로컬 경로를 이슈·PR·커밋·캡처에 넣지 않는다.
- 외부 코드·글꼴·이미지는 라이선스를 확인하고 출처를 적는다.
- 워크플로
  - 외부 액션은 커밋 SHA로 고정한다(뒤에 버전 주석).
  - 필요한 권한만 준다.
  - `pull_request_target`을 쓰지 않는다.

### 식별 정보 스캔

공개 저장소는 push한 순간 커밋이 공개된다. CI 검사는 노출된 뒤에야 알리고 실패 로그가 걸린 위치를 가리키므로, 금지어(실명, 로컬 사용자 경로, 개인 파일명 등)는 **push 전에 로컬 git 훅이 막는다**.

- 훅: `.githooks/pre-push`가 `scripts/identifier-scan.mjs --pre-push`를 부른다. `npm install`·`npm ci`의 `prepare`(`scripts/install-hooks.mjs`)가 `git config core.hooksPath .githooks`를 설정한다. 저장소 공통 설정이라 모든 워크트리에 적용된다. 확인: `git config --get core.hooksPath` → `.githooks`.
- 보는 것
  - push할 커밋(원격에 아직 없는 것) 하나하나의 더한 줄, 더하거나 바꾼 파일 경로(바이너리·빈 파일 포함), 커밋 메시지, 작성자·커미터 이름과 이메일. 중간 커밋에 넣었다가 뒤에서 지운 것도 잡는다(기록이 공개되므로)
  - push하는 ref 이름(브랜치·태그)과 annotated 태그 객체(태그 이름, 태거, 메시지)
  - 금지어와 대상 모두 유니코드 NFKC로 정규화한 뒤 대소문자를 무시하고 비교한다(전각 영문, NFD 한글도 맞는다). 경로 구분자 `\`와 `/`를 같게 본다
  - `-diff`·`binary` 속성 파일(예: `.gitattributes`의 `tests/fixtures/** -text -diff`)도 내용을 본다. 바이너리 판정은 스크립트가 파일 내용(앞 8000바이트의 NUL)으로 직접 하고, 바이너리 파일 내용은 보지 않는다. 사용자 git 설정의 textconv(pdf 변환기 등)는 쓰지 않고 원래 내용을 본다
- 걸리면 push를 막고 `파일:줄 (커밋 해시)`, `커밋 해시 메시지`, `커밋 해시 작성자·커미터`, `커밋 해시의 파일 경로 N개`, `태그 객체 해시`, `push하는 ref 이름(표준 입력 N번째 줄)`만 찍는다. 맞은 단어와 금지어가 든 경로·ref 이름은 찍지 않는다. git 조회가 실패해도 push를 막고, git 오류 메시지는 경로가 섞일 수 있어 찍지 않는다. 이미 커밋한 것이면 push하기 전에 그 커밋을 고친다.
- 금지어 목록 파일: 저장소 밖 `~/.config/moon-page/identifier-denylist.txt`(Windows는 `%USERPROFILE%\.config\moon-page\identifier-denylist.txt`). 다른 곳에 두려면 환경 변수 `MOON_PAGE_DENYLIST`에 경로를 적는다.
  - 형식: UTF-8(BOM 있어도 됨) 또는 BOM 있는 UTF-16. 한 줄에 하나, 빈 줄과 `#`으로 시작하는 줄은 무시. BOM 없이 NUL 바이트가 있으면(인코딩을 모름) push를 막고 UTF-8로 저장하라고 알린다. PowerShell은 `Set-Content -Encoding utf8`로 쓴다. 공개된 GitHub 계정 이름처럼 저장소에 정당하게 나오는 값은 넣지 않는다.
  - 파일이 없거나 금지어가 하나도 없으면 push를 막고 만드는 방법을 알린다.
- 손 점검: `node scripts/identifier-scan.mjs`는 지금 추적 파일 전체를 본다.
- 한계
  - 이 PC에서 훅이 켜진 저장소로 push할 때만 막는다. GitHub 웹 편집, 이슈·PR 본문, 댓글, 다른 PC에서의 push는 막지 못하므로 사람이 지킨다.
  - `git push --no-verify`나 `core.hooksPath`를 바꾸면 훅을 건너뛴다. 둘 다 쓰지 않는다(`--no-verify`는 `.claude/settings.json`도 막는다).
  - `.githooks/pre-push`가 없는 옛 커밋을 체크아웃한 워크트리에서는 훅이 돌지 않는다.
  - 목록에 없는 단어는 잡지 못한다.
  - 커밋이 아닌 트리·블롭을 가리키는 태그를 push하면 그 내용은 보지 않는다(일부러 만들어야 하는 모양).
  - NUL 바이트가 있는 파일(UTF-16 텍스트 포함)은 바이너리로 보고 내용을 보지 않는다. CP949 같은 UTF-8이 아닌 텍스트는 UTF-8로 읽으므로 한글 금지어가 맞지 않는다. 그래서 인코딩 시험용 고정 파일(`tests/fixtures/`)에는 지어낸 문장만 쓰고, 검증 세션은 이런 파일이 더해진 PR에서 내용을 따로 본다.

## Claude Code 설정

`.claude/settings.json`은 검사 명령과 읽기 명령을 허용하고, 아래를 차단한다.

- `git push --force*`, `-f`, `+<refspec>`(`--force-with-lease` 포함)
- `develop`·`main`으로 직접 push
- `--no-verify`
- `git add -A`/`--all`, `git commit -a`/`--all`

권한 규칙은 명령 문자열 모양으로만 맞추므로 모든 변형을 막지는 못한다. 확실한 방어는 저장소 ruleset이다. 개인 설정은 `.claude/settings.local.json`(커밋하지 않음)에 둔다.

## 겪고 나서 추가하는 규칙

(아직 없음. 같은 실수가 반복된 것만 근거와 함께 더한다.)
