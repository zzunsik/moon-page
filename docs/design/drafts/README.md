# 디자인 시안(#9)

방향 A~D를 실제 읽기 화면으로 그린 정적 HTML 시안이다. 소유자는 2026-12-16에 A(종이 한 장)를 시안 그대로 골랐다. 구현 기준은 [`docs/DESIGN.md`](../../DESIGN.md)이고, `a-paper.html`이 그 기준 시안이다. B~D는 고른 과정을 남기는 비교 기록으로 둔다.

## 여는 법

`index.html`을 브라우저로 연다. 외부 리소스를 쓰지 않는다. 시안 페이지 오른쪽 아래 막대에서 화면과 테마를 바꾼다. 주소의 `#s=<화면>&t=<테마>`로 바로 갈 수도 있다.

| 파일 | 내용 |
|---|---|
| `a-paper.html` | A 종이 한 장(기준 시안). requirements.md 9장 결정 항목 시안도 여기에 있다 |
| `b-workbench.html` | B 정돈된 작업대 |
| `c-moonlight.html` | C 달빛 서재 |
| `d-scroll.html` | D 연재 스크롤 |
| `shared.js`, `shared.css` | 지어낸 본문·서재 데이터, 아이콘, 화면 고르기, 대비 측정 |
| `captures/` | 1440×900 캡처(256색으로 줄임), `contrast.json`·`contrast.md` 대비 측정 결과 |
| `tools/` | 캡처·후처리·대비 표 스크립트 |

## 본문과 글꼴

- 본문과 책 제목, 작가 이름은 모두 이 시안을 위해 지어냈다.
- 명조 본문은 `MaruBuri`(마루 부리)를 먼저 지정했다. 글꼴 파일은 넣지 않았다(#11에서 라이선스 파일과 함께 정리). 없으면 나눔명조 → AppleMyungjo → 바탕 → serif 순으로 대체된다.
- 고딕 본문(B·D)은 맑은 고딕, UI는 Pretendard(C는 SUIT)를 먼저 지정했다.
- `captures/`는 이 글꼴이 하나도 없는 macOS에서 찍었다. 명조는 AppleMyungjo, 고딕과 UI는 Apple SD Gothic Neo로 그려졌다.

## 다시 캡처하기

Chrome 헤드리스로만 돈다. 화면에 창을 띄우지 않는다.

```sh
node docs/design/drafts/tools/capture.mjs          # 전체. 인자로 이름 일부를 주면 그것만
python3 docs/design/drafts/tools/postprocess.py    # 9.14 합성 그림, 256색 압축(Pillow 필요)
python3 docs/design/drafts/tools/contrast_table.py # captures/contrast.md
```

`CHROME` 환경 변수로 Chrome 실행 파일 경로를 바꿀 수 있다. 대비는 캡처할 때 `[data-c]` 요소마다 DOM 계산 스타일(`getComputedStyle`)의 글자색과 뒤 바탕색(겹친 반투명 바탕 합성)을 읽어 계산한다. 화면 픽셀을 잰 값이 아니므로 PNG 색을 줄여도 값은 바뀌지 않는다. 요소의 `opacity`·`filter`는 반영되지 않는다. 캡처는 macOS의 Chrome 헤드리스에서 했고, Chrome 버전은 기록되지 않았다(확인 필요).
