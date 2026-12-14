import os
from PIL import Image, ImageDraw, ImageFont

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_APP_ICON = os.path.join(os.path.dirname(__file__), "app_icon.ico")
OUT_FAVICON = os.path.join(BASE_DIR, "public", "favicon.ico")


def draw_icon(size=512):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    margin = int(size * 0.05)
    radius = int(size * 0.20)
    box = [margin, margin, size - margin, size - margin]

    # Neo-brutalist offset hard shadow
    shadow_offset = int(size * 0.035)
    shadow_box = [
        margin + shadow_offset,
        margin + shadow_offset,
        size - margin + shadow_offset // 2,
        size - margin + shadow_offset // 2,
    ]
    draw.rounded_rectangle(shadow_box, radius=radius, fill=(15, 23, 42, 240))

    # Gradient indigo/slate base via supersampled mask
    grad = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    grad_draw = ImageDraw.Draw(grad)
    for y in range(size):
        t = y / float(size - 1)
        r = int(79 * (1 - t) + 30 * t)
        g = int(70 * (1 - t) + 27 * t)
        b = int(229 * (1 - t) + 75 * t)
        grad_draw.line([(0, y), (size, y)], fill=(r, g, b, 255))

    mask = Image.new("L", (size, size), 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.rounded_rectangle(box, radius=radius, fill=255)
    img.paste(grad, (0, 0), mask)

    # Crisp dark border around rounded card
    border_w = max(4, int(size * 0.025))
    draw.rounded_rectangle(box, radius=radius, outline=(15, 23, 42, 255), width=border_w)

    # Subtle circuit grid lines inside badge
    cx, cy = size // 2, int(size * 0.48)
    arm = int(size * 0.24)
    line_w = max(4, int(size * 0.022))

    # Circuit traces extending to corner nodes
    node_coords = [
        (cx - arm, cy - int(size * 0.19)),
        (cx + arm, cy - int(size * 0.19)),
        (cx - arm, cy + int(size * 0.17)),
        (cx + arm, cy + int(size * 0.17)),
    ]
    for nx, ny in node_coords:
        draw.line([(cx, cy), (nx, ny)], fill=(56, 189, 248, 220), width=line_w)

    # Central STEM robot head / cube emblem
    head_w = int(size * 0.34)
    head_h = int(size * 0.28)
    head_box = [cx - head_w // 2, cy - head_h // 2, cx + head_w // 2, cy + head_h // 2]
    draw.rounded_rectangle(
        head_box,
        radius=int(size * 0.06),
        fill=(248, 250, 252, 255),
        outline=(15, 23, 42, 255),
        width=max(3, int(size * 0.018)),
    )

    # Robot antenna
    ant_y1 = cy - head_h // 2
    ant_y0 = ant_y1 - int(size * 0.08)
    draw.line([(cx, ant_y1), (cx, ant_y0)], fill=(248, 250, 252, 255), width=max(4, int(size * 0.02)))
    ant_r = int(size * 0.032)
    draw.ellipse(
        [cx - ant_r, ant_y0 - ant_r, cx + ant_r, ant_y0 + ant_r],
        fill=(255, 184, 0, 255),
        outline=(15, 23, 42, 255),
        width=max(2, int(size * 0.01)),
    )

    # Glowing robot visor + cyan eyes
    visor_pad_x = int(size * 0.045)
    visor_pad_y = int(size * 0.055)
    visor_box = [
        head_box[0] + visor_pad_x,
        head_box[1] + visor_pad_y,
        head_box[2] - visor_pad_x,
        head_box[3] - visor_pad_y,
    ]
    draw.rounded_rectangle(visor_box, radius=int(size * 0.03), fill=(15, 23, 42, 255))

    eye_r = int(size * 0.028)
    eye_dx = int(size * 0.055)
    eye_y = (visor_box[1] + visor_box[3]) // 2
    for sign in (-1, 1):
        ex = cx + sign * eye_dx
        draw.ellipse([ex - eye_r, eye_y - eye_r, ex + eye_r, eye_y + eye_r], fill=(56, 189, 248, 255))

    # Corner circuit nodes (cyan & amber accents)
    node_r = int(size * 0.036)
    node_colors = [
        (56, 189, 248, 255),
        (255, 184, 0, 255),
        (255, 184, 0, 255),
        (56, 189, 248, 255),
    ]
    for (nx, ny), color in zip(node_coords, node_colors):
        draw.ellipse(
            [nx - node_r, ny - node_r, nx + node_r, ny + node_r],
            fill=color,
            outline=(15, 23, 42, 255),
            width=max(2, int(size * 0.012)),
        )

    # Bottom bold "STEM" pill badge
    pill_w = int(size * 0.44)
    pill_h = int(size * 0.13)
    pill_y = int(size * 0.80)
    pill_box = [cx - pill_w // 2, pill_y - pill_h // 2, cx + pill_w // 2, pill_y + pill_h // 2]
    draw.rounded_rectangle(
        pill_box,
        radius=int(size * 0.04),
        fill=(255, 184, 0, 255),
        outline=(15, 23, 42, 255),
        width=max(2, int(size * 0.014)),
    )

    try:
        font = ImageFont.truetype("arialbd.ttf", int(size * 0.078))
    except Exception:
        font = ImageFont.load_default()

    text = "STEM"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = cx - tw // 2 - bbox[0]
    ty = pill_y - th // 2 - bbox[1]
    draw.text((tx, ty), text, font=font, fill=(15, 23, 42, 255))

    return img


def main():
    os.makedirs(os.path.dirname(OUT_APP_ICON), exist_ok=True)
    os.makedirs(os.path.dirname(OUT_FAVICON), exist_ok=True)
    img = draw_icon(512)
    ico_sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    img.save(OUT_APP_ICON, format="ICO", sizes=ico_sizes)
    img.save(OUT_FAVICON, format="ICO", sizes=[(16, 16), (32, 32), (48, 48)])
    print(f"Saved {OUT_APP_ICON} ({os.path.getsize(OUT_APP_ICON)} bytes)")
    print(f"Saved {OUT_FAVICON} ({os.path.getsize(OUT_FAVICON)} bytes)")


if __name__ == "__main__":
    main()
