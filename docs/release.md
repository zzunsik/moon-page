# 릴리스와 설치 파일

릴리스하는 순서와 버전 규칙은 [AGENTS.md](../AGENTS.md) "릴리스"에 있다. 이 문서는 설치 파일이 하는 일과 정한 까닭을 적는다([#12](https://github.com/zzunsik/moon-page/issues/12)).

## 설치 파일

- NSIS 설치 파일(`*-setup.exe`) 하나만 만든다. Windows x64용이다.
- 사용자 폴더(`%LOCALAPPDATA%\Moon Page`)에 설치해서 관리자 권한이 필요 없다.
- WebView2 런타임이 없으면 설치기가 내려받아 설치한다(NF-ENV-03).
- 앱 데이터는 다른 폴더(`%LOCALAPPDATA%\io.github.zzunsik.moonpage`)에 있다. 위에 다시 설치하거나 앱을 지워도 남는다. 지우는 화면에서 데이터 삭제를 직접 고르고 확인 창에서도 "예"를 눌러야 지운다.
- `.txt`는 `OpenWithProgids`로 "연결 프로그램" 목록에만 넣는다(OPEN-05). `tauri.conf.json`의 `fileAssociations`는 기본 앱을 바꾸므로 쓰지 않는다. 등록과 제거는 `src-tauri/windows/hooks.nsh`가 한다.

만들기: `npm run build:installer`. Windows에서 돌리고 `cargo-about`이 필요하다. 결과는 `target/release/bundle/nsis/`에 생긴다.

`installer.yml`이 CI의 Windows에서 설치 파일을 만들고 `tests/installer/`로 설치, 파일 열기, 위에 다시 설치, 지우기를 시험한다. 앱을 켜 둔 채 다시 설치하고 지우는 것도 본다. 그때 묻는 창에서 글과 단추를 읽어, 글이 단추의 이름을 부르지 않고 앱이 닫힌다는 것과 그만두는 방법을 알리는지 본다. 창을 닫으면 앱을 그대로 두고 그만두는지도 본다. 버전이 다른 설치 위에 설치하는 것과 데이터 삭제의 확인 창은 설치 화면을 직접 눌러 본다(`dialog.ps1`). 설치 화면은 레지스트리의 `DisplayVersion`만 견주므로, 이 값을 낮춰 앞 버전이 설치된 것처럼 꾸민다. 설치 파일이 달라질 수 있는 PR과 릴리스에서 돈다. 다음은 자동으로 보지 못해 사람이 본다.

- 설치 화면과 지우는 화면의 문구
- 실제로 다른 버전이 쓴 데이터를 새 버전이 이어받는지. CI에는 같은 버전의 설치 파일만 있다
- 앱이 실행 중일 때 묻는 창의 문장이 자연스러운지, 한국어 Windows에서 어떻게 보이는지. CI는 영어 Windows라 단추가 `OK`와 `Cancel`이다
- 탐색기의 "연결 프로그램" 목록에 보이는 이름과 아이콘
- 내려받은 파일을 실행할 때의 SmartScreen 경고

### 설치 화면의 글

설치 화면의 글은 Tauri의 것을 쓰고, 앱이 켜져 있을 때 묻는 글(`appRunningOkKill`)만 고쳤다([#181](https://github.com/zzunsik/moon-page/issues/181)). 설치와 지우기가 같은 글을 쓴다. 단추의 글자는 Windows의 언어를 따르므로 글에서 단추의 이름을 부르지 않는다.

Tauri에는 글 하나만 바꾸는 설정이 없다. `tauri.conf.json`의 `customLanguageFiles`는 언어 파일을 통째로 바꾸므로 원본을 `src-tauri/windows/Korean.nsh`에 옮겨 두었다. Tauri CLI를 올려 원본에 글이 더해지거나 `appRunningOkKill` 말고 다른 글이 바뀌면 `scripts/installer-text.test.mjs`가 실패한다. `appRunningOkKill`의 원본이 바뀐 것은 이 시험이 잡지 않는다. CLI의 버전이 바뀌면 `scripts/build-release.test.mjs`의 버전 확인이 실패하므로 그때 사람이 원본을 본다. 달라졌으면 새 태그의 `crates/tauri-bundler/src/bundle/windows/nsis/languages/Korean.nsh`를 다시 옮기고 `appRunningOkKill`만 고친 뒤, 파일 머리의 출처를 새 커밋으로 바꾼다.

## 앞 버전으로 되돌리기

DB의 스키마 판이 오른 버전을 쓴 뒤에는 앞 버전을 다시 설치해도 서재가 열리지 않는다. 앞 버전은 "더 새 버전의 앱에서 만든 데이터입니다."(`db_newer`)를 알리고 파일을 건드리지 않는다. 새 버전은 올리기 전에 사본을 남기므로([architecture.md](architecture.md) 6.4절) 이렇게 되돌린다. 판을 올리는 릴리스의 변경 기록 조각에 사용자용으로 적는다.

1. 앱을 닫고 데이터 폴더를 통째로 복사해 둔다.
2. 데이터 폴더의 `library.db`, `library.db-wal`, `library.db-shm`을 지운다. 뒤의 두 파일은 없을 수도 있다.
3. `backups/library-before-v<판>-<날짜>.db`를 데이터 폴더에 복사하고 이름을 `library.db`로 바꾼다. 같은 날 사본이 둘이면 이름 끝에 `-2`가 붙은 것이 나중에 만든 것이다.
4. 앞 버전을 설치하고 켠다.

판을 올린 뒤의 기록(넣은 책, 읽던 곳, 북마크, 설정)은 사본에 없어 잃는다.

| 판 | 올린 이슈 | 앞 버전 |
| --- | --- | --- |
| 3 | [#228](https://github.com/zzunsik/moon-page/issues/228) 묶음 | v0.1.0, v0.1.1(판 2) |

## 라이선스 고지

- 자리: `dist/licenses/third-party.txt`. 앱에서는 `/licenses/third-party.txt`로 읽는다.
- 설치 파일을 만들 때만 생긴다. 개발 빌드와 `npm run build`에는 없다. CI의 `web`도 PR마다 한 번 만들어 보고 버린다. 의존성을 올린 PR이 고지가 어긋난 채 머지되지 않게 하려는 것이다.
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
- Rust 표준 라이브러리: `Cargo.lock`에 없어 cargo-about과 폴더 검사가 보지 못한다. `licenses/sources.json`에 `std`로 버전을 적고 `rust-lang/rust`의 그 태그에서 글을 옮긴다. 버전이 `rust-toolchain.toml`과 다르거나, 주소의 커밋이 `rustc -vV`의 `commit-hash`와 다르면 빌드가 실패한다. 버전은 `npm run test:scripts`도 본다. Rust를 올리는 PR에서 글을 새 태그의 것과 견줘 다시 옮기고 버전과 커밋을 고친다.
- npm 패키지가 다른 프로젝트에서 옮겨 온 코드는 `licenses/sources.json`에 `packages`로 패키지 이름을 적는다. 지금은 `svelte`의 `svelte/easing`이 옮긴 eases 하나다.
- 소스 주석에만 있는 표시와 다른 프로젝트를 옮겨 온 코드는 자동으로 찾지 않는다. 아래 "손으로 훑기"대로 사람이 본다.
- WebView2 로더: `webview2-com-sys`가 Microsoft의 `WebView2LoaderStatic.lib`를 앱에 넣는다. 크레이트 0.39.1의 x64 파일은 NuGet `Microsoft.Web.WebView2` 1.0.3800.47의 것과 해시가 같다. 그 패키지의 `LICENSE.txt`는 바이너리로 배포할 때도 저작권 표시와 조건을 넣으라고 해서, `LICENSE.txt`와 `NOTICE.txt`를 고지에 넣는다. 크레이트를 올리면 같은 폴더의 `WebView2Loader.dll`에 적힌 버전으로 패키지를 찾아 해시를 견주고 두 파일을 다시 옮긴다.
- 설치 프로그램: NSIS와 플러그인은 `Cargo.lock`에도 `package-lock.json`에도 없다. `licenses/sources.json`에 `installer`로 Tauri CLI의 버전을 적는다. 쓰는 CLI의 버전과 다르면 빌드와 `npm run test:scripts`가 실패한다. 아래 "설치 프로그램"대로 다시 본다.
- Microsoft C 런타임: 고지에 넣은 글이 없다. 까닭은 아래 "Microsoft C 런타임"에 있다.
- MPL-2.0 크레이트는 고치지 않고 쓴다. 고지에 적은 crates.io 주소가 소스를 받는 곳이다.

### 손으로 훑기

라이선스 파일에 이름이 빠진 저작권 표시는 소스 주석에만 있다. 2026-12-23에 두 번 훑어 찾은 것이다.

| 어디서 | 넣은 것 |
| --- | --- |
| 크레이트의 Rust 소스 | `dtoa`(RapidJSON), `tao`(W3C), `tauri`와 `tauri-plugin-fs`(Deno), `ts-rs`(rustc), `icu_provider`(rustc-hash) |
| `aws-lc-sys`의 C와 어셈블리 | CloudFlare(ChaCha20-Poly1305), Joshua E. Hill(jitterentropy) |
| `libsqlite3-sys`의 `sqlite3.c` | fpfmt(소수를 읽는 `sqlite3Fp10Convert2`) |
| Rust 표준 라이브러리 | 유니코드 표, crossbeam-channel(`std::sync::mpsc`), compiler-builtins |
| 다른 프로젝트를 옮겨 온 크레이트 | `muda`(win32-custom-menubar-aero-theme, win32-darkmode), `zmij`(vitaut/zmij), `infer`(filetype) |

주석만 옮긴 글이 가리키는 MIT, Apache-2.0, ISC의 전문은 같은 고지의 다른 곳에 있다.

다시 볼 때: `aws-lc-sys`, `libsqlite3-sys`, Rust, 위 표의 크레이트를 올릴 때. C나 어셈블리가 든 크레이트를 새로 들일 때도 본다. 버전이 달라지면 빌드가 실패하므로 그때 아래 순서로 본다.

1. Windows x64에서 컴파일하는 파일을 고른다.
   - `aws-lc-sys`: `builder/cc_builder/`의 `universal.rs`와 `win_x86_64.rs`에 적힌 파일, 거기서 `#include`로 들어가는 파일. `.asm`은 머리말이 없으므로 같은 이름의 `.pl`을 본다. `sha256-x86_64.asm`은 `sha512-x86_64.pl`이 만든다.
   - SQLite: `sqlite3.c`. 저작권을 포기한 코드라 `Copyright`로는 나오지 않는다. "adapted from", "taken from"과 주소를 찾는다.
   - 표준 라이브러리: `rust-src`의 `library/`, 저장소의 `REUSE.toml`, 툴체인에 든 `share/doc/rust/COPYRIGHT-library.html`. 묶어 쓰는 크레이트는 `rust-std`(x86_64-pc-windows-msvc)에 든 `.rlib`로 좁힌다.
2. `Copyright`, `(c)`, "written by", "adapted from" 등을 찾아 고지에 이름이 없는 것만 남긴다. `aws-lc-sys`는 `LICENSE`에 적힌 이름과 견준다.
3. 표시를 요구하는 라이선스인지 본다. Apache-2.0을 고를 수 있거나 저작권을 포기한 코드면 넣지 않는다.
4. 배포 파일에 있는지 본다. 설치 파일을 풀어 `moon-page.exe`에서 찾는다.
   - 어셈블리와 compiler-builtins: `.obj`나 `.rlib`의 함수마다 링크할 때 바뀌는 자리(재배치)를 뺀 바이트를 찾는다. `aws-lc-sys`의 `.obj`는 `builder/prebuilt-nasm/`에 있다.
   - C와 Rust: 그 파일에만 있는 상수표나 소스 경로 문자열을 찾는다.
5. 있으면 원본의 글을 고치지 않고 `licenses/`에 옮기고 `licenses/sources.json`에 적는다.

옮겨 온 코드는 하나를 더 본다. 크레이트의 README와 소스에서 "port of", "adaptation", "based on", "fork of"를 찾고, 원본도 다른 곳에서 가져온 것인지 그 파일의 머리말과 이력까지 따라간다. 저장소의 라이선스와 파일의 라이선스가 다를 수 있다. [#125](https://github.com/zzunsik/moon-page/issues/125)에서 본 것은 이렇다.

- `muda`의 `dark_menu_bar.rs`는 PPSSPP(GPL 2.0 이상)의 `UAHMenuBar.cpp`를 옮겼다고 적었다. 그 파일은 adzm의 win32-custom-menubar-aero-theme(MIT)를 고친 것이고, 함께 있는 `UAHMenuBar.h`에 MIT 머리말이 있다. PPSSPP가 고친 것 가운데 0.22.2에 같은 모양으로 남은 것은 `rc.top -= 1` 한 줄이다. `.cpp`에는 라이선스 표시가 없다. 앱은 메뉴를 쓰지 않지만 Tauri의 기능으로 뺄 수 없어 `moon-page.exe`에 들어간다. `muda`를 올리면 이 파일이 다른 곳에서 더 가져왔는지 본다.
- `simdutf8`의 원본 simdjson과 `hashbrown`의 원본 Abseil은 Apache-2.0이고, 두 저장소에 `NOTICE`가 없다. 전문이 고지에 있어 따로 넣지 않았다.
- `dom_query`는 nipper(MIT 또는 Apache-2.0)에서 갈라졌다. 빌드할 때만 돌아 앱에 들어가지 않는다.

### 설치 프로그램

설치 프로그램과 지우는 프로그램은 NSIS의 실행 파일에 플러그인을 붙인 것이다. Tauri CLI가 버전을 정해 내려받는다. CLI 2.13.1은 NSIS 3.13과 nsis-tauri-utils 0.6.1을 쓴다. 2026-12-23에 CI의 설치 파일을 풀어 원본과 해시를 견줬다.

| 들어 있는 것 | 라이선스 | 고지의 글 |
| --- | --- | --- |
| 실행 파일(`lzma_solid-x86-unicode`) | zlib, LZMA 모듈은 CPL-1.0(링크하는 코드에는 미치지 않는다는 예외가 있음) | `nsis.txt` |
| `System.dll`, `nsDialogs.dll`, `StartMenu.dll`, `LangDLL.dll`, 그림 `win.bmp` | zlib | `nsis.txt` |
| `NSISdl.dll` | zlib | `nsis-nsisdl.txt` |
| 설치 화면(Modern UI 2) | zlib과 비슷함. 배포할 때 표시를 지우지 말라고 함 | `nsis-mui2.txt` |
| 설치 화면을 만드는 Tauri의 스크립트와 글(글은 하나를 고침) | MIT 또는 Apache-2.0 | `tauri-installer.txt` |
| `nsis_tauri_utils.dll` | MIT 또는 Apache-2.0 | `nsis-tauri-utils.txt`, 함께 묶인 nsis-plugin은 `nsis-plugin.txt` |

`nsis-mui2.txt`는 원본의 인코딩만 UTF-8로 바꿨다. 글은 고치지 않았다.

CPL-1.0은 실행 파일로 배포할 때 소스를 받는 방법을 알리라고 한다. 그래서 고지에 NSIS를 고치지 않고 쓴다는 말과 그 버전의 커밋 주소를 적는다.

Tauri CLI를 올리면 그 태그의 `crates/tauri-bundler/src/bundle/windows/nsis/mod.rs`에서 NSIS와 플러그인의 버전을 본다. 바뀌었으면 글을 새 커밋에서 다시 옮긴다. 그다음 `licenses/sources.json`의 버전을 고친다.

### Microsoft C 런타임

`tauri-build`가 `vcruntime`을 앱에 정적으로 묶는다. 앱이 `vcruntime140.dll`을 불러오지 않는 것으로 확인했다. 유니버설 C 런타임(`api-ms-win-crt-*`)은 Windows에 있는 것을 쓴다. CI가 쓰는 Visual Studio 2026의 조건을 2026-12-23에 봤다.

- [Community 2026의 조건](https://visualstudio.microsoft.com/license-terms/vs2026-ga-community/)에서 "Distributable Code"는 배포 목록에 있는 코드의 실행 파일 형태를 앱과 함께 배포할 수 있다고 한다. 앱에 주된 기능을 더할 것, 배포자와 사용자가 그 코드를 이 조건만큼 보호하는 조건에 동의하게 할 것, Microsoft에 대한 청구를 책임질 것을 요구한다. 저작권 표시를 넣으라는 요구는 그 절에 없다.
- [배포 목록](https://learn.microsoft.com/en-us/visualstudio/releases/2026/redistribution)에는 DLL과 재배포 패키지가 있고, 정적으로 묶는 `libvcruntime.lib`는 나오지 않는다.
- 확인하지 못한 것: 정적으로 묶은 런타임에 위 요구가 그대로 걸리는지. CI가 쓰는 Enterprise 2026의 조건도 받지 못했다.

## 코드 서명

결정: 서명하지 않는다. 대신 경고가 뜨는 까닭과 파일을 확인하는 방법을 README와 릴리스 노트에 적고, 해시와 빌드 출처 증명을 함께 올린다. 2026-12-23에 견준 내용이다.

| 방법 | 비용 | 걸리는 점 |
| --- | --- | --- |
| 서명하지 않음 | 없음 | SmartScreen 경고가 뜨고 스마트 앱 컨트롤이 막을 수 있다 |
| [SignPath Foundation](https://signpath.org/terms) | 오픈 소스는 무료 | 게시자가 SignPath Foundation으로 보인다. 심사를 받고, 서명할 때마다 승인하고, 서명 정책을 공개해야 한다 |
| Azure Artifact Signing | 월 $9.99부터 | 개인은 미국과 캐나다에서만 가입할 수 있다([tech-stack.md](tech-stack.md) 1절) |
| OV 인증서 | 업체마다 다름 | 유료다. 새 인증서는 평판이 쌓일 때까지 경고가 뜰 수 있다 |

앱 안 자동 업데이트도 만들지 않는다([requirements.md](requirements.md) APP-02). 그래서 업데이트 서명 키가 없다.
