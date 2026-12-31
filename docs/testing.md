# 테스트 규칙

테스트를 쓰기 전에 읽는다. 지금 저장소의 설정과 테스트에서 확인한 규칙만 적는다. 테스트 원칙(가짜 Red 금지, 약한 테스트, 예외 표기)은 AGENTS.md "테스트"에 있다.

- 상태: 첫 판(#4, 2026-12-21). 근거 파일을 괄호에 적었다.

## 돌리는 법

| 대상 | 명령 | 비고 |
|---|---|---|
| 전체 | `npm run check` | CI와 같은 검사(AGENTS.md "검사 명령") |
| Rust 단위·통합 테스트 | `npm run test:rust` | `cargo nextest run --workspace --locked --retries 0`과 `cargo test --workspace --doc --locked` |
| 웹 단위 테스트 | `npm run test:web` | `vitest run` |
| scripts 자체 테스트 | `npm run test:scripts` | `node --test "scripts/*.test.mjs"` |
| 화면 시험 | `npm run test:ui` | Playwright. 처음에 `npx playwright install --only-shell chromium` |
| 화면 시험(Edge) | `npm run test:ui:windows` | Windows에서만. 깔린 Edge로 돌린다. `npm run check`에는 없다 |
| 스크린샷 비교 | `npm run test:ui:shots` | Docker 필요. `scripts/ui-shots.mjs` |
| 실제 앱 연기 시험 | `npm run test:smoke` | Windows·Linux. tauri-driver 필요. `scripts/smoke.mjs` |
| 설치 시험 | `npm run test:installer` | 실제로 설치하고 지우므로 CI의 Windows에서만 돈다(`installer.yml`). 먼저 `npm run build:installer`. `npm run check`에는 없다 |

- Rust 벤치: `npm run perf:rust`. 하나만 돌리려면 `cargo bench -p moon-text --bench reading`. `npm run check`에는 들어가지 않는다. 결과는 `docs/perf/<날짜>.md`에 조건과 함께 적는다(docs/architecture.md 9절).
- 화면 측정: `npm run perf:web`. 지어낸 책으로 쪽 넘김과 스크롤 프레임을 잰다. `npm run check`와 `ci.yml`에는 들어가지 않고, 시간으로 단언하지 않는다. 꼭 재야 하는 값이 비면 실패한다(#185). 결과를 적는 곳은 Rust 벤치와 같다(`scripts/perf-web.mjs`).
- 실제 앱 측정: `npm run perf:app`. Windows에서만 돈다. 아래 "성능"에 있다.
- 테스트 하나만: `cargo nextest run -p moon-page <이름 일부>`, `npx vitest run src/App.test.ts`, `node --test scripts/test-guard.test.mjs`.
- cargo-nextest는 따로 깔아야 한다(README "준비물").

## Rust

- 실행기는 cargo-nextest다. 테스트마다 프로세스를 나눠 돈다(docs/tech-stack.md 7절).
- 자동 재시도는 끈다. 재시도는 불안정한 테스트를 가린다. `.config/nextest.toml`의 두 프로필 모두 `retries = 0`이고, 명령에도 `--retries 0`을 넘긴다. 테스트별 overrides로 재시도를 켜지 않는다.
- CI는 `--profile ci`로 돈다: 첫 실패에서 멈추지 않고(`fail-fast = false`), 60초마다 느린 테스트를 알리고 5분이면 끝내며, `target/nextest/ci/junit.xml`에 결과를 쓴다(`.config/nextest.toml`).
- nextest는 doctest를 돌리지 않아 `cargo test --doc`을 따로 부른다. 문서 주석의 예제도 테스트다(`src-tauri/src/lib.rs`의 `app_version`).
- `npm run test:rust`는 IPC 타입 파일(`src/lib/ipc/types/`)도 쓴다. `npm run check:ipc-types`는 타입을 처음부터 다시 만들므로 앞 단계 없이도 돈다. 지우거나 이름을 바꾼 타입의 옛 파일은 이 검사가 지운다(`scripts/ipc-types-check.mjs`).
- 단위 테스트는 같은 파일 끝의 `#[cfg(test)] mod tests { use super::…; }`에 둔다(`src-tauri/src/lib.rs`).
- 단언에는 실패했을 때 무엇이 틀렸는지 알 수 있는 메시지를 붙인다: `assert_eq!(parts.len(), 3, "major.minor.patch 형식이어야 한다")`(`src-tauri/src/lib.rs`).
- `src-tauri/tests/network_lints.rs`는 돌릴 시험이 없는 파일이다. `#[expect]`로 `clippy.toml`의 네트워크 금지가 살아 있는지 clippy가 본다.
- 로거와 패닉 훅은 프로세스에 하나다. `logging::init`을 부르는 시험은 nextest가 프로세스를 나눠 돌릴 때만 서로 겹치지 않는다. 로그 가림을 보는 두 곳(`src-tauri/src/logging.rs`, `src-tauri/src/commands/reader.rs`)에만 둔다.
- 뒤 작업이 끝나기 전의 상태는 작업 스레드를 붙잡아 두고 본다. 시간을 재거나 잠들어 기다리지 않는다(`crates/moon-library/src/open/tests.rs`의 `hold_jobs`).
- 같은 파일을 잇달아 고치는 시험은 수정 시각을 직접 정한다. 파일 시스템의 시각이 성기면 두 번 쓴 파일의 시각이 같을 수 있다(같은 파일의 `write`).
- 테스트 고정 파일은 `tests/fixtures/` 아래에 둔다. 이 폴더의 파일은 git이 줄바꿈을 바꾸지 않고 바이트 그대로 둔다(`.gitattributes`의 `tests/fixtures/** -text -diff`). 인코딩 시험용 CP949·UTF-16 원본을 위한 것이다.
- 소설 본문이 필요한 시험은 `crates/moon-text/tests/common/`의 생성기로 돌 때 만든다. seed가 같으면 결과가 같다. 벤치(`crates/moon-text/benches/`)도 `#[path]`로 같은 생성기를 쓴다.

### 릴리스한 서재 DB

`tests/fixtures/db/library-v<판>.db`는 릴리스한 앱의 코드가 만든 지어낸 서재다. 마이그레이션이 사용자의 기록을 잃지 않는지 볼 때 쓴다(docs/architecture.md 6.5절, #228).

| 파일 | 만든 코드 | 시험 | 든 것 |
|---|---|---|---|
| `library-v1.db` | 0.1.0을 내기 전의 첫 스키마(`0001`) | `open/tests/finished.rs` | 읽는 중, 작품, 새 책, 서재에서 뺀 책, 북마크, 설정 |
| `library-v2.db` | 태그 `v0.1.0`. v0.1.1도 판 2다 | `open/tests/released.rs` | 위의 것에 다 읽은 책, 고른 인코딩과 줄 풀기, 기록까지 지운 책의 번호, 불러온 글꼴과 지운 글꼴의 번호, 업데이트 확인과 첫 안내, 창 상태 |

- 새 마이그레이션을 더한 판을 릴리스하면 그 판의 파일을 더한다. 있는 파일은 다시 만들거나 고치지 않는다.
- 지금 코드로 만들지 않는다. 릴리스 태그를 임시 폴더에 복제해(`git clone --branch <태그>`) `crates/moon-library/examples/`에 만드는 프로그램을 넣고 돌린다. SQL로 줄을 넣지 않고 앱의 함수(`add_files`, `fonts::import`, `Reader`, `Store`)를 부른다. `library-v2.db`를 만든 프로그램은 이 파일을 더한 PR의 본문에 있다.
- 책의 글은 `open/tests.rs`의 `story`로 짓는다. 시험이 같은 글을 다시 지어 해시와 자리를 맞춘다.
- 다 만들면 경로를 `C:\novels\`로, 글꼴의 이름과 파일 이름을 지어낸 것으로 바꾸고 `VACUUM`한다. 하지 않으면 지운 자리에 만든 PC의 경로나 실제 글꼴의 이름이 남는다. 넣기 전에 파일 안에 사용자 이름, 폴더 이름, 글꼴 이름이 없는지 글자로 찾아본다.
- 시험은 파일을 임시 폴더에 복사해서 연다.

## 웹(Vitest)

- 테스트 파일은 `src/**/*.test.ts`다. 이 모양만 돈다(`vite.config.ts`의 `test.include`).
- 환경은 jsdom이고, `src/vitest-setup.ts`가 `@testing-library/jest-dom/vitest`를 불러 `toBeInTheDocument` 같은 단언을 쓸 수 있다.
- 컴포넌트는 `@testing-library/svelte`의 `render`로 그리고 `screen.getByRole`·`findByText`처럼 사용자가 보는 것으로 찾는다(`src/App.test.ts`).
- Rust 명령은 `@tauri-apps/api/mocks`의 `mockIPC`로 흉내 내고, `afterEach`에서 `clearMocks()`로 지운다. 모르는 명령이 오면 예외를 던져 놓친 호출이 드러나게 한다(`src/App.test.ts`).
- 목 응답은 `src/lib/ipc/mock/`에 두고 생성 타입을 붙인다. Rust 타입과 모양이 어긋나면 `svelte-check`가 잡는다(`src/lib/ipc/mock/app.ts`).
- 비동기로 나타나는 글자는 `await screen.findBy…`로 기다린다(`src/App.test.ts`).
- CI에서는(`CI` 환경 변수) `test-results/vitest-junit.xml`에 JUnit도 써서 테스트 수를 센다(`vite.config.ts`).

## 화면 시험(Playwright)

- 시험은 `tests/ui/*.test.ts`, 시험용 페이지는 `tests/ui/pages/`다. `app.html`은 IPC 목을 깐 뒤 앱의 진입점(`src/main.ts`)을 그대로 부르고, `components.html`은 공통 부품을 모아 보인다. `csp.html`은 배포 CSP에서 쓸 수 있는 방법(`csp.test.ts`)을 볼 때만 쓰고 `screens.ts`에 넣지 않는다. 모두 앱 빌드에 들어가지 않는다.
- 시험용 페이지는 `dist-ui/`에 빌드하고, 배포 CSP 헤더를 붙인 `vite preview`로 연다(`tests/ui/vite.config.ts`).
- 포트는 4173이다. 여러 워크트리에서 함께 돌릴 때는 `UI_TEST_PORT=4273 npm run test:ui`처럼 서로 다른 포트를 준다. `test:ui:shots`도 같다(`scripts/ui-port.mjs`).
- 읽기 화면은 주소에 `?book=<모양>`을 적어 연다. 책은 `src/lib/ipc/mock/reader.ts`가 만들고, 세션과 위치도 Rust처럼 다룬다(번호를 새로 주고 모르는 번호를 거부한다). Rust의 동작을 바꾸면 이 목도 바꾼다. 책마다의 위치와 닫지 않은 세션은 `<html data-shelf>`에서 읽는다. 사용자 글꼴은 `?fonts=<개수>`로 넣는다. CSP가 `fetch`를 막아 글꼴 파일은 스크립트에 넣어 둔다(`tests/ui/pages/app.ts`). 문장이 되풀이되므로 자리를 확인할 때는 번호가 든 글("12번째 밤")을 찾는다(`tests/ui/reader.test.ts`의 `landmark`).
- 서재는 100칸을 넘으면 화면 근처의 칸만 그린다(#132). 그런 시험에서는 DOM의 칸 수로 책을 세지 않고 칸의 `aria-setsize`나 머리의 권수를 본다. 줄마다 높이가 다른 서재는 `?library=1000&varied`로 연다(`tests/ui/library-grid.test.ts`). `screens.ts`의 화면은 모두 6권이라 이 모습이 나오지 않는다. 대비 테마, 큰 글자, 누르는 대상, 처음 배치의 시험은 `partialLibrary`(120권)도 함께 연다. 스크린샷은 찍지 않는다. 연기 시험에서는 `tests/smoke/many-books.mjs`로 책을 넣는다.
- 글꼴이 늦게 오는 경우는 `tests/ui/late-fonts.test.ts`의 `openWithoutFonts`로 본다. 글꼴 요청을 붙잡았다가 하나씩 놓는다. 그동안 쓰는 글꼴도 정해 두어 OS에 깔린 글꼴과 상관없이 같게 배치된다.
- `@playwright/test`가 아니라 `tests/ui/screens.ts`의 `test`를 쓴다. 콘솔 오류나 CSP 위반이 하나라도 있으면 시험이 실패한다.
- 화면은 `screens.ts`의 `openScreen`으로 연다. 테마와 글자 크기(루트 글자 100%·200%)를 여기서 정하고 글꼴이 올 때까지 기다린다.
- `screens.ts`에서 화면, 테마, 글자 크기를 빼면 `screens.test.ts`가 남은 기준 이미지를 보고 실패한다. 화면을 정말 없앨 때는 기준 이미지도 지우고 PR 본문에 예외 표기를 적는다(test-guard).
- Tab으로 멈추는 부품을 더하면 `keyboard.test.ts`의 Tab 순서와 포커스 표시 시험에도 더한다.
- 스크린샷은 허용 오차 없이 비교한다(`threshold: 0`, `maxDiffPixels: 0`). 브라우저가 늘 같은 이미지 안에서 돌아서 가능하다. 기준 이미지 규칙은 AGENTS.md "화면 작업"에 있다.
- 쪽을 넘기는 마우스 휠은 `page.mouse.wheel(0, 100)`으로 굴린다. Windows 기본 설정(3줄)의 한 칸과 같은 값이다. DevTools는 거리와 상관없이 `wheelDeltaY`를 120으로 보내므로 120을 넘기면 두 값이 같은 정밀 터치패드가 된다. 합쳐진 칸, 터치패드, "한 화면씩" 설정은 `WheelEvent`를 만들어 보낸다(`tests/ui/turning.test.ts`, #140).
- 대비 테마는 `screens.ts`의 모든 화면을 밝은 것과 어두운 것(`<화면>-contrast-light`, `-dark`)으로 열어 글과 초점 표시가 보이는지 본다(`contrast.test.ts`). 스크린샷과 axe는 `contrastScreens`에 적은 화면만 돈다. 대비 테마를 켠 뒤에 창의 크기를 바꾸면 Chromium이 흉내 내던 색이 풀린다. `fullPage`로 찍을 때도 그래서 보이는 창만 찍는다.
- 초점 표시나 그림의 또렷함처럼 CSS 값으로 알 수 없는 것은 찍은 그림의 픽셀로 잰다(`tests/ui/pixels.ts`). 대비 테마는 색을 그릴 때 바꾸므로 `getComputedStyle`로는 부족하다.
- 글자 200%는 두 가지로 본다. 루트 글자만 키우는 것(`openScreen`의 글자 크기)과 창을 절반으로 줄이는 것이다. Windows의 "텍스트 크기"는 뒤의 것과 같다(`large-text.test.ts`).
- 화면 배율(125%, 150%)에서 달라지는 자리는 `tests/ui/scaled.ts`의 `scaledTest`로 본다. 브라우저를 `--force-device-scale-factor`로 띄운다. Playwright의 `deviceScaleFactor`로는 `scrollHeight`나 `innerHeight`가 반올림될 때의 차이가 나지 않는다. 창의 크기는 `resizeWindow`로 바꾼다.
- 답이 오기 전에 조작이 끝나야 맞는 시험은 `save_ms=200`처럼 시간을 적지 않는다. Windows 러너가 느리면 답이 먼저 와 실패한다. `save_ms=go`로 답을 붙잡고, 조작을 마친 뒤 `screens.ts`의 `answer(page, 'save_ms')`로 보낸다(`updates.test.ts`, #282). 답이 먼저 와도 맞는 시험은 시간을 적어도 된다.
- 자동 재시도를 끈다(`playwright.config.ts`의 `retries: 0`).
- CI의 `ui` job은 화면 시험을 일곱 묶음으로 나눠 따로 돌린다(`ci.yml`의 `shard`). 시험은 파일 안에서도 서로 다른 묶음이나 작업자로 갈라지므로(`fullyParallel`) 다른 시험이 먼저 돈 것에 기대지 않는다. CI에서 실패한 묶음만 다시 볼 때는 `npm run test:ui -- --shard=2/7`처럼 돌린다.
- CI의 화면 시험은 스크린샷을 찍는 이미지 안에서 돈다. 브라우저와 OS 글꼴이 이미지에 들어 있다. 글꼴을 더 깔지 않은 Linux 러너에서 돌렸을 때는 책이나 장의 끝으로 가는 시험(`next-file.test.ts` 등) 8개가 실패했다(#144).
- 긴 목록이 느려지지 않았는지는 시간이 아니라 다시 배치한 횟수로 본다. DevTools의 `LayoutCount`는 `Performance.enable`을 부른 뒤부터 센다(`many-chapters.test.ts`의 `layoutsDuring`, #175).
- 휠을 굴리자마자 누른 키는 스크롤하기 전의 자리를 본다. 브라우저가 휠의 스크롤을 다음 프레임에야 페이지에 알리기 때문이다. 어느 것이 먼저 올지는 그때그때 달라, 휠의 스크롤을 막아 두었다가 키를 처리한 바로 뒤에 옮겨서 본다(`many-chapters.test.ts`의 `wheelThenKey`, #175). 긴 제목이 섞인 긴 목차는 `?book=many_names`로 연다.
- 스크롤한 자리를 견주는 시험에서는 `click`과 `dblclick`에 `scroll: 'none'`을 준다. 누를 요소가 움직이는 중이면 Playwright가 요소를 창의 아래나 위에 맞춰 스크롤한 뒤에 다시 누른다. CI에서 450이어야 할 자리가 96이 됐다(`enter-work.test.ts`, #280).
- 키로 스크롤한 뒤 또 키를 누르려면 `scrollend`를 기다린다. 앞 키의 스크롤이 끝나는 순간에 온 키는 Chromium이 버린다(`about.test.ts`의 `scrollBy`, #76).

### Windows의 Edge로 돌리는 시험

앱은 Windows의 WebView2에서 돌고, CI의 `ui` job은 Linux의 Chromium에서 돈다. 글꼴 높이처럼 Windows에서만 다른 것을 `ui-windows` job이 본다(#185).

- 넣을 파일이 아니라 뺄 파일을 `playwright.windows.config.ts`에 까닭과 함께 적는다. 새 시험 파일은 적지 않아도 돈다. 글꼴 높이, 긴 목록, 키보드 이동, 읽던 자리를 보는 파일은 빼지 않는다.
- Edge에서 조건을 만들 수 없는 시험 하나(배율 150%의 소수 px 창)만 따로 뺀다. 실패하는 시험을 여기에 더하지 않는다.
- 두 OS에서 도는 시험에 OS마다 다른 기대값을 두지 않는다.
- Edge는 페이지마다 `/favicon.ico`를 찾는다. 404면 콘솔 오류가 되므로 시험용 서버가 빈 답을 준다(`tests/ui/vite.config.ts`).
- Edge는 headless에서도 창에 제목 줄과 주소창이 있다. 창의 크기는 `scaled.ts`의 `resizeWindow`로만 바꾼다. 대화 상자의 끝에서 Tab을 누르면 초점이 창의 도구 막대로 나가므로, 초점이 온 것을 본 뒤에 누른다.

### 느려짐 기준

`many-rows.test.ts`가 장 5,000개인 목차, 검색 결과 10,000개, 책 1,000권인 서재를 본다. 시간은 러너마다 달라 견주지 않는다. `cost.ts`의 `costOf`로 동작 하나에 든 배치 횟수, 배치한 화면의 객체 수, 스타일을 다시 계산한 요소 수를 센다(#185).

- 줄이 많은 화면이나 목록의 동작을 더하면 여기에도 더한다. 상한은 지금 값이 아니라 줄마다 일할 때의 값과 견줘 정한다.
- 줄을 모두 만드는 목차에서는 스타일 수를 견주지 않는다. 글꼴이 언제 오는지에 따라 같은 코드에서도 세 배까지 달라졌다.
- 상한을 넘으면 상한을 올리기 전에 줄마다 하는 일이 생겼는지 본다.

### 스크린샷이 늘 같게 그려지는 조건

같은 코드의 그림이 가끔 달라졌다(#99, #188). 원인마다 조건을 하나씩 고정한다.

| 달라진 것 | 원인 | 고정한 조건 |
|---|---|---|
| 둥근 모서리와 글자의 색(대개 1~3단계) | Chromium은 화면이 바뀌면 바뀐 곳만 다시 그린다. 그러면 모서리나 글자의 색이 처음부터 그린 것과 달라지기도 한다. 어디까지 그려진 뒤에 화면이 바뀌는지는 그때그때 다르다 | `--disable-partial-raster`(`playwright.config.ts`) |
| 고르기 상자의 글자가 세로로 1px | 처음 배치한 자리와 다시 배치한 자리가 다르다. `fullPage`로 찍는 동안 다시 배치되기도 하고 안 되기도 한다 | 찍기 전에 늘 다시 배치한다(`screens.ts`의 `layOutAgain`) |
| 시트와 입력 칸이 스크롤된 자리(고지 화면의 뒤에 있는 시트는 43px) | 글꼴이 와서 글이 다시 놓이거나 패널이 미끄러지는 중에 누르거나 쓰면 스크롤이 그때그때 다르다. 누르려는 단추가 움직이면 Playwright가 다른 자리로 스크롤해 다시 누른다 | `openScreen`이 화면을 연 뒤, 도구 막대나 패널을 여는 키(`key`)와 단추를 누를 때마다, 그리고 글자 크기를 정한 끝에, 부른 글꼴이 모두 와서 다시 배치되고 패널이 제자리에 설 때까지 기다린다(`screens.ts`의 `steady`). 대화 상자를 여는 키(`dialog`), 찾기의 Enter와 F3, 쪽을 넘기는 키(`turn`)의 바로 뒤에는 따로 기다리지 않는다 |
| 대비 테마에서 찾기 칸의 커서 | Playwright는 찍는 동안 `caret-color`로 커서를 숨긴다. 대비 테마에서는 숨겨지지 않아 약 0.5초마다 깜빡인다(#223) | 대비 테마는 찍기 전에 초점이 있는 입력 칸만 지금 보이는 색을 그대로 적고 `forced-color-adjust: none`으로 둔다(`screenshots.test.ts`) |

- 한계: 다시 배치한 뒤에 찍으므로 처음 배치만 틀리는 결함은 그림에 나오지 않는다. `layout.test.ts`가 화면마다 처음 배치와 다시 배치한 것의 요소 자리를 견준다(#121). 요소 안에서 글자만 움직인 것은 이 시험도 보지 못한다.

- CI의 Linux 이미지에서 첫째 조건을 빼면 20번 가운데 16번 그림이 달라졌다. 둘째 원인은 macOS의 같은 Chromium에서만 재현했다. Linux에서는 둘째 조건을 빼고 20번 돌려도 모두 통과했다. #35 때 CI에서 정렬 상자의 글자가 1px 움직인 것과 증상이 같아 함께 고정한다.
- 브라우저 인자는 `run-server`를 `--unsafe`로 띄워야 브라우저에 닿는다. 빼면 오류 없이 버려진다(`scripts/ui-shots.mjs`). `screenshots.test.ts`가 브라우저의 명령줄을 읽어 확인한다.
- 그림이 다시 흔들리면 허용 오차를 올리지 않는다. 같은 화면을 되풀이해 찍어 달라지는 픽셀의 자리부터 본다.
- 글자 1px과 테두리 색 한 단계는 `screenshots.test.ts`가 일부러 바꿔 보고, 기준 이미지와 다르다고 나오는지 확인한다.

## 실제 앱 연기 시험

- `tests/smoke/`에 두고 `node --test`로 돌린다. `launch.mjs`의 `launchApp`이 tauri-driver와 앱을 띄우고 닫는다.
- `launchApp`이 돌려준 앱은 그 뒤의 준비가 실패해도 닫는다. 드라이버는 스스로 끝나지 않아, 닫지 않으면 job이 시간 제한까지 멈추고 실패한 까닭도 로그에 남지 않는다. 접근성과 NVDA 시험의 이 경로는 `scripts/smoke-cleanup.test.mjs`가 앱 없이 돌려 본다(`test:scripts`). 접근성, NVDA, 휠 시험의 `after`는 정리를 `cleanUp`(`clean-up.mjs`)에 하나씩 넘겨, 하나가 실패해도 나머지를 마저 한다. NVDA와 휠의 것은 같은 시험이 본다.
- 핵심 시나리오(열기, 위치 저장·복원, 원본 불변, 연결 0건, 닫기)는 `scenario.test.mjs`, 기능별 시험은 `app.test.mjs`, 창과 Windows 설정은 `window.test.mjs`, 마우스 휠은 `wheel.test.mjs`, 앱을 켤 때 창에 나오는 바탕색은 `first-paint.test.mjs`, 접근성은 `accessibility.test.mjs`와 `nvda/nvda.test.mjs`다. 앱과 포트가 하나뿐이라 파일을 차례로 돌린다(`scripts/smoke.mjs`의 `--test-concurrency=1`). 파일을 더하면 거기에도 적는다.
- 앱은 임시 데이터 폴더로 띄운다(`MOON_PAGE_DATA_DIR`, 개발 빌드만). 실제 데이터 폴더에 파일을 만들거나 고치지 않는다. 폴더를 미리 채우거나 다시 켤 때는 `makeDataDir`로 만들어 `launchApp`에 넘긴다.
- WebView2의 데이터 폴더는 `launchApp`이 켤 때마다 새로 만들고 닫을 때 지운다. `RUNNER_TEMP`가 있으면 그 아래에, 없으면 OS의 임시 폴더에 둔다. GitHub 러너의 C:에 두면 디스크가 느린 때에 첫 화면이 15초를 넘기도 했다(#145). 지우지 못하면 알리기만 하고 시험은 실패하지 않는다. `launchApp`을 거치지 않고 직접 띄운 앱은 앱의 기본 폴더(docs/architecture.md 6.6절의 `EBWebView`)를 쓴다.
- 앱은 하나만 뜬다. `launchApp`은 앞에 띄운 앱이 끝나기를 기다린다. 개발하던 앱이 떠 있으면 닫고 돌린다.
- `launchApp`은 앱의 화면이 나오기를 기다리지 않는다. 막 돌아온 때에는 드라이버가 빈 문서(`about:blank`)에 붙어 있고 웹뷰의 크기도 창과 다를 수 있다. 앱의 요소가 나온 뒤에 잰다(#207).
- 드라이버는 4444와 4445 포트를 쓴다. msedgedriver는 tauri-driver보다 늦게 끝나므로, 앱을 닫을 때 앱과 두 드라이버의 프로세스가 모두 끝나기를 기다린다(`launch.mjs`의 `stop`). 다른 작업의 msedgedriver가 떠 있으면 이름만 보고 구별하지 못해 앱을 닫을 때마다 실패한다. 그 작업을 끝내고 돌린다.
- 실패 문구로 원인을 가른다. "드라이버를 띄우지 못했습니다"는 앱을 띄우기 전의 실패이고, "드라이버는 떴지만 앱을 열지 못했습니다"는 그 뒤의 실패다.
- 로그에 `connect failed: 10055`가 있고 "드라이버는 떴지만 앱을 열지 못했습니다: … unable to connect to renderer"로 실패하면 앱의 문제가 아니다. Windows 11과 Server 2025에서 msedgedriver의 소켓에 자동 할당된 포트가 65535번이면 연결이 실패한다. CI는 `smoke` job에서 이 포트를 자동 할당 범위에서 뺀다. 내 PC의 설정은 바꾸지 않으므로 로컬에서는 드물게 날 수 있다. msedgedriver 161부터는 고쳐져 있어, 그 버전이 되면 `ci.yml`의 단계와 이 항목을 지운다(#112).
- WebView2와 버전이 맞는 msedgedriver는 selenium-webdriver에 든 Selenium Manager가 찾거나 받는다.
- 문구는 `src/lib/strings/ko.ts`에서 가져온다.
- 화면을 찍으려면 시험에서 그 화면이 다 뜨기를 기다린 뒤 `await app.capture('<이름>')` 한 줄을 부른다. 글꼴이 다 온 뒤에 찍고, 불러오지 못한 글꼴이 있으면 시험이 실패한다(`launch.mjs`의 `capture`).
- 찍은 화면은 `test-results/smoke/<이름>.png`에 남는다. git이 무시하는 폴더다. `scripts/smoke.mjs`가 시험을 시작할 때 한 번 비운다. 앱 빌드가 실패하는 등 시험이 시작되지 않으면 지난 화면이 남는다. `launch.mjs`에서는 비우지 않는다. 시험 파일마다 따로 불러오므로 앞 파일이 찍은 화면이 지워진다.
- CI의 `smoke` job은 이 폴더의 PNG를 `smoke-screens` 아티팩트로 올린다. 시험이 실패해도 찍은 화면이 있으면 올리고, 하나도 없으면 job이 실패한다. 받는 방법은 [ui.md](ui.md) "실제 앱 화면 받아 보기"에 있다.
- 기준 이미지와 비교하지 않는다. 사람이나 검증 세션이 열어 본다. 비교는 `ui-shots` job이 맡는다.
- 업데이트 확인을 켜지 않는다. 실제 GitHub에 요청한다. 확인하는 동작은 `src-tauri/src/update.rs`의 가짜 전송으로 시험한다. 예외: 네트워크를 먼저 막고 앱을 띄우는 시험은 켤 수 있다(`scenario.test.mjs`의 "네트워크가 막힌 실제 앱").
- 클립보드와 브라우저를 건드리는 시험(문제 보고서 복사)은 `CI` 환경 변수가 있을 때만 돈다(`app.test.mjs`).
- 창을 Win32 함수로 읽거나 바꿀 때는 `app-window.mjs`의 `inWindow`를 쓴다. `MainWindowHandle`은 창이 최소화됐거나 숨어 있으면 tao가 이벤트를 받으려고 만든 다른 창을 준다.
- 창을 닫을 때는 WebDriver가 아니라 창 닫기 메시지(`CloseMainWindow`)를 보낸다. 그래야 앱이 정상 종료를 거친다. Windows에서만 할 수 있다(`scenario.test.mjs`의 `closeWindow`).
- 네트워크 연결은 `connections.mjs`로 기록한다. 감사 설정과 방화벽을 바꾸므로 `CI`가 있을 때만 돈다. 시험 도구의 연결이 하나도 없으면 기록이 꺼진 것으로 보고 실패한다.
- 화면 읽기 프로그램이 받는 이름과 역할은 `uia.mjs`의 `readElements`로 읽는다. UI Automation 트리를 읽는 순서대로 늘어놓은 것이다. 제목의 단계는 여기에 나오지 않아 NVDA 시험이 본다.
- NVDA 시험은 `CI`가 있을 때만 돈다. NVDA를 켜고 끄며 키보드 초점을 가져간다.
  - NVDA와 Guidepup은 `tests/smoke/nvda/package.json`으로 따로 받는다. 저장소의 `npm ci`는 받지 않는다. 준비하는 명령은 `ci.yml`의 `smoke` job에 있다.
  - 이 `package.json`의 `overrides`는 Guidepup이 쓰는 `plist`를 취약점(GHSA-rwwr-mcmf-whxp)이 고쳐진 5.0.1로 올린다. Guidepup이 스스로 올리면 지운다.
  - Dependabot은 이 폴더를 보지 않는다. 사람이 올린다.
  - Guidepup은 한글을 누르지 못한다. 한글은 WebDriver로 넣는다.
  - NVDA는 "제1화"를 "제 1화"처럼 띄어 말한다. 빈칸을 빼고 견준다.
  - NVDA를 켠 직후에는 초점이 아직 웹 문서 밖에 있을 때가 많다. 그때는 두 줄로 보이는 장 제목을 두 번에 나눠 읽고, 문서 안에서는 한 번에 읽는다. 그래서 `before`가 서랍을 여닫아 문서 안의 요소를 읽는 것을 확인한 뒤에 시험을 시작한다(#273).
- 대비 테마, 화면 배율, 텍스트 크기를 바꾸는 시험도 `CI`가 있을 때만 돈다(`display.mjs`). 끝나면 되돌린다. CI의 화면은 1920×1080까지만 커져서 배율은 175%까지만 본다.
- 실제 키보드와 마우스는 `input.mjs`로 넣는다(`SendInput`). WebDriver의 키는 웹뷰로 바로 가서 Windows의 입력기와 웹뷰가 스스로 쓰는 단축키(F1, Ctrl++)를 거치지 않는다. 대화 상자의 끝에서 누른 Tab도 다르다. 실제 키보드로 누르면 초점이 곧바로 대화 상자로 돌아오지만, WebDriver의 키로는 문서 밖에 머문다(#203). 이런 것을 보는 시험(`input.test.mjs`, `ime.test.mjs`, 대화 상자의 Tab, 스크롤하는 키, 휠을 보는 `dialogs.test.mjs`, 웹뷰의 찾기·인쇄·새로 고침과 본문의 복사, Ctrl+휠, Alt+F4를 보는 `browser-keys.test.mjs`)과 배율을 바꾸거나 Windows를 끝낼 때의 메시지를 보내는 시험(`session.test.mjs`)은 `npm run test:smoke:input`으로 돌린다(#66).
  - 시험만 2분 가까이 걸려 `smoke`에 넣지 않고 `.github/workflows/windows-input.yml`에서 돌린다. 앱이나 `tests/smoke/`를 고친 PR에서 돌고, 손으로도 돌릴 수 있다.
  - 내 PC에서는 `CI`가 없어 모두 건너뛰고 성공으로 끝난다. `CI`를 켜고 돌리지 않는다. 마우스와 키보드를 가져가고 해상도, 배율, 입력 언어를 바꾼다. 끝나면 해상도와 입력 언어는 되돌리지만, 배율은 쓰던 값이 아니라 권장 배율이 되고 `ctfmon`은 뜬 채 남는다.
  - 정리는 `cleanUp`(`clean-up.mjs`)에 하나씩 넘긴다. 하나가 실패해도 나머지를 마저 한다. 이 경로는 `scripts/smoke-input-cleanup.test.mjs`가 앱 없이 돌려 본다.
  - `windows-input.yml`의 `paths`에는 앱에 들어가는 폴더를 통째로 적는다. 앱에 들어가는 폴더나 설정 파일이 저장소 맨 위에 새로 생기면 `paths`와 `scripts/ci-workflow.test.mjs`의 목록에 함께 적는다.
  - 입력은 맨 앞의 창이 받는다. 누르기 전에 `front()`를 부른다. 앱이 맨 앞에 오지 못하면 실패한다. 러너에서는 검색 창이 앞을 가리기도 한다.
  - 창은 `putWindow`(`place.mjs`)로 옮긴다. 창이 요청한 자리와 크기가 되고 웹뷰가 따라올 때까지 기다리고, 아니면 요청한 값과 실제 값을 적고 실패한다(#198). 최대화한 창은 `restore()`로 풀고 `waitForPlace`로 기다린 뒤에 옮긴다. WebDriver의 `setRect`는 앱의 창이 아니라 웹뷰만 바꿔 둘의 크기가 어긋나므로 쓰지 않는다(#219).
  - 한국어 입력기는 러너에 들어 있다. 입력 언어를 바꾸고 `ctfmon`을 띄운 뒤, 초점이 있는 창의 자판을 바꿔야 한글이 조합된다(`ime.test.mjs`).
- 내용이 같은 파일은 앱이 같은 책으로 합친다. 책을 여럿 여는 시험은 책마다 글을 다르게 쓴다.
- Windows의 앱 밝기 설정을 바꾸는 시험도 `CI`가 있을 때만 돈다. 레지스트리 값을 바꾸고 끝나면 되돌린다(`app.test.mjs`, `first-paint.test.mjs`).
- 휠은 `SendInput`으로 굴린다. 휠 설정과 "텍스트 크기"를 바꾸므로 이것도 `CI`가 있을 때만 돌고 끝나면 되돌린다. 배율은 "텍스트 크기"로 만든다. 1% 단위로 정할 수 있고, WebView2가 화면 배율에 곱해 `devicePixelRatio`로 준다. 휠의 값은 화면 배율을 바꿨을 때와 같았다(#140). 받은 값은 시험 결과에 적는다(`wheel.test.mjs`).
- 앱을 켜는 동안의 색은 `window-colors.mjs`의 `watchColors`로 잰다. 드라이버 없이 앱을 켜고, 창이 보이는 순간부터 화면을 20ms쯤마다 읽어 창의 1%보다 넓은 색을 적는다. 창이 보인다고 한 뒤에도 50ms쯤은 뒤에 있던 것이 보이므로, 뒤에 정한 색의 창을 깔아 가른다(#135).
- 재는 시간은 창이 그려진 때부터 센다. 창이 보인 때부터 세면 느린 러너에서 그려지기 전에 끝난다(#163). 그려지기는 15초까지 기다리고, 넘으면 "창이 그려지지 않았다"로 실패한다. CI에서 이 파일을 15번 되풀이했을 때 가장 긴 것이 182ms였다. 켤 때마다 걸린 시간이 로그에 "그려지기까지"로 남는다.
- 화면 코드의 실패는 WebView2의 정책에 스크립트를 끄는 Chromium 인자를 넣어, 웹뷰의 실패는 WebView2의 프로세스를 끝내 흉내 낸다(`first-paint.test.mjs`). 다른 앱의 WebView2도 끝나므로 CI에서만 돈다.

## 성능

무엇을 어느 층에서 재는지는 docs/architecture.md 9장에 있다. 기준 PC에서 하는 순서는 docs/perf/reference-pc.md에 있다.

- 회귀 검사: CI의 `perf` job이 `npm run perf:check`로 Rust 벤치를 `--quick`으로 돌린다. `scripts/perf-baseline.json`의 5배를 넘으면 실패한다. 수치 목표는 판정하지 않는다. 기준값은 CI의 Windows 러너에서 잰 것이라 다른 PC에서 돌린 결과로 판단하지 않는다.
- 벤치를 더하거나 지우면 `perf:check`가 실패한다. 벤치를 지웠으면 기준값에서 그 줄을 지운다. 더했거나 일부러 느리게 바꿨으면 기준값을 다시 잰다.
  1. "성능 측정" 워크플로(`.github/workflows/perf.yml`)를 돌린다. 러너 세 대에서 다섯 번씩 잰다.
  2. 아티팩트 `perf-bench-1`~`3`을 받아 `npm run perf:check -- --record <파일>...`을 돌린다. 중앙값을 기준값으로 적고 퍼짐을 찍는다.
- 참고 측정: 같은 워크플로가 실제 앱(`perf:app`)과 화면(`perf:web`)도 잰다. 손으로 돌리거나 측정 도구를 바꾼 PR에서만 돈다. 러너에는 GPU가 없어 스크롤과 그리기 값은 기준 PC보다 느리다. 기준 PC의 값과 섞지 않는다.
- 시험 자료(10·50·100MB 책과 1,000권 서재)는 `crates/moon-library/examples/perf_data.rs`가 `target/perf/files/`에 만든다.
- 계측 표시를 더할 때는 `perf::mark("이름")`(Rust)이나 `src/lib/perf.ts`의 함수를 쓴다. 이름은 코드에 적은 글자여야 한다. 화면 쪽 이름은 `src/lib/perf.test.ts`에도 더한다.

## scripts(node --test)

- `node:test`와 `node:assert/strict`를 쓴다. 외부 의존성이 없다.
- CI는 이 시험을 Linux(`web` job)와 Windows(`perf` job)에서 모두 돌린다.
- 다른 프로그램을 부르는 스크립트는 `PATH` 앞에 가짜를 두고 시험한다. Windows의 `spawnSync('이름')`은 셸 스크립트를 건너뛰고 진짜 프로그램을 부르므로 `node` 실행 파일을 `이름.exe`로 복사해 쓴다(`scripts/security-check.test.mjs`의 `bin`). 시험하려고 스크립트에 부를 프로그램을 바꾸는 설정을 만들지 않는다.
- `ci.yml`의 `build-plan`과 `ci-passed`가 내리는 판정은 그 단계의 셸 코드를 bash와 jq로 그대로 돌려 시험한다(`scripts/ci-workflow.test.mjs`). Linux에서만 도는 단계라 Windows에서는 건너뛴다. bash나 jq가 없는 PC에서도 건너뛰지만 CI의 Linux에서는 실패한다.
- git을 다루는 스크립트는 임시 폴더에 git 저장소를 만들어 커밋을 쌓고 판정한다. 테스트가 끝나면 지운다(`scripts/test-guard.test.mjs`, `scripts/identifier-scan.test.mjs`).
- 식별 정보 스캔 시험의 금지어는 지어낸 값만 쓰고, 목록 파일은 임시 폴더에 만들어 `MOON_PAGE_DENYLIST`로 넘긴다.
- pre-push 훅은 임시 저장소의 `core.hooksPath`를 저장소의 `.githooks`로 맞추고 임시 bare 원격으로 실제 `git push`를 해서, 막힌 push가 원격에 아무것도 남기지 않는지 본다(`scripts/identifier-scan.test.mjs`). 공개 저장소로 금지어 커밋을 push해 시험하지 않는다.

## CI에서 테스트 수 확인

- CI는 실제로 돈 테스트 수를 단계 요약에 남긴다. nextest, vitest, scripts 테스트 중 하나라도 0개면 실패한다(`.github/workflows/ci.yml`의 "테스트 수"). scripts 테스트는 Linux와 Windows에서 따로 센다.
- 테스트를 지우거나 약하게 바꾸면 `test-guard`가 잡는다(AGENTS.md "test-guard").
