"""캡처 후처리: 9.14 창 크기 세 장을 나란히 합친 그림을 만들고, 모든 PNG를 256색으로 줄인다.

사용: python3 docs/design/drafts/tools/postprocess.py
Pillow가 필요하다. 대비 값은 capture.mjs가 DOM에서 잰 값이라 색 줄이기의 영향을 받지 않는다.
"""
from pathlib import Path

from PIL import Image

CAP = Path(__file__).resolve().parent.parent / "captures"


def side_by_side() -> None:
    names = ["a-d914-800x600", "a-d914-1280x800", "a-d914-1920x1080"]
    ims = [Image.open(CAP / f"{n}.png").convert("RGB") for n in names]
    # 실제 화면 비율을 보이려고 같은 배율(0.5)로 줄여 바닥을 맞춘다.
    scale = 0.5
    ims = [im.resize((int(im.width * scale), int(im.height * scale)), Image.LANCZOS) for im in ims]
    gap = 24
    w = sum(im.width for im in ims) + gap * (len(ims) + 1)
    h = max(im.height for im in ims) + gap * 2
    sheet = Image.new("RGB", (w, h), (226, 222, 214))
    x = gap
    for im in ims:
        sheet.paste(im, (x, h - gap - im.height))
        x += im.width + gap
    sheet.save(CAP / "a-d914-sizes.png")


def shrink() -> None:
    for p in sorted(CAP.glob("*.png")):
        im = Image.open(p)
        if im.mode == "P":
            continue
        q = im.convert("RGB").quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        q.save(p, optimize=True)


if __name__ == "__main__":
    side_by_side()
    shrink()
