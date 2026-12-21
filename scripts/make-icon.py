# 生成桌面端应用图标：desktop/build/icon.ico、icon.png、tray.png
from PIL import Image, ImageDraw
import os

OUT = os.path.join(os.path.dirname(__file__), '..', 'desktop', 'build')
os.makedirs(OUT, exist_ok=True)
S = 1024  # 超采样画布（64 视图的 16 倍）


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_master():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    # 渐变背景
    grad = Image.new('RGBA', (S, S))
    px = grad.load()
    c0, c1 = (0x3b, 0x5b, 0xfd), (0x6d, 0x5e, 0xfc)
    for y in range(S):
        for x in range(0, S, 4):
            t = (x + y) / (2 * S)
            col = lerp(c0, c1, t) + (255,)
            for dx in range(4):
                if x + dx < S:
                    px[x + dx, y] = col
    # 圆角蒙版
    mask = Image.new('L', (S, S), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=255)
    img.paste(grad, (0, 0), mask)

    # 纸飞机（视图 64 坐标）
    k = S / 64.0
    pts = [(14, 31.5), (50, 15), (39.5, 49), (31, 37.5), (24, 43), (26, 33.5)]
    poly = [(x * k, y * k) for x, y in pts]
    d = ImageDraw.Draw(img)
    # 主体
    d.polygon(poly, fill=(255, 255, 255, 255))
    # 折线阴影（深一点的折痕）
    d.line([(26 * k, 33.5 * k), (31 * k, 37.5 * k)], fill=(0x3b, 0x5b, 0xfd, 160), width=int(k * 0.9))
    d.line([(31 * k, 37.5 * k), (39.5 * k, 49 * k)], fill=(0x3b, 0x5b, 0xfd, 110), width=int(k * 0.9))
    return img


master = make_master()
master.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'icon.png'))
master.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, 'icon-256.png'))
master.resize((32, 32), Image.LANCZOS).save(os.path.join(OUT, 'tray.png'))
master.resize((16, 16), Image.LANCZOS).save(os.path.join(OUT, 'tray-16.png'))
ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
master.save(os.path.join(OUT, 'icon.ico'), format='ICO', sizes=ico_sizes)
print('icons written to', OUT)
