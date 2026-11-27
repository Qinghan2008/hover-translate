"""生成扩展图标：圆角方形 + 渐变底 + 白色「译」字。"""
import os
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icons")
os.makedirs(OUT, exist_ok=True)

SIZES = [16, 32, 48, 128]
# 高分辨率绘制再缩小，边缘更干净
SS = 8

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyhbd.ttc",      # 微软雅黑 Bold
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",      # 黑体
    r"C:\Windows\Fonts\Deng.ttf",        # 等线
]


def load_font(size):
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                continue
    return ImageFont.load_default()


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make(size):
    S = size * SS
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # ---- 竖向渐变底
    top = (76, 132, 255)
    bottom = (36, 86, 214)
    grad = Image.new("RGB", (1, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        gd.point((0, y), fill=lerp(top, bottom, y / max(1, S - 1)))
    grad = grad.resize((S, S), Image.BILINEAR)

    # ---- 圆角遮罩
    radius = int(S * 0.245)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=radius, fill=255)

    img.paste(grad, (0, 0), mask)

    # ---- 内高光（顶部一层很淡的白）
    hl = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hl)
    for y in range(int(S * 0.5)):
        alpha = int(30 * (1 - y / (S * 0.5)))
        hd.line([(0, y), (S, y)], fill=(255, 255, 255, alpha))
    hl.putalpha(Image.composite(hl.getchannel("A"), Image.new("L", (S, S), 0), mask))
    img = Image.alpha_composite(img, hl)

    # ---- 「译」字
    font = load_font(int(S * 0.66))
    d = ImageDraw.Draw(img)
    text = "译"
    bbox = d.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (S - tw) / 2 - bbox[0]
    ty = (S - th) / 2 - bbox[1] - S * 0.012

    if size <= 16:
        # 小尺寸下汉字会糊，改画两条简洁的白色横线 + 竖线，像「T」
        pad = S * 0.24
        w = max(2, int(S * 0.115))
        d.rounded_rectangle([pad, S * 0.30, S - pad, S * 0.30 + w], radius=w // 2, fill=(255, 255, 255, 255))
        d.rounded_rectangle([S * 0.5 - w / 2, S * 0.30, S * 0.5 + w / 2, S - pad], radius=w // 2,
                            fill=(255, 255, 255, 255))
    else:
        # 描一层极淡的阴影让字更挺
        d.text((tx + S * 0.008, ty + S * 0.012), text, font=font, fill=(20, 50, 140, 70))
        d.text((tx, ty), text, font=font, fill=(255, 255, 255, 255))

    return img.resize((size, size), Image.LANCZOS)


for s in SIZES:
    path = os.path.join(OUT, f"icon{s}.png")
    make(s).save(path, "PNG", optimize=True)
    print(f"wrote {path}")

print("done")
