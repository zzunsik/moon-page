# 소설 파일 형식과 텍스트 처리 조사

- 작성일: 2026-12-15
- 이슈: [#7 조사: 소설 파일 형식과 텍스트 처리](https://github.com/zzunsik/moon-page/issues/7)
- 상태: 조사 결과와 추천안이다. 결정은 소유자가 한다. 이 문서의 "추천"은 모두 **추천(소유자 결정 대기)**이다.
- 쓰는 곳: 요구사항(#8), 설계(#10)

## 1. 요약

| 주제 | 추천(소유자 결정 대기) | 근거 |
|---|---|---|
| v1 지원 형식 | TXT만. EPUB은 v1 다음 첫 확장 | TXT 품질(인코딩, 장, 대용량)이 핵심이고, EPUB은 렌더러와 보안 경계가 따로 필요하다(8장) |
| 인코딩 감지 | BOM → UTF-16 휴리스틱 → UTF-8 엄격 검사 → chardetng(TLD `kr`) | 시험 17건 모두 맞음. 단일 라이브러리는 앞 64KB만 받아 12~15건. 파이프라인은 이 시료를 보며 만든 것이라 표본 내 결과다(4장, Node 측정, Rust로 재확인) |
| 감지가 틀렸을 때 | 깨짐이 의심될 때만 배너. 메뉴에서 언제든 인코딩을 바꾸고 미리보기 | 4.7절 |
| 장 감지 | 내장 규칙(look-around 없는 정규식) + 줄 단위 수동 교정. 사용자 정규식은 고급 설정 | 규칙과 함께 만든 시료에서 정밀도 100%, 재현율 86%. 표본 내 수치라 별도 시료로 재확인 필요(6장, Node 측정, Rust로 재확인) |
| 대용량 | 앞부분 먼저 표시, 장 색인은 백그라운드로 나눠 읽기 | 100MB에서 첫 화면 2ms(UTF-8), 메모리 +12MB(7장, Node 측정, Rust로 재확인) |
| EPUB 엔진(나중) | foliate-js(MIT) + CSP로 렌더. 메타데이터·표지는 rbook(Rust). foliate-js의 PDF.js는 빼고 들여옴 | 8장 |
| 파일 식별 | 크기 + 앞 64KB + 뒤 64KB 해시. 경로·수정 시각은 빠른 캐시 키 | 100MB에서 1~2ms(10장, Node 측정, Rust로 재확인) |
| 메타데이터 | 앱 데이터 폴더에 저장. 원본과 그 옆에는 쓰지 않음 | 11장 |

## 2. 형식별 지원 제안

| 형식 | 제안 | 이유 |
|---|---|---|
| TXT (UTF-8, UTF-16, CP949/EUC-KR) | v1 | 한국어 웹소설 파일의 대부분 |
| TXT (Shift_JIS, GBK, Big5) | v1에서 감지·디코드만 | 같은 감지기로 거의 공짜. 장 규칙은 한국어 기준 |
| EPUB 2·3 (리플로우) | v1 다음 첫 확장 | 렌더러, 목차, 보안 경계가 따로 필요 |
| EPUB 고정 레이아웃, 세로쓰기 | EPUB과 함께(엔진이 지원하면) | foliate-js는 둘 다 다룬다고 밝힌다(8장) |
| ZIP으로 묶은 TXT | 이후 | `zip` 크레이트(MIT)로 쉽다. 여러 TXT가 들었을 때 순서·병합 규칙을 정해야 함 |
| HTML, Markdown | 이후 | 소설 파일로는 드묾. EPUB 렌더 경로를 다시 쓸 수 있음 |
| DOCX | 이후(우선순위 낮음) | 드묾. 서식 변환이 큼 |
| PDF, 만화(CBZ) | 범위 밖 | 텍스트 리플로우 뷰어의 목적과 다름. foliate-js가 CBZ와 실험적 PDF를 다루지만 v1·v1 다음에 넣지 않음 |

## 3. 측정 환경과 한계

- Windows 11, AMD Ryzen 5 3600, RAM 16GB, Node 24.22.1
- **Rust 툴체인이 없어서** Node로 같은 알고리즘의 포트를 썼다.
  - chardetng: npm `chardetng-wasm` 1.0.2. chardetng 0.1.x를 WASM으로 빌드한 것이다. 크레이트 최신은 1.0.0이다.
  - 디코드: Node의 `TextDecoder`(WHATWG Encoding, encoding_rs와 같은 표준)
  - 장 감지: JS 정규식
- **Rust 크레이트(chardetng 1.0.0, encoding_rs 0.8.44, regex)로 다시 확인할 것.** 특히 속도는 WASM 포트 기준이라 크레이트에서는 달라진다.
- 대용량 측정은 파일을 만든 직후라 디스크 캐시가 데워진 상태다. 콜드 캐시는 재지 못했다.
- 웹뷰(WebView2/WebKit) 렌더링과 Tauri IPC 비용은 재지 못했다. #10 설계 시제품에서 확인 필요.

## 4. 인코딩

### 4.1 감지 파이프라인 초안

1. BOM: `EF BB BF` → UTF-8, `FF FE` → UTF-16LE, `FE FF` → UTF-16BE. BOM은 본문에서 뺀다.
2. 표본: 앞 64KB. 표본이 ASCII뿐이면 처음 나오는 비ASCII 바이트 근처에서 다시 64KB를 뜬다.
3. UTF-16(BOM 없음): 표본에 0x00이 있고, 16비트 단위로 읽었을 때 ASCII·한글 음절·CJK·문장부호 비율이 90%를 넘는 쪽(LE/BE)을 고른다. chardetng는 UTF-16을 감지하지 않는다(README: "Detecting these belongs on the BOM layer").
4. UTF-8 엄격 검사: 표본 끝에서 잘린 다중 바이트 문자는 무시하고 검사한다. 통과하면 UTF-8.
5. 나머지는 chardetng에 TLD `kr`, UTF-8 허용 끔으로 묻는다.
6. 결과의 품질 점수를 함께 낸다: U+FFFD 비율과 한글 비율(4.4절). UX에서 배너를 띄울지 정하는 데 쓴다.

참고: WHATWG 표준의 `EUC-KR`은 실제로 CP949(UHC) 전체를 디코드한다([Encoding Standard](https://encoding.spec.whatwg.org/#euc-kr)). 그래서 표에서는 CP949와 EUC-KR을 한 답으로 본다.

### 4.2 감지 결과 표(Node 측정, Rust로 재확인)

시험 파일은 지어낸 문장이다(13장). 단일 감지기에는 앞 64KB만 넣었다. 제안 파이프라인은 파일 전체를 받아 필요하면 표본을 다시 뜬다(4.1절 2단계). 입력 조건이 다르다는 점에 주의한다. "chardetng(com)"은 기본값, "(kr)"은 TLD를 `kr`로 준 것이다.

| 파일 | 바이트 | 정답 | chardetng(com) | chardetng(kr) | jschardet 4.1.0 (신뢰도) | 제안 파이프라인 |
|---|---:|---|---|---|---|---|
| utf8.txt | 9240 | UTF-8 | UTF-8 ✓ | UTF-8 ✓ | UTF-8 (0.99) ✓ | UTF-8 ✓ (UTF-8 검사) |
| utf8-bom.txt | 9243 | UTF-8 | UTF-8 ✓ | UTF-8 ✓ | UTF-8 (1.00) ✓ | UTF-8 ✓ (BOM) |
| utf16le-bom.txt | 7878 | UTF-16LE | windows-1252 ✗ | EUC-KR ✗ | "UTF-16" (1.00) ✓¹ | UTF-16LE ✓ (BOM) |
| utf16be-bom.txt | 7878 | UTF-16BE | windows-1252 ✗ | EUC-KR ✗ | "UTF-16" (1.00) ✓¹ | UTF-16BE ✓ (BOM) |
| utf16le-nobom.txt | 7876 | UTF-16LE | windows-1252 ✗ | EUC-KR ✗ | UTF-16LE (0.95) ✓ | UTF-16LE ✓ (휴리스틱) |
| utf16be-nobom.txt | 7876 | UTF-16BE | windows-1252 ✗ | EUC-KR ✗ | UTF-16BE (0.95) ✓ | UTF-16BE ✓ (휴리스틱) |
| euckr.txt | 6589 | EUC-KR | EUC-KR ✓ | EUC-KR ✓ | EUC-KR (1.00) ✓ | EUC-KR ✓ |
| cp949-ext.txt (똠·햏·뷁 포함) | 6589 | CP949 | EUC-KR ✓ | EUC-KR ✓ | Johab (0.12) ✗ | EUC-KR ✓ |
| cp949-short.txt (한 문장) | 46 | CP949 | EUC-KR ✓ | EUC-KR ✓ | EUC-KR (0.48) ✓ | EUC-KR ✓ |
| utf8-short.txt (한 문장) | 66 | UTF-8 | UTF-8 ✓ | UTF-8 ✓ | UTF-8 (0.99) ✓ | UTF-8 ✓ |
| shift_jis.txt | 20691 | Shift_JIS | Shift_JIS ✓ | Shift_JIS ✓ | Shift_JIS (0.85) ✓ | Shift_JIS ✓ |
| gbk.txt | 15691 | GBK | GBK ✓ | GBK ✓ | GBK (0.44) ✓ | GBK ✓ |
| big5.txt | 15691 | Big5 | Big5 ✓ | Big5 ✓ | Big5 (0.44) ✓ | Big5 ✓ |
| cp949-late-korean.txt (앞 100KB가 ASCII) | 103479 | CP949 | UTF-8 ✗ | UTF-8 ✗ | UTF-8 (1.00) ✗ | EUC-KR ✓ (표본 다시 뜸) |
| utf8-truncated.txt (끝 문자 잘림) | 9239 | UTF-8 | UTF-8 ✓ | UTF-8 ✓ | UTF-8 (0.99) ✓ | UTF-8 ✓ |
| mixed-utf8-cp949.txt (두 인코딩이 섞임) | 8609 | 정답 없음 | windows-1252 | EUC-KR | IBM855 (0.08) | EUC-KR |
| utf8-crlf.txt | 9325 | UTF-8 | UTF-8 ✓ | UTF-8 ✓ | UTF-8 (0.99) ✓ | UTF-8 ✓ |
| utf8-cr.txt | 9240 | UTF-8 | UTF-8 ✓ | UTF-8 ✓ | UTF-8 (0.99) ✓ | UTF-8 ✓ |

정답이 있는 17건 중 맞은 수: chardetng(com) 12, chardetng(kr) 12, jschardet 15(각주 ¹ 규칙을 적용한 값. 그대로 세면 14), **제안 파이프라인 17**.

파이프라인의 단계(표본 다시 뜨기, UTF-16 휴리스틱)는 이 시료를 보며 만들었다. 그래서 17/17은 표본 내 결과다. 별도 시료로 다시 확인해야 한다.

¹ jschardet는 BOM이 있는 UTF-16(LE, BE 둘 다)에 "UTF-16"이라고 답한다. BOM을 따르면 되므로 맞은 것으로 셌다.

정리
- chardetng가 틀린 5건 중 4건은 UTF-16이다. chardetng는 설계상 UTF-16을 감지하지 않으므로 앞 단계(BOM, 휴리스틱)가 필요하다. 나머지 1건은 앞부분이 ASCII뿐인 파일이다(다음 줄).
- ASCII가 앞에 길게 붙은 파일은 세 감지기 모두 UTF-8(ASCII)로 본다. 표본을 다시 뜨는 단계가 필요하다.
- jschardet는 KS X 1001 밖의 음절(똠, 햏, 뷁)이 든 CP949를 Johab으로 잘못 봤다.

### 4.3 짧은 표본

지어낸 문장 k개를 CP949로 인코딩해 200개씩 시험했다(Node 측정, Rust로 재확인).

| 문장 수 | 평균 바이트 | chardetng(kr) | chardetng(com) | jschardet | 파이프라인 |
|---:|---:|---:|---:|---:|---:|
| 1 | 44 | 100% | 100% | 100% | 100% |
| 2 | 88 | 100% | 100% | 100% | 100% |
| 5 | 225 | 100% | 100% | 100% | 100% |
| 20 | 893 | 100% | 100% | 100% | 100% |

문장 생성기의 어휘가 좁아서 쉬운 시험이다. 실제 파일에서는 더 낮을 수 있다(확인 필요).

### 4.4 디코드 품질 신호

한 파일을 여러 인코딩으로 디코드했을 때 U+FFFD(대체 문자) 비율과 한글 비율(Node `TextDecoder`).

| 파일 | UTF-8로 | EUC-KR로 | Shift_JIS로 | GBK로 |
|---|---|---|---|---|
| euckr.txt | FFFD 70.4%, 한글 0% | FFFD 0%, 한글 67% | FFFD 5.0%, 한글 0% | **FFFD 0%, 한글 0%** |
| utf8.txt | FFFD 0%, 한글 67% | FFFD 25.2%, 한글 6% | FFFD 44.0% | FFFD 7.6% |
| mixed-utf8-cp949.txt | FFFD 22.8%, 한글 46% | FFFD 21.7%, 한글 14% | FFFD 34.7% | FFFD 6.4% |

- EUC-KR 파일을 GBK로 읽어도 FFFD가 0%다. FFFD만으로는 EUC-KR과 GBK를 가를 수 없다. 한글 비율을 함께 봐야 한다.
- 섞인 파일은 어느 인코딩으로도 FFFD가 많다. 배너를 띄울 근거로 쓸 수 있다.

### 4.5 속도(Node·WASM 포트 측정, Rust로 재확인)

| 작업 | 평균 |
|---|---:|
| chardetng, 64KB 표본 | 18.5ms |
| jschardet, 64KB 표본 | 12.4ms |
| 제안 파이프라인, 64KB 표본(CP949, chardetng까지 감) | 23.0ms |
| chardetng, 8.5MB 전체 | 2,799ms |

전체 파일을 감지기에 넣을 필요는 없다. 64KB 표본으로 충분했다. 네이티브 크레이트에서 다시 잰다.

### 4.6 실패 사례

- UTF-16 BOM 없음: chardetng 단독으로는 못 잡는다. 휴리스틱이 필요하다.
- 앞부분이 ASCII뿐인 파일(영문 머리말, 긴 구분선): 표본을 다시 떠야 한다.
- 두 인코딩이 섞인 파일(여러 파일을 이어 붙인 경우): 한 인코딩으로는 못 읽는다. v1에서는 경고와 수동 선택만 제안한다. 장 단위 인코딩 감지는 이후 후보.
- EUC-KR과 GBK 혼동: 한국어 파일에서는 TLD `kr` 힌트와 한글 비율로 막는다.
- 짧은 파일(수십 바이트): 이번 시험에서는 맞았지만 신뢰도가 낮다(jschardet 0.48).

### 4.7 감지가 틀렸을 때의 흐름(후보)

| 후보 | 설명 | 장점 | 단점 |
|---|---|---|---|
| A. 늘 보이는 선택기 | 읽기 화면 도구줄에 "EUC-KR(자동) ▾". 바꾸면 바로 다시 디코드하고 파일별로 기억 | 언제든 고칠 수 있다 | 대부분의 사용자에게는 필요 없는 정보가 늘 보인다 |
| B. 의심될 때만 배너 | FFFD 비율이 높거나 한글 비율이 낮으면 "글자가 깨져 보이나요? 인코딩 바꾸기" 배너 | 조용하다 | 신호가 틀리면 배너가 안 뜬다 |
| C. 처음 열 때마다 확인 | 열 때 감지 결과를 보여 주고 확인받음 | 틀릴 일이 없다 | 매번 귀찮다 |

추천(소유자 결정 대기): **B를 기본으로 하고, A의 선택기는 메뉴(또는 파일 정보 패널)에 둔다.** 선택 대화상자는 후보 인코딩마다 첫 몇 줄을 미리 보여 준다. 고른 인코딩은 파일 ID(10장)에 묶어 저장한다.

## 5. 줄바꿈과 문단

- 줄바꿈은 읽을 때 CRLF, CR, LF를 모두 LF로 맞춘다. 원본은 고치지 않는다.
- 위치는 원본 바이트 오프셋으로 저장하므로 줄바꿈 정규화와 무관하다(7.3절).

문단 형태 판정 초안(앞 2,000줄 기준). 위에서부터 차례로 보고 처음 맞는 것을 고른다.
1. 줄의 절반 넘게 길이가 90분위 길이 근처(−3자 이내)이고, 절반 넘게 문장부호 없이 끝남 → 하드 랩. 줄을 이어 붙여 다시 흘린다. 이때 빈 줄과 줄머리 들여쓰기는 문단 경계로 함께 쓴다(하드 랩은 빈 줄·들여쓰기 판정과 겹칠 수 있다).
2. 빈 줄 비율 ≥ 0.1 → 빈 줄이 문단 구분
3. 줄머리 들여쓰기(공백 1~4개 또는 전각 공백) 비율 > 0.5 → 들여쓰기가 문단 시작
4. 그 밖 → 한 줄이 한 문단

아래 표는 Node 측정이다(Rust로 재확인).

| 시료 | CRLF/CR/LF 수 | 판정 | 빈 줄 비율 | 들여쓰기 비율 | 상한 근처 비율 | 문장 중간 끊김 |
|---|---|---|---:|---:|---:|---:|
| 빈 줄로 문단 구분 | 0/0/598 | 빈 줄 | 0.5 | 0 | 0.12 | 0 |
| 줄마다 한 문단 | 0/0/299 | 한 줄 한 문단 | 0 | 0 | 0.12 | 0 |
| 전각 공백 들여쓰기 | 0/0/299 | 들여쓰기 | 0 | 1 | 0.12 | 0 |
| 35자 하드 랩 + 빈 줄 | 0/0/1369 | 하드 랩 | 0.22 | 0.16 | 0.75 | 0.68 |
| 35자 하드 랩 + 들여쓰기 | 0/0/1070 | 하드 랩 | 0 | 0.44 | 0.73 | 0.68 |
| CR만 쓰는 파일 | 0/598/0 | 빈 줄 | 0.5 | 0 | 0.12 | 0 |

한계: 하드 랩을 풀 때 대사 줄과 시 같은 짧은 줄을 잘못 이을 수 있다. 하드 랩 풀기는 설정에서 끌 수 있어야 한다. 실제 파일로 다시 확인 필요.

## 6. 장(회차) 자동 감지

### 6.1 규칙 초안

줄 앞뒤 공백을 지운 뒤, 40자 이하인 줄에만 적용한다.

| id | 정규식(초안) | 잡는 예 |
|---|---|---|
| num-unit | `^(?:제\s*)?([0-9]{1,5})\s*(?:화\|장\|편\|회\|부\|권\|막)(?:$\|[\s.:·\-–—()\[\]】>》〉])` | `1화`, `제 1 화`, `제1장 바람의 끝`, `12화 - 첫눈`, `46화(2)` |
| bracket | `^[\[【〈<《(]\s*(?:제\s*)?([0-9]{1,5})\s*(?:화\|장\|…)?\s*[\]】〉>》)]` | `[3화]`, `【제5화】` |
| ep | `^(?:EP\|Ep\|ep\|Episode\|EPISODE)\s*\.?\s*([0-9]{1,5})(?:$\|[\s.:\-)\]])` | `EP.3`, `Episode 3` |
| chapter | `^(?:Chapter\|CHAPTER\|chapter\|Ch\.\|CH\.)\s*([0-9]{1,5})(?:$\|[\s.:\-)\]])` | `Chapter 4` |
| special | `^(?:프롤로그\|에필로그\|외전\|번외\|후기\|작가의\s?말\|서장\|종장\|막간\|Prologue\|Epilogue)(?:$\|[\s.:·\-0-9(\[])` | `프롤로그`, `외전 1. 여름의 끝`, `작가의 말` |

단위 바로 뒤에 한글이 붙으면 제목으로 보지 않는다. 그래서 "3화가", "제1장에서", "외전에"는 걸리지 않는다.

Rust `regex` 크레이트와 맞추기
- `regex` 크레이트는 look-around(`(?=…)`, `(?!…)`, `(?<=…)`)와 역참조를 지원하지 않는다. 그 대신 모든 검색이 최악에도 O(m × n)이다([regex 크레이트 문서](https://docs.rs/regex/latest/regex/)). 그래서 규칙에 look-around를 쓰지 않는다.
- 단위 뒤 경계는 `(?:$|[…])`처럼 문자를 소비하는 그룹으로 쓴다. 규칙이 줄머리(`^`)에 고정되어 있고 매치 여부와 번호 캡처만 쓰므로, lookahead와 뜻이 같다. 시험 결과도 lookahead 판과 같았다(6.2절).
- 숫자는 `\d` 대신 `[0-9]`로 쓴다. Rust의 `\d`는 유니코드 숫자 전체에 맞는다. 전각 숫자(３화)는 정규식 전에 NFKC 정규화로 바꾸는 방안을 구현 때 정한다.
- 규칙은 한 줄씩 따로 검사하므로 `$`는 줄 끝이다.
- 걸러내기(문장 끝, 목차, 번호 순서)는 정규식이 아니라 코드에서 검사한다.

걸러내기
1. 문장처럼 끝나는 줄(…다. …요. …까?)은 본문으로 본다.
2. 2줄 안에 제목이 연달아 이어지면 목차로 보고 뺀다.
3. 번호 순서: 앞 장 번호에서 +0~+2 밖으로 튀면 의심으로 보고 뺀다(1은 예외. 새 부가 시작될 수 있음).

### 6.2 결과(Node 측정, Rust로 재확인)

시험 파일: 지어낸 본문, 장 51개(8가지 제목 형식, 프롤로그·외전·에필로그·작가의 말 포함), 일부러 넣은 오탐 유도 줄 8개. 누락 시험용 줄은 7개다. 그중 6개는 규칙에 없는 형식이고, 1개(`46화(2)`)는 번호 순서 걸러내기를 시험하려고 넣었다.

주의: 오탐 유도 줄과 걸러내기 3개를 같은 사람이 함께 만들었다. 아래 수치는 규칙과 함께 만든 시료의 표본 내 수치다. 일반화한 정확도로 읽으면 안 된다. 별도 시료로 다시 확인해야 한다.

| 설정 | 잡은 수 | 맞음 | 정밀도 | 재현율 |
|---|---:|---:|---:|---:|
| 걸러내기 끔 | 52 | 45 | 86.5% | 88.2% |
| 걸러내기 켬 | 44 | 44 | 100% | 86.3% |

속도: 30MB, 26만 줄, 장 5,000개를 줄 단위로 훑는 데 70~130ms(JS). look-around를 뺀 규칙으로 다시 돌린 결과도 위 표와 같다.

### 6.3 오탐 예(걸러내기 끔일 때 잡힘)

| 줄 | 규칙 | 걸러내기 켬 |
|---|---|---|
| `1화. 시작` / `2화. 등대` / `3화. 부두` (앞머리 목차) | num-unit | 목차로 빠짐 |
| `3화 분량을 하루 만에 썼다고 그는 말했다.` | num-unit | 문장 끝으로 빠짐 |
| `2부 리그로 내려간 팀은 다시 올라오지 못했다.` | num-unit | 문장 끝으로 빠짐 |
| `7장` (24장 다음에 나온 본문 메모) | num-unit | 번호 순서로 빠짐 |
| `Chapter 3 of the old book was missing.` | chapter | 번호 순서로 빠짐 |

처음부터 안 잡힌 줄: `"3화 봤어?" 하린이 물었다.`(따옴표로 시작), `제1장에서 말했듯이…`, `외전에 나온 인물이…`, `1980년, 그 겨울은 길었다.`

### 6.4 누락 예

| 줄 | 이유 | 대응 후보 |
|---|---|---|
| `#41` | 규칙 없음 | 사용자 규칙 |
| `- 42 -` | 규칙 없음 | 내장 규칙 추가 후보(가운데 정렬 번호) |
| `43.` | 숫자만. 본문 목록과 헷갈림 | 사용자 규칙 |
| `第44話` | 한자 | 일본어·중국어 규칙은 이후 |
| `제사십오화` | 한글 수사 | 수사 변환은 이후 후보 |
| `46화(2)` | 정규식은 잡았지만 41~45가 빠져서 번호 순서 걸러내기에 걸림 | 걸러내기 3은 약한 신호로만 써야 함(아래) |
| `47-1화` | `47-1` 형식 없음 | 내장 규칙 추가 후보 |

배운 점: 번호 순서 걸러내기는 앞 장을 놓치면 뒤 장까지 버린다. 순서는 점수를 깎는 데만 쓰고, 앞뒤가 빈 줄이고 짧은 줄이면 받아들이는 편이 낫다. 구현 때 조정한다.

### 6.5 사용자 정의 규칙(후보)

| 후보 | 설명 | 장점 | 단점 |
|---|---|---|---|
| A. 내장 규칙만 | 설정 없음 | 단순하다 | 누락을 고칠 방법이 없다 |
| B. 내장 + 줄 단위 수동 교정 | 장 목록에서 "이 줄은 장 아님", 본문에서 "여기서 장 나누기" | 정규식을 몰라도 된다. 파일별로 정확해진다 | 장이 수천 개면 손이 많이 간다 |
| C. B + 사용자 정규식(고급) | 파일별 또는 전역 정규식 추가·끄기, 매치 미리보기 | 누락 패턴을 한 번에 고친다 | 화면과 검증이 필요하다 |

추천(소유자 결정 대기): **v1은 B, 정규식(C)은 고급 설정으로 v1에 넣되 숨긴다.**

사용자 정규식의 문법
- Rust `regex` 크레이트(RE2 계열)를 쓴다. 최악에도 O(m × n)이라 사용자 정규식이 앱을 멈추게 할 위험이 낮다([regex 문서: Untrusted input](https://docs.rs/regex/latest/regex/#untrusted-input)).
- 대가로 look-around와 역참조가 없다. JS나 PCRE에 익숙한 사용자가 `(?=…)`를 쓰면 거부된다. 편집 화면에서 오류 위치와 "look-around는 지원하지 않습니다" 안내를 보여 준다.
- [fancy-regex](https://github.com/fancy-regex/fancy-regex)는 look-around와 역참조를 지원한다. 하지만 이 기능을 쓰는 패턴은 백트래킹으로 돌아가므로 선형 시간 보장이 없어진다. 사용자 입력에는 쓰지 않는 것을 추천한다. 쓴다면 시간 제한(백트래킹 상한)을 함께 두어야 한다.

## 7. 대용량

### 7.1 방법

지어낸 문장으로 10·50·100MB(UTF-8 기준) 파일을 만들고, 같은 내용을 CP949로도 저장했다(CP949가 더 작다). 전략마다 프로세스를 새로 띄워 3번 재고 가운데 값을 적었다. 메모리는 프로세스 최대 RSS다. 감지기를 불러온 Node의 기본 RSS는 약 60MB다.

- 전체 읽기: 파일 전체 읽기 → 감지 → 전체 디코드 → 줄 나누기 → 장 감지. 첫 화면은 이 모든 일이 끝난 뒤.
- 나눠 읽기: 앞 64KB만 읽어 감지·디코드하고 첫 60줄을 낸다(첫 화면). 나머지는 1MB씩 읽으며 줄바꿈 바이트(0x0A)를 찾고, 160바이트 이하인 줄만 디코드해 장 제목이면 바이트 오프셋을 기록한다.

### 7.2 결과

(Node 측정, Rust로 재확인. 디스크 캐시가 데워진 상태)

| 파일 | 크기(MB) | 전략 | 디코드 완료(ms) | 첫 화면(ms) | 장 색인 완료(ms) | 최대 RSS(MB) |
|---|---:|---|---:|---:|---:|---:|
| 10MB UTF-8 | 10.0 | 전체 | 13 | 42 | 42 | 87 |
| 10MB UTF-8 | 10.0 | 나눠 | — | 2 | 55 | 71 |
| 10MB CP949 | 7.1 | 전체 | 50 | 79 | 79 | 85 |
| 10MB CP949 | 7.1 | 나눠 | — | 29 | 85 | 71 |
| 50MB UTF-8 | 50.0 | 전체 | 66 | 190 | 190 | 196 |
| 50MB UTF-8 | 50.0 | 나눠 | — | 2 | 206 | 72 |
| 50MB CP949 | 35.7 | 전체 | 162 | 297 | 297 | 182 |
| 50MB CP949 | 35.7 | 나눠 | — | 31 | 245 | 72 |
| 100MB UTF-8 | 100.0 | 전체 | 120 | 340 | 340 | 337 |
| 100MB UTF-8 | 100.0 | 나눠 | — | 2 | 371 | 72 |
| 100MB CP949 | 71.4 | 전체 | 335 | 582 | 582 | 310 |
| 100MB CP949 | 71.4 | 나눠 | — | 34 | 505 | 72 |

- 전체 읽기의 "첫 화면"은 줄 나누기와 장 감지까지 끝난 시각이다. 디코드 직후 첫 화면을 그리고 색인을 뒤로 미루면 "디코드 완료" 열이 첫 화면 시간이 된다. 이렇게 봐도 100MB에서 0.12~0.34초라 나눠 읽기(2~34ms)가 앞선다. 나눠 읽기는 전체 디코드를 하지 않으므로 "—"로 적었다.
- 장 수: 10MB 1,661개, 50MB 8,312개, 100MB 16,633개. 장 오프셋 색인은 100MB에서 약 130KB(8바이트 × 장 수).
- CP949의 첫 화면 약 30ms는 거의 chardetng WASM 시간이다(4.5절).
- 전체 읽기는 100MB에서 기본 대비 메모리가 약 280MB 늘었다. JS 문자열은 UTF-16이라 원본보다 커진다. Rust `String`(UTF-8)에서는 다를 것이다(확인 필요).

### 7.3 추천(소유자 결정 대기)

| 후보 | 설명 | 장점 | 단점 |
|---|---|---|---|
| A. 전체 읽기 | Rust가 전체를 디코드해 들고, 웹뷰에는 보이는 범위만 보낸다 | 구현이 단순. 검색이 쉽다 | 100MB에서 디코드만 0.12~0.34초, 색인 포함 0.3~0.6초. 메모리 수백 MB |
| B. 나눠 읽기 | 앞부분(또는 저장된 위치 근처)부터 표시, 장 색인은 백그라운드. 장을 열 때 그 장만 디코드 | 첫 화면이 파일 크기와 무관. 메모리가 거의 늘지 않음 | 전체 검색과 진행률 계산은 색인이 끝나야 정확 |
| C. 메모리 매핑(mmap) | `memmap2`로 파일을 매핑하고 B처럼 색인 | 읽기 복사가 줄어듦 | 파일이 열린 동안 다른 프로그램이 바꾸면 위험. Windows에서 파일 잠금 영향 확인 필요 |

**B 추천.** 위치는 "원본 바이트 오프셋"으로 저장한다. 그러면 인코딩·줄바꿈 정규화·렌더링 설정과 무관하게 같은 곳으로 돌아온다. 0x0A로 줄을 찾는 방법은 UTF-8과 CP949에서 안전하다(CP949의 둘째 바이트는 0x41 이상). UTF-16은 2바이트 단위(LE: `0A 00`)로 찾아야 한다. 장 색인은 파일 ID(10장)로 캐시해 다음에 열 때는 다시 만들지 않는다.

## 8. EPUB

### 8.1 필요한 것

- EPUB 2(OPF + NCX 목차)와 EPUB 3(nav 목차)
- 이미지, CSS, 글꼴(책 안의 자원만)
- 세로쓰기(`writing-mode: vertical-rl`), 페이지 진행 방향(`page-progression-direction`)
- 고정 레이아웃(`rendition:layout pre-paginated`)
- 위치 저장: EPUB CFI

### 8.2 엔진 후보

| 후보 | 종류 | 라이선스 | MIT 앱에서 | 하는 일 | 장점 | 단점 |
|---|---|---|---|---|---|---|
| [foliate-js](https://github.com/johnfactotum/foliate-js) | JS, 파싱+렌더 | MIT ([LICENSE](https://github.com/johnfactotum/foliate-js/blob/main/LICENSE)). 포함 라이브러리(`vendor/`) zip.js BSD-3-Clause, fflate MIT, PDF.js Apache-2.0 | 쓸 수 있음(PDF.js는 빼고 들여오기를 추천, 8.2절 아래) | EPUB, MOBI/AZW3, FB2, CBZ, 실험적 PDF. 리플로우·고정 레이아웃 렌더러, CFI | 기능이 넓고 Foliate 앱에서 쓰임. 의존성 없음 | README가 "API가 안정적이지 않다"고 밝힘. 커밋을 고정해 들여와야 함 |
| [epub.js](https://github.com/futurepress/epub.js) | JS, 파싱+렌더 | BSD-2-Clause ([license](https://github.com/futurepress/epub.js/blob/master/license)) | 쓸 수 있음(고지 포함) | EPUB 렌더, CFI. 세로쓰기·고정 레이아웃 지원 범위는 확인 필요 | 오래 쓰였고 자료가 많음 | 마지막 npm 배포 0.3.93(2022-02), GitHub 릴리스 v0.3.88(2020). 스크립트 허용 시 샌드박스가 무력해진다고 README에 적힘 |
| [rbook](https://github.com/DevinSterling/rbook) 0.7.13 | Rust, 파싱만 | Apache-2.0 ([LICENSE](https://github.com/DevinSterling/rbook/blob/main/LICENSE)) | 쓸 수 있음(라이선스 고지 포함) | EPUB 2·3 메타데이터, 매니페스트, 스파인, 목차(NCX·nav·landmarks), 자원 지연 읽기 | Rust 쪽에서 메타데이터·표지를 빠르게 뽑음 | 렌더러가 없다. 페이지 나누기, CFI, 세로쓰기를 직접 만들어야 함 |
| [epub](https://github.com/danigm/epub-rs) 2.1.6 | Rust, 파싱만 | GPL-3.0-or-later ([LICENSE.txt](https://github.com/danigm/epub-rs/blob/master/LICENSE.txt), Cargo.toml) | **쓰지 않음** | EPUB 파싱 | — | 앱 바이너리에 링크해 배포하면 그 바이너리 전체를 GPL-3.0 조건으로 배포해야 한다. 저장소가 MIT로 정해졌으므로 맞지 않음 |

추천(소유자 결정 대기): **foliate-js로 렌더하고, 서재 화면의 메타데이터·표지 추출은 rbook(Rust)으로 한다.** 둘 다 MIT 앱에 넣을 수 있다. foliate-js는 특정 커밋을 고정해 넣고, 올릴 때 시험한다. 직접 렌더러(rbook만)는 일이 너무 크다.

foliate-js를 들여올 때 PDF.js 빼기
- foliate-js 저장소의 `vendor/`에는 `zip.js`, `fflate.js`, `pdfjs/`가 있다. `vendor/pdfjs/`에는 PDF.js(Apache-2.0)의 `pdf.mjs`, `pdf.worker.mjs`, `cmaps/`, `standard_fonts/`가 들어 있다([README License 절](https://github.com/johnfactotum/foliate-js#license), [vendor 폴더](https://github.com/johnfactotum/foliate-js/tree/main/vendor)).
- PDF는 범위 밖이다(2장). 그래서 `pdf.js`(어댑터)와 `vendor/pdfjs/`를 빼고 들여오는 것을 추천한다. 그러면 PDF.js의 Apache-2.0 고지와 NOTICE가 필요 없다. `standard_fonts/` 안 글꼴의 개별 라이선스도 따질 필요가 없어진다.
- 빼도 되는 근거: `view.js`는 PDF일 때만 `import('./pdf.js')`를 동적으로 부르고, `vendor/pdfjs`를 부르는 곳은 `pdf.js`다. EPUB만 쓰려면 `epub.js`의 `EPUB` 클래스를 직접 부르면 PDF 경로를 아예 타지 않는다. 번들러가 동적 import 대상을 찾지 못해 실패하지 않는지는 구현 때 확인한다.
- 넣는다면: PDF.js의 Apache-2.0 전문과 NOTICE(있으면)를 배포물에 넣고, `standard_fonts/`의 글꼴 라이선스를 따로 확인해야 한다.
- MOBI·FB2·CBZ 모듈도 쓰지 않으면 빼도 된다. 이 모듈들은 foliate-js 자체(MIT)라 고지에는 영향이 없다.

### 8.3 보안: 스크립트와 외부 리소스 막기

EPUB 안의 HTML은 신뢰할 수 없는 입력이다([EPUB 3.3 스크립트 콘텐츠](https://www.w3.org/TR/epub-33/#sec-scripted-content)).

- 스크립트는 실행하지 않는다. foliate-js도 스크립트를 지원하지 않으며 CSP로 `'self'` 밖의 스크립트를 막으라고 README에서 요구한다. WebKit 버그 때문에 iframe에 `allow-scripts`가 필요해서 sandbox만으로는 부족하다고 적혀 있다([WebKit Bug 218086](https://bugs.webkit.org/show_bug.cgi?id=218086)). Tauri는 macOS·Linux에서 WebKit을 쓰므로 이 점이 그대로 해당한다. Windows(WebView2)에서의 동작은 확인 필요.
- Tauri CSP를 켠다([Tauri CSP](https://v2.tauri.app/security/csp/)). 초안: `default-src 'self'; script-src 'self'; img-src 'self' blob: data: <앱 자원 스킴>; style-src 'self' 'unsafe-inline' blob:; font-src 'self' blob: data:; connect-src 'self' ipc:; frame-src 'self' blob:`. `http:`/`https:` 원격 주소는 넣지 않는다. 실제 값은 #10에서 확정.
- 책 안의 외부 링크는 앱 안에서 열지 않고, 확인 후 시스템 브라우저로 연다.
- ZIP 처리: 경로 이탈(`../`), 압축 폭탄(압축 해제 크기 상한), 항목 수 상한을 둔다.
- 시험용 EPUB: foliate-js 저자가 만든 [epub-test](https://github.com/johnfactotum/epub-test)로 스크립트 차단을 확인한다. 라이선스는 CC0-1.0이다([LICENSE](https://github.com/johnfactotum/epub-test/blob/master/LICENSE)).

## 9. 그 밖의 형식

- ZIP으로 묶은 TXT: 이후. 하나만 들었으면 그대로 열고, 여럿이면 이름 순서로 장처럼 묶는 방안. 라이브러리 `zip`(MIT).
- HTML, Markdown: 이후. EPUB과 같은 정리·CSP 경로를 쓴다.
- DOCX: 이후, 우선순위 낮음.
- PDF, 만화(CBZ): 범위 밖.

## 10. 파일 식별

목표: 이름을 바꾸거나 옮겨도 읽던 위치를 이어 간다.

| 후보 | 설명 | 장점 | 단점 | 측정(100MB, Node 측정, Rust로 재확인) |
|---|---|---|---|---|
| A. 경로 | 절대 경로 | 공짜 | 옮기거나 이름을 바꾸면 잃음 | — |
| B. 크기 + 수정 시각 | 파일 메타데이터 | 공짜 | 복사하면 수정 시각이 바뀌기도 함. 크기만 같은 다른 파일과 헷갈림 | — |
| C. 부분 해시 | SHA-256(크기 + 앞 64KB + 뒤 64KB) | 옮기기·이름 바꾸기·복사에 강함. 빠름 | 가운데만 바뀐 파일은 같은 파일로 봄(오타 수정 정도면 오히려 바람직) | 1~2ms |
| D. 전체 해시 | 파일 전체 SHA-256 | 가장 정확 | 큰 파일에서 느림(콜드 캐시면 더 느림). 한 글자만 바뀌어도 다른 파일 | 59~81ms(캐시 데워짐) |

추천(소유자 결정 대기): **C를 파일 ID로 쓰고, (경로, 크기, 수정 시각)은 "다시 해시할 필요가 있는지" 보는 빠른 캐시 키로 쓴다.** 추가로 앞 64KB 해시만 따로 저장해 두면, 연재분이 뒤에 붙어 ID가 바뀐 파일을 "같은 작품의 새 판일 수 있음"으로 찾아 위치를 이어 갈지 물을 수 있다. 해시 함수는 Rust에서 SHA-256 대신 BLAKE3(CC0-1.0 OR Apache-2.0) 같은 빠른 함수도 후보다.

## 11. 메타데이터 저장 위치

원본 파일은 고치지 않는다.

| 후보 | 장점 | 단점 |
|---|---|---|
| A. 앱 데이터 폴더의 DB(파일 ID 키) | 원본 폴더를 더럽히지 않음. 읽기 전용 위치·네트워크 드라이브에서도 동작 | 다른 PC로 옮기려면 내보내기가 필요 |
| B. 원본 옆 사이드카 파일 | 파일과 함께 옮겨 다님 | 원본 폴더에 파일이 생김. 쓰기 권한이 없을 수 있음 |

추천(소유자 결정 대기): **A.** 제목·작가는 파일 이름과 EPUB 메타데이터에서 처음 값을 뽑고 사용자가 고칠 수 있게 한다. 표지 이미지는 앱 데이터 폴더에 캐시한다. 저장소 기술(SQLite 등)은 #2, #10에서 정한다.

## 12. 라이브러리와 라이선스

저장소 라이선스는 MIT다. "쓸 수 있음"은 라이선스 고지를 앱과 함께 배포한다는 전제다. 라이선스는 각 저장소의 LICENSE 파일과 crates.io·npm 메타데이터로 2026-12-15에 확인했다.

| 이름 | 용도 | 버전(확인일 기준) | 라이선스 | 근거 | MIT 앱에서 |
|---|---|---|---|---|---|
| [encoding_rs](https://github.com/hsivonen/encoding_rs) | 디코드 | 0.8.44 | (Apache-2.0 OR MIT) AND BSD-3-Clause(WHATWG 데이터) | [COPYRIGHT](https://github.com/hsivonen/encoding_rs/blob/main/COPYRIGHT) | 쓸 수 있음 |
| [chardetng](https://github.com/hsivonen/chardetng) | 인코딩 감지 | 1.0.0 | Apache-2.0 OR MIT | [COPYRIGHT](https://github.com/hsivonen/chardetng/blob/main/COPYRIGHT) | 쓸 수 있음 |
| [rbook](https://github.com/DevinSterling/rbook) | EPUB 파싱 | 0.7.13 | Apache-2.0 | [LICENSE](https://github.com/DevinSterling/rbook/blob/main/LICENSE) | 쓸 수 있음 |
| [epub (epub-rs)](https://github.com/danigm/epub-rs) | EPUB 파싱 | 2.1.6 | GPL-3.0-or-later | [LICENSE.txt](https://github.com/danigm/epub-rs/blob/master/LICENSE.txt) | **쓰지 않음**(배포 바이너리가 GPL 조건을 따라야 함) |
| [foliate-js](https://github.com/johnfactotum/foliate-js) | EPUB 렌더 | 버전 없음(커밋 고정) | MIT, 포함: zip.js BSD-3-Clause, fflate MIT | [LICENSE](https://github.com/johnfactotum/foliate-js/blob/main/LICENSE), README | 쓸 수 있음 |
| [PDF.js](https://github.com/mozilla/pdf.js)(foliate-js `vendor/pdfjs/`에 포함) | PDF 렌더 | foliate-js에 든 판 | Apache-2.0 | foliate-js README License 절 | 쓸 수 있음(고지 필요). PDF가 범위 밖이므로 빼고 들여오기를 추천. 넣으면 `standard_fonts/` 글꼴 라이선스도 확인 필요 |
| [epub.js](https://github.com/futurepress/epub.js) | EPUB 렌더 | npm 0.3.93 | BSD-2-Clause | [license](https://github.com/futurepress/epub.js/blob/master/license) | 쓸 수 있음 |
| [zip](https://github.com/zip-rs/zip2) | ZIP | 9.9.0 | MIT | crates.io | 쓸 수 있음 |
| [ammonia](https://github.com/rust-ammonia/ammonia) | HTML 정리(필요하면) | 4.2.6 | MIT OR Apache-2.0 | crates.io | 쓸 수 있음 |
| [memmap2](https://github.com/RazrFalcon/memmap2-rs) | 메모리 매핑(후보 C) | 0.9.12 | MIT OR Apache-2.0 | crates.io | 쓸 수 있음 |
| [blake3](https://github.com/BLAKE3-team/BLAKE3) | 해시(후보) | 1.8.9 | CC0-1.0 OR Apache-2.0 OR Apache-2.0 WITH LLVM-exception | crates.io | 쓸 수 있음 |
| [jschardet](https://github.com/aadsm/jschardet) | 시험 비교용 | 4.1.0 | 0BSD(3.x까지는 LGPL-2.1+) | [LICENSE](https://github.com/aadsm/jschardet/blob/main/LICENSE), npm | 쓸 수 있음. 앱에는 넣지 않을 예정 |
| [chardetng-wasm](https://github.com/wallw-dev/chardetng-wasm) | 시험용 포트 | 1.0.2 | Apache-2.0 | npm | 시험에만 씀 |
| [iconv-lite](https://github.com/pillarjs/iconv-lite) | 시험 파일 인코딩 | 0.7.3 | MIT | npm | 시험에만 씀 |

Apache-2.0 의존성은 MIT 앱에 넣을 수 있다. 다만 배포물에 Apache-2.0 전문과 NOTICE 파일(있으면)을 함께 넣어야 한다. 의존성 라이선스 고지 생성 방법은 #10 또는 릴리스 이슈(#12)에서 정한다.

## 13. 시험 파일 규칙과 만드는 방법

규칙
- 저작권이 있는 소설은 쓰지 않는다. 이번 시험 문장은 모두 지어낸 것이다(이름·장소·문장 틀을 섞는 생성기). 일본어·중국어 문장도 지어낸 한 문장을 번호만 바꿔 반복했다.
- 퍼블릭 도메인 작품을 쓸 때는 작품명, 저자, 출처 링크, 퍼블릭 도메인 근거를 파일 머리와 문서에 적는다.
- 생성한 큰 파일은 저장소에 넣지 않는다. 테스트가 실행될 때 만들거나 CI 캐시에 둔다. 작은 고정 파일(수 KB)만 저장소에 넣는 방안을 #10·#4에서 정한다.

생성 스크립트 개요(이번에는 저장소 밖에서 Node로 실행했다. 구현 때 Rust 테스트 헬퍼로 옮긴다)
1. `corpus`: 고정 seed의 xorshift 난수로 이름·장소·시간·동작·대사 목록에서 문장을 만든다. `novel({seed, chapters, style})`은 `프롤로그` → 장 제목(스타일별) → 빈 줄 → 문단 … → `에필로그` 순으로 만든다. `novelOfSize(bytes)`는 목표 크기까지 장을 늘린다.
2. 인코딩 고정 파일: 같은 본문을 UTF-8, UTF-8+BOM, UTF-16LE/BE(BOM 있음·없음), EUC-KR, CP949(똠·햏·뷁 포함), Shift_JIS, GBK, Big5로 저장한다. 추가로 앞 100KB ASCII + CP949, 끝 1바이트 잘린 UTF-8, UTF-8과 CP949를 이어 붙인 파일, CRLF·CR 줄바꿈 판을 만든다. 정답표(`truth.json`)를 함께 쓴다.
3. 장 감지 고정 파일: 8가지 제목 형식으로 장 40개, 목차, 오탐 유도 문장 8개, 규칙에 없는 형식 7개, 외전·에필로그·작가의 말을 넣고, 제목 줄 번호를 정답으로 기록한다.
4. 대용량: `novelOfSize`로 10·50·100MB(UTF-8)를 만들고 같은 본문을 CP949로도 저장한다.
5. 문단: 같은 문단들을 빈 줄 구분, 줄당 한 문단, 전각 들여쓰기, 35자 하드 랩(빈 줄/들여쓰기), CR 줄바꿈으로 저장한다.

## 14. 다시 확인할 것

- [ ] Rust 크레이트(chardetng 1.0.0 + encoding_rs)로 4장의 표와 속도를 다시 잰다.
- [ ] Rust `regex`로 6장의 규칙과 속도를 다시 잰다.
- [ ] Rust에서 7장(전체/나눠 읽기)의 시간과 메모리를 다시 재고, Tauri IPC로 장 하나를 웹뷰에 보내는 시간을 잰다.
- [ ] 실제 사용자 파일 유형(긴 머리말, 섞인 인코딩, 수사 제목)을 공개 가능한 지어낸 시료로 늘린다.
- [ ] foliate-js의 스크립트 차단을 WebView2(Windows)와 WebKit(macOS·Linux)에서 각각 확인한다.

## 15. 소유자 결정 대기 항목

| id | 질문 | 추천 |
|---|---|---|
| v1-formats | v1에서 어떤 형식을 지원하나 | TXT만 |
| epub-engine | EPUB을 무엇으로 렌더하나 | foliate-js + rbook(메타데이터) |
| encoding-fallback-ux | 감지가 틀렸을 때 어떻게 고치게 하나 | 의심 배너 + 메뉴의 선택기(미리보기) |
| chapter-rules | 장 감지 규칙과 사용자 규칙 | 내장 + 수동 교정, 정규식은 고급 설정 |
| large-file-loading | 큰 파일을 어떻게 읽나 | 나눠 읽기 + 백그라운드 색인 |
| file-identity | 파일을 무엇으로 알아보나 | 부분 해시(크기 + 앞뒤 64KB) |
| metadata-storage | 메타데이터를 어디에 두나 | 앱 데이터 폴더 |
