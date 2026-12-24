"""captures/contrast.json으로 대비 표(captures/contrast.md)를 만든다.

사용: python3 docs/design/drafts/tools/contrast_table.py
본문이 없는 화면(서재 등)은 그 화면의 주된 글자(서재 제목, 표 글자 등)를 "주 글자"로 적는다.
"""
import json
from pathlib import Path

CAP = Path(__file__).resolve().parent.parent / "captures"
MAIN_ROLES = ["본문", "서재 제목", "표 글자", "빈 상태 제목", "대화 상자 제목", "패널 글자", "안내 글자", "알림 글자", "알림 띠 글자"]


def main() -> None:
    data = json.loads((CAP / "contrast.json").read_text(encoding="utf-8"))
    lines = [
        "# 시안 캡처별 글자 대비",
        "",
        "`tools/capture.mjs`가 캡처할 때 화면의 `[data-c]` 요소마다 실제 글자색과 그 뒤 바탕색(겹친 반투명 바탕까지 합성)을 읽어 WCAG 2.x 공식으로 계산했다.",
        "\"주 글자\"는 본문이 있으면 본문, 없으면 그 화면의 주된 글자다. \"가장 낮은 항목\"은 그 캡처에서 잰 모든 글자(진행 정보, 도구 막대, 패널 보조 글자, 목차 현재 장 등) 가운데 가장 낮은 값이다.",
        "기준: WCAG AA 4.5:1 이상(본문 권장 AAA 7:1).",
        "",
        "| 캡처 | 주 글자 | 글자 / 바탕 | 대비 | 가장 낮은 항목 | 값 | AA |",
        "|---|---|---|---|---|---|---|",
    ]
    for name, items in data.items():
        if not items:
            lines.append(f"| {name} | 측정 실패 | | | | | |")
            continue
        main = next((i for r in MAIN_ROLES for i in items if i["role"] == r), items[0])
        low = min(items, key=lambda i: i["ratio"])
        ok = "통과" if low["ratio"] >= 4.5 else "미달"
        lines.append(
            f"| {name} | {main['role']} | `{main['fg']}` / `{main['bg']}` | {main['ratio']:.2f}:1 | {low['role']} | {low['ratio']:.2f}:1 | {ok} |"
        )
    (CAP / "contrast.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
