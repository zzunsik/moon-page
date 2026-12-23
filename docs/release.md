# 릴리스와 설치 파일

릴리스하는 순서와 버전 규칙은 [AGENTS.md](../AGENTS.md) "릴리스"에 있다. 이 문서는 설치 파일이 하는 일과 정한 까닭을 적는다([#12](https://github.com/zzunsik/moon-page/issues/12)).

## 설치 파일

- NSIS 설치 파일(`*-setup.exe`) 하나만 만든다. Windows x64용이다.
- 사용자 폴더(`%LOCALAPPDATA%\Moon Page`)에 설치해서 관리자 권한이 필요 없다.
- WebView2 런타임이 없으면 설치기가 내려받아 설치한다(NF-ENV-03).
- 앱 데이터는 다른 폴더(`%LOCALAPPDATA%\io.github.zzunsik.moonpage`)에 있다. 위에 다시 설치하거나 앱을 지워도 남는다. 지우는 화면에서 데이터 삭제를 직접 고르고 확인 창에서도 "예"를 눌러야 지운다.
- `.txt`는 `OpenWithProgids`로 "연결 프로그램" 목록에만 넣는다(OPEN-05). `tauri.conf.json`의 `fileAssociations`는 기본 앱을 바꾸므로 쓰지 않는다. 등록과 제거는 `src-tauri/windows/hooks.nsh`가 한다.

만들기: `npm run build:installer`. Windows에서 돌리고 `cargo-about`이 필요하다. 결과는 `target/release/bundle/nsis/`에 생긴다.

`installer.yml`이 CI의 Windows에서 설치 파일을 만들고 `tests/installer/`로 설치, 파일 열기, 위에 다시 설치, 지우기를 시험한다. 앱을 켜 둔 채 다시 설치하고 지우는 것도 본다. 설치 파일이 달라질 수 있는 PR과 릴리스에서 돈다. 다음은 자동으로 보지 못해 사람이 본다.

- 설치 화면과 지우는 화면의 문구
- 버전이 다른 설치본 위에 설치하기. 앞 버전을 제거할지 묻는 화면에서 "제거하지 않기"를 골랐을 때와 "설치하기 전에 제거하기"를 골랐을 때 모두 책 기록이 남는지. CI에는 같은 버전의 설치 파일만 있다
- 지울 때 데이터 삭제를 골랐을 때의 확인 창("아니요"면 데이터가 남는지)
- 탐색기의 "연결 프로그램" 목록에 보이는 이름과 아이콘
- 내려받은 파일을 실행할 때의 SmartScreen 경고

## 라이선스 고지

- 자리: `dist/licenses/third-party.txt`. 앱에서는 `/licenses/third-party.txt`로 읽는다.
- 설치 파일을 만들 때만 생긴다. 개발 빌드와 `npm run build`에는 없다.
- 만드는 것: `scripts/build-release.mjs`가 셋을 한 파일로 모은다.
  - Rust: [cargo-about](https://github.com/EmbarkStudios/cargo-about) 0.9.3. 허용하는 라이선스는 `about.toml`에 있고, 목록에 없는 라이선스가 들어오면 빌드가 실패한다. 우리 크레이트는 뺀다.
  - 화면: Vite의 `build.license`. 번들에 실제로 들어간 패키지만 나온다.
  - 글꼴: `public/licenses/`
- 저작권 표시: cargo-about은 라이선스 파일을 알아보지 못하면 저작권자가 빈 표준 전문을 준다. 그때는 크레이트에 든 파일을 쓰고, 파일이 없으면 저장소에서 옮겨 둔 `licenses/`의 글을 쓴다. `COPYRIGHT`, `COPYING`, `NOTICE`, `LICENSE-THIRD-PARTY`처럼 따로 둔 표시도 넣는다.
- 빈 틀(`<year>`, `{fullname}`, `YYYY` 등)이 하나라도 남거나 `licenses/sources.json`의 버전이 쓰는 크레이트와 다르면 빌드가 실패한다. 의존성을 올린 PR에서는 `installer.yml`이 돌고, 컴파일하기 전에 고지를 만들어 몇 분 안에 드러난다. 고치는 순서:
  1. 크레이트의 `.cargo_vcs_info.json`에서 그 버전을 만든 커밋을 보고, 저장소의 그 커밋에 있는 라이선스 파일을 고치지 않고 `licenses/`에 옮긴다.
  2. `licenses/sources.json`에 크레이트와 버전, 커밋이 든 주소를 적는다. 저작권자를 짐작해 적지 않는다. 저장소에도 없으면 소유자에게 알린다. 크레이트의 저장소를 적었는데 커밋이 `.cargo_vcs_info.json`과 다르면 빌드가 실패한다.
- 빠진 라이선스 파일: 크레이트와 npm 패키지의 폴더, `public/`을 하위 폴더까지 훑는다. 이름이 `LICENSE`, `COPYING`, `COPYRIGHT`, `NOTICE`, `OFL` 등인 파일의 글이 고지에 없으면 빌드가 실패하고 파일의 자리와 해시를 알린다. 크레이트의 `license` 값에 드러나지 않는 것(`regex-syntax`에 든 유니코드 표의 라이선스 등)을 놓치지 않으려는 것이다. 고치는 방법은 둘이다.
  - 지켜야 하는 글이면 위 1, 2번처럼 `licenses/`에 옮긴다.
  - 고르지 않은 라이선스의 글처럼 빼도 되면 `licenses/omitted.json`에 이유, 해시, 파일 자리를 적는다. 해시로 맞추므로 버전이 올라도 글이 같으면 그대로 두고, 글이 바뀌거나 파일이 없어지면 다시 확인한다.
- 소스 주석에만 있는 표시는 자동으로 찾지 않는다. 2026-12-23에 한 번 훑어 다른 프로젝트에서 옮겨 온 것이 분명한 다섯 가지를 `licenses/`에 넣었다: `dtoa`(RapidJSON), `tao`(W3C), `tauri`와 `tauri-plugin-fs`(Deno), `ts-rs`(rustc), `icu_provider`(rustc-hash). 주석만 옮긴 글이 가리키는 MIT와 Apache-2.0의 전문은 같은 고지의 다른 곳에 있다. 이 크레이트의 버전을 올리면 주석을 다시 본다.
- WebView2 로더: `webview2-com-sys`가 Microsoft의 `WebView2LoaderStatic.lib`를 앱에 넣는다. 크레이트 0.39.1의 x64 파일은 NuGet `Microsoft.Web.WebView2` 1.0.3800.47의 것과 해시가 같다. 그 패키지의 `LICENSE.txt`는 바이너리로 배포할 때도 저작권 표시와 조건을 넣으라고 해서, `LICENSE.txt`와 `NOTICE.txt`를 고지에 넣는다. 크레이트를 올리면 같은 폴더의 `WebView2Loader.dll`에 적힌 버전으로 패키지를 찾아 해시를 견주고 두 파일을 다시 옮긴다.
- MPL-2.0 크레이트는 고치지 않고 쓴다. 고지에 적은 crates.io 주소가 소스를 받는 곳이다.

## 코드 서명

결정: 서명하지 않는다. 대신 경고가 뜨는 까닭과 파일을 확인하는 방법을 README와 릴리스 노트에 적고, 해시와 빌드 출처 증명을 함께 올린다. 2026-12-23에 견준 내용이다.

| 방법 | 비용 | 걸리는 점 |
| --- | --- | --- |
| 서명하지 않음 | 없음 | SmartScreen 경고가 뜨고 스마트 앱 컨트롤이 막을 수 있다 |
| [SignPath Foundation](https://signpath.org/terms) | 오픈 소스는 무료 | 게시자가 SignPath Foundation으로 보인다. 심사를 받고, 서명할 때마다 승인하고, 서명 정책을 공개해야 한다 |
| Azure Artifact Signing | 월 $9.99부터 | 개인은 미국과 캐나다에서만 가입할 수 있다([tech-stack.md](tech-stack.md) 1절) |
| OV 인증서 | 업체마다 다름 | 유료다. 새 인증서는 평판이 쌓일 때까지 경고가 뜰 수 있다 |

앱 안 자동 업데이트도 만들지 않는다([requirements.md](requirements.md) APP-02). 그래서 업데이트 서명 키가 없다.
