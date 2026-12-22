# 기술 스택 조사

- 작성일: 2026-12-15
- 이슈: [#2 조사: 기술 스택 선택](https://github.com/zzunsik/moon-page/issues/2)
- 상태: **결정 반영(2026-12-15).** 소유자가 의견 수렴 페이지에서 12개 항목을 정했다. 추천과 다르게 정한 항목은 Rust 테스트(cargo-nextest) 하나다. 각 절에는 결정과 함께 처음 추천과 그 근거를 남겼다.

이 문서는 항목마다 후보, 결정(처음 추천), 근거, 버린 이유, 다시 볼 조건을 적는다. 버전은 2026-12-15에 공식 레지스트리(npm, crates.io)와 공식 문서에서 확인한 값이다. 확인하지 못한 것은 "확인 필요"로 표시했다.

## 요약

| 항목 | 결정(2026-12-15) | 처음 추천과 비교 |
|---|---|---|
| 지원 OS | Windows만 정식 지원. 코드는 OS에 묶이지 않게 쓴다 | 추천대로 |
| 프론트엔드 | Svelte 5 + TypeScript + Vite | 추천대로 |
| 패키지 매니저 | npm (`package-lock.json`, `npm ci`) | 추천대로 |
| Rust 도구 고정 | `rust-toolchain.toml`에 정확한 버전(1.100.1)과 rustfmt·clippy. `Cargo.toml`의 `rust-version`은 "1.100". 몇 달에 한 번 올린다 | 추천대로 |
| 텍스트 처리 위치 | TXT는 Rust (인코딩 감지, 장 분할, 검색). 웹뷰는 받은 조각만 그린다. v1은 TXT만 다룬다(#7 결정) | 추천대로 |
| 저장소 | SQLite + rusqlite(`bundled`) + rusqlite_migration. Rust 쪽에서만 접근 | 추천대로 |
| Rust 테스트 | **cargo-nextest**(`cargo nextest run`, 자동 재시도 끔). doctest는 `cargo test --doc`으로 따로 돌린다 | **추천(`cargo test`)과 다름** |
| 프론트엔드 테스트 | Vitest + @testing-library/svelte (jsdom) | 추천대로 |
| E2E·스크린샷 | Playwright + Vite 개발 서버 + `@tauri-apps/api/mocks`. 실제 앱 연기 시험은 #11에서 정한다 | 추천대로 |
| 접근성 검사 | axe-core(@axe-core/playwright) | 추천대로 |
| 린트·포맷 | rustfmt, clippy(`-D warnings`), ESLint + eslint-plugin-svelte, Prettier + prettier-plugin-svelte | 추천대로 |
| 검사 명령 묶기 | npm scripts (`npm run check` 하나) | 추천대로 |

## 이미 정한 것

- 데스크톱 앱. Tauri 2와 Rust.
- 조사 시점의 Tauri 2 최신 안정판은 `tauri` 2.13.1(2026-12-12), `@tauri-apps/cli` 2.13.1, `@tauri-apps/api` 2.13.0이다. 라이선스는 Apache-2.0 OR MIT다. ([crates.io](https://crates.io/crates/tauri), [npm cli](https://www.npmjs.com/package/@tauri-apps/cli), [npm api](https://www.npmjs.com/package/@tauri-apps/api))
- 2026-12-13에 Tauri 3.0.0-alpha.7이 나왔다. 안정판이 아니므로 쓰지 않는다. ([releases](https://github.com/tauri-apps/tauri/releases))

---

## 1. 지원 OS

### 후보

| 후보 | 내용 |
|---|---|
| Windows만 | 소유자 사용 환경. 웹뷰는 WebView2(Chromium) 하나 |
| Windows + macOS | WKWebView가 더해진다. 공증에 Apple 유료 계정이 필요 |
| 세 OS 모두 | WebKitGTK가 더해진다. 배포판마다 웹뷰 버전이 다르다 |

### OS별로 바뀌는 것

| | Windows | macOS | Linux |
|---|---|---|---|
| 웹뷰 | WebView2. Chromium 기반, Evergreen으로 자동 갱신. Windows 10 1803 이상·11에 기본 포함 ([prerequisites](https://v2.tauri.app/start/prerequisites/)) | WKWebView. OS 업데이트로만 갱신된다 ([webview-versions](https://v2.tauri.app/reference/webview-versions/)). 최소 macOS는 문서마다 10.13·10.15로 다르다(확인 필요) | WebKitGTK(webkit2gtk-4.1). 버전이 배포판마다 다르다 ([prerequisites](https://v2.tauri.app/start/prerequisites/)) |
| CI 러너 | `windows-latest` = Windows Server 2025 x64 | `macos-latest` = macOS 26 arm64 | `ubuntu-latest` = Ubuntu 26.04 x64 ([runner-images](https://github.com/actions/runner-images)) |
| CI 비용 | 공개 저장소의 표준 러너는 무료다 ([GitHub 문서](https://docs.github.com/en/billing/concepts/product-billing/github-actions)). 돈보다 시간이 문제다. OS 하나를 더하면 Rust 빌드 한 벌과 캐시 한 벌이 더 든다 | 〃 | 〃 |
| 서명 | 필수는 아니다. 서명이 없으면 SmartScreen 경고가 뜨고 Smart App Control이 막을 수 있다 ([Tauri](https://v2.tauri.app/distribute/sign/windows/)). Azure Artifact Signing은 개인은 미국·캐나다만 가입할 수 있어 한국 개인은 못 쓴다 ([quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)). 가격은 Basic 월 $9.99(서명 5,000건), Premium 월 $99.99(서명 100,000건)이고, 한도를 넘으면 서명당 $0.005다([가격 페이지](https://azure.microsoft.com/en-us/pricing/details/artifact-signing/), 2026-12-15 확인. 금액은 스크립트가 채우므로 정적 HTML에는 보이지 않는다). OV 인증서 가격은 업체마다 달라 확인 필요. EV도 SmartScreen 평판을 바로 주지 않는다 ([MS Learn](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)) | 배포하려면 Apple Developer Program 연 $99와 공증이 필요하다 ([Apple](https://developer.apple.com/kr/programs/), [Tauri](https://v2.tauri.app/distribute/sign/macos/)). 공증이 없으면 Gatekeeper가 막는다 ([Apple 보안 가이드](https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web)) | 필수 서명이 없다고 본다(공식 근거 확인 필요). AppImage는 gpg 서명을 붙일 수 있다 ([Tauri](https://v2.tauri.app/distribute/sign/linux/)) |
| 웹뷰 차이 | 개발 브라우저(Chromium)와 엔진이 같아 차이가 가장 적다 | Safari 계열. CSS·폰트 렌더링·스크롤 동작이 다를 수 있다. Playwright WebKit은 Safari와 같지 않다 ([Playwright](https://playwright.dev/docs/browsers)). WKWebView와 같다고 볼 근거도 없다 | WebKit 계열이고 버전 편차가 크다. 한글 폰트는 배포판 설치 상태에 달려 있다 |
| E2E 도구 | tauri-driver 지원 | tauri-driver 미지원: "macOS has no WKWebView driver tool available". 대신 WebdriverIO의 `@wdio/tauri-service`가 앱 안 WebDriver 서버로 macOS도 지원한다 ([Tauri WebDriver](https://v2.tauri.app/develop/tests/webdriver/)) | tauri-driver 지원(WebKitWebDriver 필요) |
| 스크린샷 기준 이미지 | 한 벌 | OS별 기준 이미지가 따로 필요하다 | 〃 |
| 설치 파일 | MSI(WiX, Windows에서만 빌드), NSIS ([Tauri](https://v2.tauri.app/distribute/)) | .app, DMG | deb, rpm, AppImage 등 |

### 결정(2026-12-15): Windows만

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- 소유자가 Windows를 쓴다. 직접 확인할 수 있는 OS만 정식 지원하는 것이 맞다.
- 웹뷰가 하나면 화면 검증(#11) 기준 이미지가 한 벌이고, Chromium으로 돌린 Playwright 결과가 실제 앱과 가깝다.
- 서명 비용이 macOS 분만큼 줄어든다.
- 대신 코드는 OS에 묶지 않는다. 경로는 Tauri `path` API로 다루고, Windows 전용 API는 쓰지 않는다. 그러면 나중에 OS를 늘리기 쉽다.

### 버린 이유

- Windows + macOS: 소유자가 macOS에서 직접 확인할 수 없다. 연 $99가 들고, WKWebView 차이로 화면 검증이 두 벌이 된다.
- 세 OS 모두: 위 비용에 WebKitGTK 버전 편차가 더해진다. 지금 사용자가 없다.

### 다시 볼 조건

- 소유자가 macOS나 Linux를 쓰게 되거나, 해당 OS 사용자의 요청이 생길 때.
- Linux는 서명 비용이 없으므로, 요청이 오면 macOS보다 먼저 검토할 수 있다.

---

## 2. 프론트엔드

### 후보

| 후보 | 버전·라이선스 | 요약 |
|---|---|---|
| Vanilla TS + Vite | Vite 8.4.4, TypeScript 7.0.2 / MIT, Apache-2.0 | 의존성 없음. 상태 관리와 DOM 갱신을 직접 짠다 |
| Svelte 5 | 5.61.1 / MIT | 컴파일러. 런타임이 작다. runes 문법 |
| SolidJS | 2.0.5 / MIT | 세밀한 반응성. JSX. latest가 막 2.x로 올라갔다 |
| React | 19.3.1 / MIT | 생태계와 학습 자료가 가장 많다. 가상 DOM |
| Rust WASM (Leptos, Dioxus) | Leptos 0.8.23 MIT, Dioxus 0.7.10 MIT OR Apache-2.0 | 한 언어로 통일. 0.x 버전 |

출처: [vite](https://www.npmjs.com/package/vite), [typescript](https://www.npmjs.com/package/typescript), [svelte](https://www.npmjs.com/package/svelte), [solid-js](https://www.npmjs.com/package/solid-js), [react](https://www.npmjs.com/package/react), [leptos](https://crates.io/crates/leptos), [dioxus](https://crates.io/crates/dioxus). create-tauri-app 템플릿에는 vanilla, svelte, react, solid, leptos가 모두 있다 ([create-tauri-app](https://github.com/tauri-apps/create-tauri-app)).

### 기준별 비교

| 기준 | Vanilla TS | Svelte 5 | SolidJS | React | Leptos·Dioxus |
|---|---|---|---|---|---|
| 긴 본문 렌더링 | 측정함(아래) | 측정함(아래) | 측정 안 함. 가상 DOM 없음, Svelte와 비슷할 것으로 본다 | 측정 안 함. 가상 DOM 비교 비용이 더 든다 | 측정 안 함. JS↔WASM 경계를 DOM 조작마다 건넌다 |
| 번들 크기(시험 앱, gzip) | 약 1.5KB | 약 15.5KB | 확인 안 함 | 최소 앱 68.29KB | WASM 파일이 붙는다 |
| 테스트 도구 | @testing-library/dom 10.4.2 | @testing-library/svelte 5.4.2 | @solidjs/testing-library 0.8.10. solid-js 2.x 지원은 확인 필요 | @testing-library/react 16.3.3 | wasm-bindgen-test 등. Vitest 쪽 도구와 따로 논다 |
| 코딩 에이전트가 다루기 | 쉬움. 다만 화면이 커지면 구조를 매번 새로 짠다 | 보통. 옛 Svelte 4 문법을 섞을 위험이 있다. 공식 [llms.txt](https://svelte.dev/llms.txt)로 줄일 수 있다 | 보통. 2.x가 새로 나와 자료가 1.x 위주다 | 가장 쉬움 | 어려움. 버전 변화가 크고 자료가 적다 |
| 생태계 | 없음(필요 없음) | 충분. Tauri 공식 템플릿 | 작은 편 | 가장 큼 | 작음 |

번들 크기 출처: 아래 측정의 `vite build` 결과. 수치는 진입 코드에 공통 시험 코드 1.20KB를 더한 값이다. Svelte 진입 코드에는 런타임이 들어 있다. React는 `createRoot`로 `<p>` 하나를 그리는 최소 앱을 같은 Vite로 빌드한 값이다.

### 측정

상위 두 후보로 Vanilla TS와 Svelte 5를 골라 쟀다. 골라낸 이유: 둘 다 가상 DOM이 없어 긴 본문에 유리하고, 번들이 작고, Tauri 공식 템플릿이 있다. SolidJS는 Svelte와 성격이 비슷한데 2.x 전환 직후라 테스트 도구 호환이 불확실해 뺐다.

#### 조건

- 기계: Windows 11 Pro, AMD Ryzen 5 3600(6코어), 메모리 16GB, NVIDIA RTX 2060, 144Hz 모니터.
- 브라우저: **Google Chrome 159.0.8154.58, 헤드리스**(Playwright `playwright-core` 1.66.0, `channel: 'chrome'`, `headless: true`). Chrome은 WebView2와 같은 Chromium 엔진이다. 이 PC의 WebView2 런타임은 158.0.4370.61로 한 판 낮다. **Tauri 앱 안의 WebView2에서 잰 값이 아니다.** IPC로 텍스트를 넘기는 비용도 들어 있지 않다.
- 헤드리스의 영향
  - GPU 가속은 켜져 있었다. 페이지 안 WebGL 렌더러가 `ANGLE (NVIDIA GeForce RTX 2060, Direct3D11)`로 나왔다.
  - 프레임 주기: 측정 전 빈 프레임 30개의 간격 중앙값이 6.9~7.0ms였다. 화면 창과 같은 144Hz 수준이다.
  - 다만 헤드리스는 그린 결과를 실제 모니터에 내보내지 않는다. 화면 합성·표시 비용은 빠져 있다. 그래서 첫 표시와 스크롤 값은 실제 창보다 조금 낙관적일 수 있다.
- 측정 PC 부하
  - 측정과 관계없는 Java 프로세스가 CPU를 계속 쓰고 있었다. 이 프로세스는 이 작업이 띄운 것이 아니라서 멈추지 않았다.
  - 매 회차 직전 2초 동안 잰 CPU 사용률은 중앙값 51%, 범위 19~99%였다.
  - 부하의 영향을 줄이려고 두 가지를 했다.
    - 9회를 반복했고, 회차마다 6개 조합의 순서를 무작위로 섞었다.
    - 같은 회차 안에서 Vanilla와 Svelte를 짝지어 비교했다.
- 창 크기 1280×900, 본문 폭 42em, 글꼴 맑은 고딕 18px, 줄 간격 1.8.
- 시험 텍스트: 지어낸 한국어 문장 16개를 섞어 만든 UTF-8 10,485,778바이트(4,389,956자), 문단 40,818개, 장 제목 103개. 실제 소설이 아니다.
- 빌드: `vite build`(Vite 8.4.4, Svelte 5.61.1) 결과를 `vite preview`로 띄웠다. 텍스트는 같은 서버에서 `fetch`로 받는다(디스크 캐시 영향 있음).
- 그리는 방식 세 가지를 두 틀에 똑같이 적용했다.
  - `full`: 문단 40,818개를 전부 `<p>`로 그린다.
  - `cv`: 64문단씩 `<section>`으로 묶고 CSS `content-visibility: auto`를 건다. 화면 밖 묶음은 배치·그리기를 미룬다.
  - `chapter`: 첫 장(제목 포함 400문단)만 그린다. 실제 뷰어가 장 단위로 그리는 경우를 흉내 낸다. 단, 10MB 전체를 받아 JS로 디코딩·분할하는 시간은 그대로 들어 있다.
- 지표
  - 첫 표시: 페이지 이동 시작부터 다음 단계를 모두 지나 `requestAnimationFrame` 두 번이 지날 때까지다. 즉 첫 화면이 그려진 시점이다.
    1. 텍스트 받기
    2. 디코딩
    3. 문단 분할
    4. DOM에 넣기
  - 구간 시각
    - 받기 끝: Resource Timing의 `responseEnd`
    - 디코딩 끝: `TextDecoder` 직후
    - 분할 끝: `split`·`filter` 직후
    - DOM 넣기: 분할 끝부터 DOM 삽입 완료까지. Svelte는 `mount`와 `tick`까지다
    - 첫 그리기: DOM 넣기 끝부터 rAF 두 번까지. 스타일 계산, 배치, 그리기가 들어간다
  - 스크롤 끊김
    - 매 프레임 2,400px씩 끝까지 내리면서 프레임 간격을 잰다. 정상 간격은 약 6.9ms다.
    - 33ms를 넘는 프레임 수와 Long Task 수를 센다.
    - 이어서 맨 위에서 맨 끝으로 점프하는 시간을 잰다.
  - 메모리
    - 기준값: 강제 GC 뒤 렌더러 프로세스의 private bytes(Windows `Get-Process`).
    - JS 힙(CDP `Performance.getMetrics`)은 참고값이다. 문자열 보관 방식 때문에 실제보다 작게 나오는 것으로 보인다.
- 이 시험에서 쓴 성능 기준(소유자가 정한 값이 아니라 이 측정을 위해 둔 값):
  - 첫 표시 1초 이내
  - 스크롤 프레임 중앙값이 화면 주기(6.9ms)를 지킨다
  - 33ms 초과 프레임이 거의 없다

#### 결과: Chrome 헤드리스, 9회

- 중앙값이다. 괄호는 9회 범위다.
- "33ms 초과"는 9회 중앙값(괄호는 최댓값) / 전체 프레임 수다.
- 최대 프레임과 Long Task는 9회 중 최댓값이다.

| 틀 | 방식 | 첫 표시 ms | 받기 끝 / 분할 끝 ms | DOM 넣기 ms | 첫 그리기 ms | 프레임 p50 / p95 / 최대 ms | 33ms 초과 프레임 | Long Task | 끝으로 점프 ms | 렌더러 메모리 MB (로드 후 → 끝까지 스크롤 후) |
|---|---|---|---|---|---|---|---|---|---|---|
| Vanilla | full | 2,860 (2,161–5,585) | 186 / 264 | 77 (55–258) | 2,537 (1,535–3,643) | 13.9 / 20.9 / 493.0 | 3 (20) / 1,637 | 0 | 21 | 268 → 271 |
| Svelte 5 | full | 3,278 (2,416–4,208) | 176 / 248 | 202 (193–335) | 2,616 (2,002–2,837) | 14.0 / 20.9 / 312.5 | 3 (23) / 1,637 | 2 | 21 | 290 → 294 |
| Vanilla | cv | 406 (379–770) | 188 / 262 | 65 (55–106) | 87 (66–268) | 6.9 / 7.0 / 48.6 | 0 (1) / 1,510 | 0 | 14 | 64 → 262 |
| Svelte 5 | cv | 777 (460–1,073) | 191 / 269 | 219 (145–275) | 196 (61–317) | 6.9 / 7.0 / 90.3 | 0 (3) / 1,510 | 0 | 14 | 85 → 287 |
| Vanilla | chapter | 382 (365–1,735) | 175 / 256 | 2 (1–3) | 119 (71–154) | 6.9 / 7.1 / 41.6 | 0 (2) / 17 | 0 | 14 | 32 → 32 |
| Svelte 5 | chapter | 396 (355–523) | 175 / 261 | 8 (7–10) | 127 (77–151) | 6.9 / 7.0 / 7.2 | 0 (0) / 17 | 0 | 14 | 37 → 38 |

같은 회차 안에서 짝지은 첫 표시 차이(Svelte − Vanilla, 9쌍):

| 방식 | 차이 중앙값 | 범위 | Svelte가 느린 회차 |
|---|---|---|---|
| full | −114ms | −1,378 ~ +1,117ms | 4/9 |
| cv | +372ms | −152 ~ +564ms | 8/9 |
| chapter | −5ms | −1,290 ~ +153ms | 4/9 |

번들 크기(`vite build`, gzip)
- Vanilla 진입 코드: 0.27KB
- Svelte 진입 코드(런타임 포함): 14.32KB
- 두 틀 공통 시험 코드: 1.20KB
- 참고로 React 19.3.1의 최소 앱(`createRoot`로 `<p>` 하나)은 68.29KB였다.

#### 다른 측정과의 비교

같은 시험 코드를 다른 조건에서도 쟀다. 결과가 조건에 따라 크게 달라서 함께 남긴다. 모두 첫 표시 중앙값(ms)이다.

| 조건 | Vanilla full | Svelte full | Vanilla cv | Svelte cv | Vanilla chapter | Svelte chapter |
|---|---|---|---|---|---|---|
| Chrome 159 헤드리스, 9회, 순서 섞음(위 표) | 2,860 | 3,278 | 406 | 777 | 382 | 396 |
| Edge 159 창 띄움, 5~6회, 순서 섞음(창을 띄우지 않기로 해 도중에 멈춤) | 2,369 | 2,631 | 670 | 694 | 690 | 537 |
| Edge 159 창 띄움, 5회, 고정 순서(첫 판 문서 값) | 2,729 | 3,450 | 846 | 929 | 991 | 666 |
| PR 검증에서 다시 잰 값: Edge 159 창 띄움, 3회 | 2,765 | 2,772 | 741 | 740 | 357 | 690 |
| Edge 159 창 띄움, `chapter`만 8회, 순서 섞음(예비 측정) | — | — | — | — | 730 | 752 |

- `chapter`의 순위는 측정마다 뒤집혔다. `chapter`만 잰 예비 측정의 짝 비교는 +36ms, Svelte가 느린 회차 4/8이었다.
- Edge 창 띄움 측정은 "첫 그리기" 구간이 회차마다 크게 흔들렸다. `chapter`에서 113~864ms였다.
- Chrome 헤드리스에서는 같은 구간이 71~154ms로 안정됐다.
- 그래서 `chapter`의 첫 표시 차이는 틀이 아니라 측정 환경의 흔들림으로 본다.
- 틀 때문에 생기는 차이는 "DOM 넣기" 구간이다. 이 구간은 모든 측정에서 일관되게 나왔다.
- `cv`의 첫 표시 짝 비교(Svelte − Vanilla)도 조건에 따라 크기가 크게 달랐다.
  - Chrome 159 헤드리스 9회(위 표): +372ms, Svelte 느림 8/9
  - PR 재검증의 Chrome 159 헤드리스 9회: +216ms, Svelte 느림 8/9
  - Edge 159 창 띄움 5회(순서 섞음): +22ms, Svelte 느림 3/5
  - 방향(Svelte가 느림)은 Chrome 헤드리스 두 번 모두 같았다. 크기는 측정마다 달랐고, Edge 창 띄움에서는 차이가 거의 없었다. 그래서 +372ms를 일반적인 값으로 보지 않는다. 조건과 관계없이 일관된 틀 비용은 DOM 넣기 구간의 약 125~155ms다.

#### 해석

- **그리는 방식이 틀보다 크게 작용한다.**
  - `full`
    - 첫 표시: 두 틀 모두 2.9~3.3초
    - 스크롤 프레임 중앙값: 약 14ms(약 72fps)로 144Hz를 못 따라갔다
    - 렌더러 메모리: 270~290MB
    - 위 성능 기준을 못 넘는다.
  - `cv`
    - 첫 표시: 1초 안쪽
    - 스크롤: 144Hz를 지켰다
    - 메모리: 끝까지 스크롤하면 `full`과 비슷한 수준(260~290MB)으로 올라간다. 한 번 그린 묶음을 브라우저가 계속 들고 있기 때문으로 본다.
  - `chapter`
    - 첫 표시: 약 0.4초
    - 스크롤: 끊김이 없다
    - 메모리: 32~38MB로 가장 낮다
    - 첫 표시의 약 3분의 2(약 260ms)는 10MB를 받아 디코딩·분할하는 데 쓰였다. 받기까지만 약 175ms다. 이 일을 Rust로 옮기면 웹뷰 쪽 시간은 줄 것으로 본다. IPC 비용은 재지 않았다.
- **Vanilla와 Svelte의 차이는 그리는 문단 수에 비례한다.**
  - DOM 넣기 구간에서 Svelte가 더 걸렸다.
    - `chapter`(400문단): 약 6ms
    - `full`·`cv`(4만 문단): 약 125~155ms
  - `cv`에서는 이 측정에서 첫 그리기도 Svelte가 약 110ms 길었다. 짝 비교에서 Svelte가 9번 중 8번 느렸고, 차이 중앙값은 372ms였다. 다만 이 크기는 조건에 따라 +22~372ms로 달랐다(위 "다른 측정과의 비교").
  - `full`은 첫 그리기 편차(약 2초 범위)가 이 차이를 덮었다.
  - `chapter`에서는 짝 비교 차이 중앙값이 −5ms였다. Svelte가 느린 회차는 4/9였다. 차이가 없다고 본다.
- **메모리**: Svelte가 렌더러 메모리를 `chapter`에서 약 5MB, `full`·`cv`에서 약 20MB 더 썼다. 런타임과 props로 넘긴 배열 때문으로 본다.
- **결론**
  - 틀과 상관없이 **장 단위(또는 화면 근처만) 그리기**를 설계 전제로 둔다.
  - 이 전제(`chapter`)에서는 두 후보 모두 위 성능 기준을 넘는다. 둘의 차이는 DOM 넣기 약 6ms와 메모리 약 5MB다.
  - 한 화면에 수만 문단을 한꺼번에 넣으면 Svelte가 DOM 넣기에서 약 150ms 느리고, 조건에 따라 첫 표시가 수백 ms 느려질 수 있다.

### 결정(2026-12-15): Svelte 5 + TypeScript + Vite

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- 렌더링 성능은 틀보다 그리는 방식이 좌우한다. 설계 전제인 장 단위(`chapter`)에서 Svelte의 추가 비용은 DOM 넣기 약 6ms, 메모리 약 5MB였다. 사람이 느낄 수 있는 차이가 아니다.
- 반대로 수만 문단을 한 번에 넣으면 Svelte가 Vanilla보다 DOM 넣기에서 약 150ms 느리다. `cv`의 첫 표시 짝 비교는 Chrome 헤드리스에서 +216~372ms(두 측정 모두 8/9), Edge 창 띄움에서 +22ms(3/5)로 조건에 따라 달랐다. 그래서 장 단위 그리기는 Svelte를 고를 때 꼭 지켜야 하는 조건이다.
- 뷰어는 본문 외에도 서재 목록, 설정, 북마크, 목차 같은 화면이 있다. 이 상태 관리를 Vanilla로 직접 짜면 코드가 커지고 에이전트마다 구조가 달라지기 쉽다. Svelte는 이 부분을 틀이 정해 준다.
- 런타임이 약 15KB(gzip)로 작다(React 최소 앱 68KB). 데스크톱 앱이라 로컬에서 읽으므로 이 정도는 문제가 되지 않는다.
- Tauri 공식 템플릿, Vitest, Testing Library, ESLint·Prettier 플러그인이 모두 있다.
- 에이전트가 Svelte 4 문법을 섞는 위험은 `svelte-check`와 ESLint로 잡고, 작업 규칙에 Svelte 5 runes만 쓴다고 적는다.

### 버린 이유

- Vanilla TS: 장 단위에서는 Svelte와 성능이 같다. 수만 문단을 한 번에 넣을 때는 더 빠르고, 메모리가 5~20MB 적다. 하지만 화면이 늘면 상태 관리와 갱신 코드를 직접 만들어야 한다. 화면이 본문 하나뿐이라면 가장 좋은 선택이다.
- SolidJS: 성능 성격은 Svelte와 비슷하다. 2.x로 막 바뀌어 테스트 도구와 자료가 따라오는지 불확실하다.
- React: 에이전트에게 가장 쉽다. 하지만 런타임이 크고(최소 앱 68KB, Svelte 시험 앱의 약 4.5배), 긴 목록에서 가상 DOM 비교 비용을 피하려면 메모이제이션을 신경 써야 한다.
- Leptos·Dioxus: 0.x라 깨지는 변경이 잦다. 테스트·스크린샷 도구가 JS 쪽과 따로 논다. Dioxus 데스크톱은 Tauri가 아니라 wry/tao 위에서 직접 돈다([README](https://github.com/DioxusLabs/dioxus/blob/main/packages/desktop/README.md)).

### 다시 볼 조건

- 앱이 본문 화면 하나로 끝나고 다른 화면이 거의 없을 때 → Vanilla TS.
- 에이전트가 Svelte 5 문법을 자주 틀려 수정 비용이 커질 때 → React.
- Tauri 실제 WebView2에서 잰 값이 이 측정과 크게 다를 때(#3 뼈대 이후).

---

## 3. 패키지 매니저

### 후보

| 후보 | 버전 | 잠금 파일 | CI 캐시 |
|---|---|---|---|
| npm | Node 26 LTS(26.15.0)에 11.21.3 포함 | `package-lock.json` | `actions/setup-node`의 `cache: npm` |
| pnpm | 12.29.0 / MIT | `pnpm-lock.yaml` | `pnpm/action-setup` + `setup-node`의 `cache: pnpm` |
| bun | 1.4.5 / MIT. Windows 10 1809 이상 공식 지원 | `bun.lock`(텍스트) | `setup-node` 캐시는 bun을 지원하지 않는다. `oven-sh/setup-bun` 사용 |

출처: [Node 배포 목록](https://nodejs.org/dist/index.json), [pnpm](https://www.npmjs.com/package/pnpm), [pnpm git](https://pnpm.io/git), [bun 설치](https://bun.com/docs/installation), [bun lockfile](https://bun.com/docs/pm/lockfile), [setup-node](https://github.com/actions/setup-node/blob/main/action.yml). Corepack은 Node 25부터 Node에 들어 있지 않다([corepack](https://github.com/nodejs/corepack#readme)).

### 결정(2026-12-15): npm

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- Node와 같이 깔린다. 소유자와 CI 모두 따로 설치할 것이 없다. Corepack이 빠져서 pnpm을 쓰려면 별도 설치 단계가 생긴다.
- 의존성이 적은 앱이라 pnpm의 속도·디스크 이점이 작다.
- 고정 방식: `package-lock.json`을 커밋하고 CI는 `npm ci`를 쓴다. Node 버전은 `.nvmrc`(또는 `package.json`의 `engines`)에 적고 `setup-node`의 `node-version-file`로 읽는다.

### 버린 이유

- pnpm: 엄격한 의존성 구조는 장점이지만, 이 규모에서는 설치 단계 하나를 더할 만큼 이득이 크지 않다.
- bun: Windows 지원은 되지만 `setup-node` 캐시를 못 쓴다. 또 Tauri CLI와 Vite를 bun으로 돌렸을 때의 호환성은 이번에 확인하지 않았다. 확인된 Node 경로를 두고 바꿀 이유가 없다고 판단했다.

### 다시 볼 조건

- 의존성이 크게 늘어 설치 시간이 CI에서 눈에 띌 때 → pnpm.
- 저장소를 여러 패키지로 나눌 때(워크스페이스) → pnpm.

---

## 4. Rust 도구 고정

### 후보

| 후보 | 내용 |
|---|---|
| `channel = "stable"` | 항상 최신 stable. 로컬과 CI가 어긋날 수 있다 |
| 정확한 버전 고정 `channel = "1.100.1"` | 로컬·CI가 같다. 가끔(몇 달에 한 번) 올리는 PR이 필요하다. 너무 오래 미루면 라이브러리의 최소 Rust 버전 때문에 Dependabot 업데이트가 막힌다 |
| MSRV 별도 관리 | `rust-version`을 낮게 두고 CI에서 MSRV 빌드를 따로 돌린다 |

### 사실

- 최신 stable은 1.100.1(2026-11-27)이다 ([Rust 릴리스](https://blog.rust-lang.org/releases/)).
- `rust-toolchain.toml`의 `[toolchain]`에 `channel`, `components`, `targets`, `profile`을 적는다 ([rustup](https://rust-lang.github.io/rustup/overrides.html)).
- `tauri` 2.13.1의 `rust-version`은 1.92다 ([crates.io API](https://crates.io/api/v1/crates/tauri)). Tauri 플러그인 문서 페이지([sql](https://v2.tauri.app/plugin/sql/), [store](https://v2.tauri.app/plugin/store/))는 둘 다 "Rust 1.94 이상"이라고 적는다. crates.io 메타데이터의 `rust-version`은 `tauri-plugin-sql` 2.7.0이 1.94, `tauri-plugin-store` 2.5.1이 1.90이다(2026-12-15 확인). 어느 쪽이든 1.100.1 고정과 충돌하지 않는다.
- Cargo resolver v3(edition 2024 기본)는 `rust-version`에 맞는 의존성 버전을 먼저 고른다 ([Cargo](https://doc.rust-lang.org/cargo/reference/resolver.html)).
- `profile = "minimal"`이면 clippy가 빠지므로 `components`에 적어야 한다 ([clippy](https://doc.rust-lang.org/clippy/installation.html)).

### 결정(2026-12-15): 정확한 버전 고정

처음 추천과 같다. 아래는 추천 때 적은 근거다.

```toml
# rust-toolchain.toml
[toolchain]
channel = "1.100.1"
components = ["rustfmt", "clippy"]
profile = "minimal"
```

- `Cargo.toml`의 `rust-version`도 `"1.100"`으로 같게 둔다. 라이브러리가 아니라 앱이라 낮은 MSRV를 지킬 이유가 없다.
- `Cargo.lock`을 커밋한다. CI는 `--locked`로 빌드한다.
- 툴체인은 가끔(몇 달에 한 번) PR 하나로 올린다. Rust 새 판(6주마다)을 매번 따라갈 필요는 없다.
- 단점: 너무 오래 미루면 의존성의 새 판이 요구하는 최소 Rust 버전(`rust-version`)을 못 맞춰 Dependabot 업데이트가 막힌다. 그런 PR이 실패하면 툴체인부터 올린다.

### 버린 이유

- `stable`: 어느 날 새 clippy 경고로 CI가 갑자기 깨질 수 있다.
- MSRV 별도 관리: 앱에서는 얻는 것이 없고 CI 작업만 는다.

### 다시 볼 조건

- Rust 코드를 따로 crate로 공개할 때 → 그 crate에만 낮은 MSRV와 MSRV CI를 둔다.

---

## 5. 텍스트 처리 위치

이 절은 TXT 기준이다. v1은 TXT만 다룬다. EPUB은 다음 버전으로 미뤘다(#7 소유자 결정). foliate-js는 EPUB을 넣을 때 쓸 후보로만 남는다.

### 후보

| 후보 | 내용 |
|---|---|
| Rust | 파일 읽기, 인코딩 감지·변환, 장 분할, 검색을 Rust 명령으로. 웹뷰에는 장이나 조각 단위로 넘긴다 |
| JS | 파일 전체를 웹뷰로 넘겨 `TextDecoder`로 풀고 JS에서 나눈다 |

### 사실

- 한국어 TXT는 UTF-8 말고 EUC-KR(CP949)이 흔하다. 형식 조사는 #7에서 한다.
- Rust: `encoding_rs` 0.8.44가 EUC-KR과 UTF-16 디코딩을 지원한다 ([docs.rs](https://docs.rs/encoding_rs/latest/encoding_rs/)). `chardetng` 1.0.0이 EUC-KR 등 레거시 인코딩을 추정한다. UTF-16은 감지하지 않으니 BOM으로 따로 본다 ([chardetng](https://github.com/hsivonen/chardetng)). 검색은 `memchr` 2.8.4, `regex` 1.13.2.
- JS: `TextDecoder('euc-kr')`로 디코딩은 되지만, 인코딩을 추정하는 표준 API는 없다.
- 측정에서 10MB를 받아 JS로 디코딩·분할하는 데 약 260ms가 걸렸다. 받기까지 약 175ms이고 디코딩·분할이 약 80ms다. 결과 표의 "받기 끝 / 분할 끝" 열을 보면 된다.

### 결정(2026-12-15): Rust

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- 인코딩 추정은 Rust에 검증된 crate가 있고 JS에는 없다.
- 장 분할·검색을 Rust에 두면 Rust 테스트(cargo-nextest)로 웹뷰 없이 빠르게 시험할 수 있다.
- 웹뷰에는 지금 읽는 장만 보내면 된다. 측정에서 전체를 그리는 `full`은 첫 표시가 수 초 걸렸고, 장 단위 `chapter`는 짧았다.

### 버린 이유

- JS: 인코딩 추정을 직접 만들거나 덜 검증된 라이브러리를 써야 한다. 10MB 문자열이 웹뷰 메모리에 통째로 남는다.

### 다시 볼 조건

- #7에서 다룰 형식이 UTF-8 TXT뿐으로 정해지고, 장 분할 규칙이 화면과 강하게 얽힐 때.
- Tauri IPC로 장을 넘기는 비용이 측정에서 크게 나올 때(#3 이후).

---

## 6. 저장소

### 후보

| 후보 | 버전·라이선스 | 내용 |
|---|---|---|
| rusqlite | 0.44.0 / MIT | 동기 SQLite 바인딩. `bundled`로 SQLite를 같이 빌드 ([crates.io](https://crates.io/crates/rusqlite)) |
| sqlx | 0.9.1 / MIT OR Apache-2.0 | 비동기. 컴파일 시간 쿼리 검사는 `DATABASE_URL`이나 `cargo sqlx prepare`로 만든 `.sqlx` 커밋이 필요 ([docs.rs](https://docs.rs/sqlx/latest/sqlx/macro.query.html)) |
| tauri-plugin-sql | 2.7.0 / Apache-2.0 OR MIT | sqlx 기반. 프론트엔드 JS에서 SQL을 직접 실행. 마이그레이션 지원 ([Tauri](https://v2.tauri.app/plugin/sql/)) |
| tauri-plugin-store | 2.5.1 / Apache-2.0 OR MIT | 키-값을 파일에 저장. JS·Rust 양쪽에서 쓴다 ([Tauri](https://v2.tauri.app/plugin/store/)) |

마이그레이션 도구: `rusqlite_migration` 2.9.0(Apache-2.0), `refinery` 0.10.0(MIT) ([crates.io](https://crates.io/crates/rusqlite_migration), [crates.io](https://crates.io/crates/refinery)).

### 규모 예상

- 서재: 책 수백~수천 권. 책마다 경로, 제목, 인코딩, 크기, 해시, 마지막 연 시각.
- 읽기 위치: 책마다 1줄, 자주 갱신.
- 북마크·메모: 책마다 수십 개.
- 설정: 수십 개 키.

JSON 하나로도 담기는 크기다. 다만 읽기 위치는 자주 바뀌고, 서재 목록은 정렬·검색이 필요하고, 형식이 바뀔 때 옮기는 절차가 필요하다.

### 결정(2026-12-15): SQLite + rusqlite(`bundled`) + rusqlite_migration

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- 부분 갱신, 정렬, 검색, 트랜잭션을 SQL로 해결한다. 파일 전체를 다시 쓰지 않는다.
- 마이그레이션을 번호 붙은 SQL로 관리하고 Rust 테스트에서 빈 DB에 적용해 시험할 수 있다.
- DB 접근을 Rust 명령 뒤에 둔다. 웹뷰가 임의 SQL을 실행할 수 없다.
- 동기 API라 단순하다. 데스크톱 단일 사용자에서 비동기 풀은 필요 없다.

### 버린 이유

- sqlx: 컴파일 시간 검사를 쓰려면 개발 DB나 `.sqlx` 파일 관리가 따라온다. 이 규모에서는 부담이 이득보다 크다.
- tauri-plugin-sql: 웹뷰에서 SQL을 직접 쓰게 되어 데이터 규칙이 JS와 Rust로 흩어진다. 권한 범위도 넓어진다.
- tauri-plugin-store(JSON): 정렬·검색·부분 갱신을 직접 짜야 하고 형식 변경 절차가 없다.

### 다시 볼 조건

- 저장할 것이 설정과 마지막 읽기 위치뿐으로 줄어들 때 → tauri-plugin-store.
- 설정만 따로 사람이 읽는 파일로 두고 싶을 때 → 설정만 store, 나머지는 SQLite.

---

## 7. Rust 테스트

### 후보

| 후보 | 내용 |
|---|---|
| `cargo test` | 기본 도구. 설치 없음. doctest 포함 |
| cargo-nextest | 0.9.154 / Apache-2.0 OR MIT. 테스트마다 프로세스를 나눠 병렬 실행, 재시도, JUnit XML 출력. doctest는 안 돌린다 ([nextest](https://nexte.st/docs/running/), [JUnit](https://nexte.st/docs/machine-readable/junit/)) |

### 결정(2026-12-15): cargo-nextest

**처음 추천(`cargo test`로 시작)과 다르다.** 소유자가 nextest를 골랐다.

- 근거
  - 테스트마다 별도 프로세스로 격리한다. 한 테스트가 남긴 전역 상태가 다른 테스트에 번져 생기는 거짓 통과·거짓 실패를 막는다.
  - 시간 제한을 걸 수 있다(`slow-timeout`의 `terminate-after`). 멈춘 테스트가 CI를 붙잡지 않는다 ([slow tests](https://nexte.st/docs/features/slow-tests/)).
  - 테스트가 늘면 CI를 여러 작업으로 나눌 수 있다(`--partition`) ([partitioning](https://nexte.st/docs/ci-features/partitioning/)).
  - JUnit XML을 낸다(`[profile.ci.junit]`) ([JUnit](https://nexte.st/docs/machine-readable/junit/)).
- 정한 사용법
  - 테스트는 `cargo nextest run`으로 돌린다.
  - **자동 재시도는 끈다.** 재시도는 불안정한 테스트를 가린다. `.config/nextest.toml`에 `retries = 0`을 명시하고, 명령에도 `--retries 0`을 명시한다. CI는 `--profile ci --retries 0`으로 부른다. 프로필의 `retries = 0`만으로는 `NEXTEST_RETRIES` 환경 변수나 테스트별 overrides가 재시도를 다시 켤 수 있다(#3 검증에서 확인) ([retries](https://nexte.st/docs/features/retries/)).
  - nextest는 doctest를 돌리지 않는다. doctest는 `cargo test --doc`으로 따로 돌린다.
  - 설치: CI는 `taiki-e/install-action`으로 nextest를 설치한다(버전 지정 가능). 로컬은 `cargo install cargo-nextest --locked` ([설치](https://nexte.st/docs/installation/pre-built-binaries/)).
  - `npm run check`와 CI는 `cargo nextest run`과 `cargo test --doc`을 둘 다 부른다(12절).
- 처음 추천 때의 근거(기록): 설치가 필요 없고, 처음에는 테스트가 적어 속도 차이가 작고, 결과 보고서는 CI 로그로 충분하다고 봤다.

### 버린 이유

- `cargo test`만 쓰기: 설치가 없다는 장점이 있지만, 테스트가 한 프로세스 안에서 스레드로 돌아 서로 영향을 줄 수 있고 테스트별 시간 제한이 없다. doctest에만 쓴다.

### 다시 볼 조건

- nextest 설치나 버전 문제로 소유자·에이전트의 로컬 실행이 자주 막힐 때.
- 불안정한 테스트가 생겨도 재시도로 덮지 않는다. 원인을 고치거나 그 테스트를 격리한다.

---

## 8. 프론트엔드 테스트

### 후보

| 후보 | 버전·라이선스 | 내용 |
|---|---|---|
| Vitest | 5.1.2 / MIT | Vite 설정을 그대로 쓴다. 브라우저 모드는 Vitest 4부터 안정판 ([blog](https://vitest.dev/blog/vitest-4)) |
| Testing Library | dom 10.4.2, svelte 5.4.2 / MIT | 사용자 관점으로 요소를 찾는다 |
| Jest | (조사 안 함) | Vite와 설정이 따로 논다 |

### 결정(2026-12-15): Vitest + @testing-library/svelte, 환경은 jsdom

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- Tauri의 mocking 문서가 Vitest + jsdom 예제를 쓴다 ([Tauri](https://v2.tauri.app/develop/tests/mocking/)). `mockIPC`로 Rust 명령을 흉내 낸다.
- Vite 플러그인(Svelte)을 그대로 쓰므로 설정이 하나다.

### 버린 이유

- Jest: Vite·Svelte 변환 설정을 따로 해야 한다.
- Vitest 브라우저 모드를 기본으로: 실제 브라우저가 필요해 느리다. 화면 검증은 Playwright가 맡는다.

### 다시 볼 조건

- jsdom이 레이아웃(스크롤 위치, 크기) 계산을 못 해서 시험이 막힐 때 → 그 시험만 Vitest 브라우저 모드.

---

## 9. E2E·스크린샷

### 후보

| 후보 | 지원 OS | 내용 |
|---|---|---|
| tauri-driver + WebdriverIO | Windows, Linux. macOS 미지원 | 실제 앱을 띄워 조작. tauri-driver 2.2.0 ([Tauri](https://v2.tauri.app/develop/tests/webdriver/), [crates.io](https://crates.io/crates/tauri-driver)) |
| `@wdio/tauri-service` | Windows, macOS, Linux | 앱 안에 WebDriver 서버를 넣는 방식. 1.5.1 / MIT. Tauri 문서가 권장한다 ([Tauri](https://v2.tauri.app/develop/tests/webdriver/)) |
| Playwright + Vite 개발 서버 + `@tauri-apps/api/mocks` | 어디서나 | 웹 화면만 브라우저로 띄우고 IPC는 `mockIPC`, `mockWindows`, `mockConvertFileSrc`, `clearMocks`로 흉내 낸다 ([mocks](https://v2.tauri.app/reference/javascript/api/namespacemocks/)). Playwright 1.66.0 / Apache-2.0, `toHaveScreenshot` 지원 ([Playwright](https://playwright.dev/docs/test-snapshots)) |

### 결정(2026-12-15): 화면 검증은 Playwright + Vite + mocks

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- Windows만 지원하면 실제 웹뷰가 Chromium 계열이라 Playwright Chromium 결과와 가깝다.
- Rust 빌드 없이 돌아 빠르다. 기준 이미지가 안정적이다(IPC 응답이 고정).
- 실제 앱을 띄우는 연기 시험(설치·파일 열기·IPC 연결)이 필요한지, 필요하면 tauri-driver와 `@wdio/tauri-service` 중 무엇을 쓸지는 #11에서 정한다.
- #11에서 정한 것(2026-12-22): 실제 앱 연기 시험은 tauri-driver + selenium-webdriver로 한다. `@wdio/tauri-service`는 앱 안에 WebDriver 서버를 넣어야 해서 배포본과 다른 앱을 시험하게 된다. 스크린샷은 다이제스트로 고정한 Playwright Linux 이미지 안의 Chromium으로만 찍는다(`scripts/ui-shots.mjs`).

### 버린 이유

- tauri-driver만 쓰기: 매번 Rust 빌드가 필요해 느리고, macOS를 나중에 넣으면 막힌다.

### 다시 볼 조건

- macOS를 지원하게 되면 → 실제 앱 시험은 `@wdio/tauri-service`, 기준 이미지는 OS별로.
- mock과 실제 Rust 명령의 응답이 어긋나 버그가 새어 나올 때 → 실제 앱 시험 비중을 늘린다.

---

## 10. 접근성 검사

### 후보

| 후보 | 버전·라이선스 |
|---|---|
| axe-core + @axe-core/playwright | 4.14.1 / MPL-2.0 ([npm](https://www.npmjs.com/package/axe-core), [npm](https://www.npmjs.com/package/@axe-core/playwright)) |
| eslint-plugin-svelte의 a11y 규칙, Svelte 컴파일러 경고 | 코드 단계 검사. 실행 화면은 못 본다 |

### 결정(2026-12-15): axe-core를 Playwright 시험 안에서 돌린다

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- 이슈가 정한 후보이고, 실행된 화면을 기준으로 검사한다.
- Svelte 컴파일러의 접근성 경고는 따로 설정 없이 함께 받는다.

참고(단점 아님): axe-core의 라이선스는 MPL-2.0(파일 단위 약한 copyleft)이다. 테스트에만 쓰는 개발 의존성이고 배포물에 들어가지 않으므로 영향이 없다.

### 버린 이유

- 코드 단계 검사만: 색 대비, 실제 포커스 순서 같은 것을 못 본다.

### 다시 볼 조건

- axe-core를 앱 번들에 넣어야 할 일이 생길 때 → 라이선스를 다시 본다.

---

## 11. 린트·포맷

### 후보

| 후보 | 버전·라이선스 | 내용 |
|---|---|---|
| rustfmt, clippy | rustup 구성 요소 | Rust 기본. `cargo clippy -- -D warnings` ([clippy](https://doc.rust-lang.org/clippy/usage.html)) |
| ESLint + typescript-eslint + eslint-plugin-svelte | 10.17.0 / 8.76.0 / 3.24.1, 모두 MIT | 규칙이 풍부. Svelte 지원 완전 |
| Prettier + prettier-plugin-svelte | 3.10.3 / 4.2.0, MIT | 포맷 |
| Biome | 2.6.11 / MIT OR Apache-2.0 | 린트와 포맷을 한 도구로, 빠르다. Svelte 파일 지원은 아직 실험적이다 ([Biome](https://biomejs.dev/internals/language-support/)) |

### 결정(2026-12-15)

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- Rust: rustfmt + clippy(`-D warnings`). 툴체인에 같이 고정한다.
- 웹: ESLint(typescript-eslint, eslint-plugin-svelte) + Prettier(prettier-plugin-svelte). 타입 검사는 `svelte-check` 4.8.1.
- 근거: Svelte를 고르면 Biome의 Svelte 지원이 실험 단계라 오탐을 피하려고 규칙을 끄는 설정이 필요하다.

### 버린 이유

- Biome: 속도와 설정 단순함은 가장 좋다. Svelte 지원이 안정되기 전에는 맞지 않는다.

### 다시 볼 조건

- Biome의 Svelte 지원이 실험 딱지를 떼면 → Biome으로 바꾸는 것을 검토한다.
- 프론트엔드를 Vanilla TS로 정하면 → 처음부터 Biome.

---

## 12. 검사 명령 묶기

### 후보

| 후보 | 내용 |
|---|---|
| npm scripts | `package.json`에 `check`, `lint`, `test`를 둔다. 추가 설치 없음 |
| just | 1.59.0 / CC0-1.0. Windows에서는 셸을 정해야 한다(`set shell := ["powershell.exe", "-c"]` 등). 별도 설치 필요 ([just](https://github.com/casey/just)) |
| cargo xtask | Rust로 작업 스크립트를 짠다 ([cargo-xtask](https://github.com/matklad/cargo-xtask)) |

### 결정(2026-12-15): npm scripts

처음 추천과 같다. 아래는 추천 때 적은 근거다.

- Node가 어차피 필요하다. 새 도구가 없다.
- 로컬은 `npm run check` 하나를 부른다. 그 안에서 `cargo fmt --check`, `cargo clippy`, `cargo nextest run`, `cargo test --doc`, `eslint`, `prettier --check`, `svelte-check`, `vitest run`을 순서대로 돌린다. CI는 같은 npm 스크립트를 job(`rust`, `web`)으로 나눠 부르고, nextest만 `--profile ci`를 더한다(AGENTS.md "검사 명령", #4).
- `cargo nextest run`을 쓰므로 cargo-nextest는 따로 설치해야 한다(7절). npm scripts 자체에는 추가 설치가 없다.
- 셸 문법 차이를 피하려고 명령은 `&&`로만 잇고, 복잡해지면 Node 스크립트(`scripts/*.mjs`)로 뺀다.

### 버린 이유

- just: 읽기 좋지만 소유자와 CI에 설치가 하나 더 필요하고, Windows 셸 설정이 따른다.
- cargo xtask: 웹 쪽 도구를 부르는 데 Rust 코드를 쓰는 것은 과하다. 첫 빌드도 느리다.

### 다시 볼 조건

- 검사 단계가 많아져 npm scripts가 읽기 어려워질 때 → just.
- 릴리스 작업(서명, 버전 올리기)이 복잡해질 때 → 그 부분만 xtask.

---

## 버전 고정 방식 정리

| 대상 | 방식 |
|---|---|
| Rust 툴체인 | `rust-toolchain.toml`에 `channel = "1.100.1"`, `components = ["rustfmt", "clippy"]` |
| Rust 의존성 | `Cargo.lock` 커밋, CI는 `--locked` |
| cargo-nextest | CI 설치 단계에서 버전을 지정한다. 로컬은 `cargo install cargo-nextest --locked` |
| Node | `.nvmrc`에 Node 26 LTS, CI는 `setup-node`의 `node-version-file` |
| JS 의존성 | `package-lock.json` 커밋, CI는 `npm ci` |
| Tauri | `tauri`와 `@tauri-apps/*`의 부 버전(2.13)을 맞춘다 |

## 확인하지 못한 것

- Tauri 앱 안의 WebView2에서 잰 값이 아니다. 이 PC에 Rust 툴체인(`rustc`, `cargo`)이 없어 Tauri 앱을 빌드하지 못했다. 같은 Chromium 엔진인 Chrome 159를 헤드리스로 띄워 쟀다. WebView2 런타임(158)과 한 판 차이가 있다.
- 헤드리스는 화면 합성·표시 비용을 포함하지 않는다. 실제 창에서의 첫 표시·스크롤 값과의 차이는 재지 못했다.
- 측정 중 관계없는 프로세스가 CPU를 쓰고 있었다(회차 직전 CPU 사용률 중앙값 51%). 조용한 PC에서 다시 잰 값은 없다.
- `cv`에서 Svelte의 "첫 그리기" 구간이 Vanilla보다 약 110ms 긴 원인은 확인 필요다. DOM 구조(주석 앵커 노드)나 GC 시점 차이일 수 있다.
- Tauri IPC로 10MB 또는 장 단위 텍스트를 넘기는 시간은 재지 못했다. #3 뼈대 이후에 잰다.
- Rust 쪽 인코딩 감지·장 분할 속도는 재지 못했다(같은 이유).
- SolidJS, React, Leptos·Dioxus는 측정하지 않았다. 문헌과 구조로만 판단했다.
- macOS 최소 지원 버전: Tauri 문서끼리 10.13·10.15로 다르다.
- Windows OV 인증서 가격(업체마다 다름).
- Linux 배포에 필수 서명이 없다는 공식 근거.
- `tauri-plugin-store` 파일 형식이 JSON이라는 명시.
- @solidjs/testing-library의 solid-js 2.x 지원.
- JS 힙 값은 문자열 보관 방식 때문에 실제보다 작게 나온 것으로 보인다. 메모리 비교는 렌더러 프로세스 값을 기준으로 했다.
