#!/usr/bin/env python3
"""Slice and cut out transparent sprites from generated 1998 Rich4 sheets."""

from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ARTIFACT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/5ce51531-ba0b-4e19-9509-0f60066daf98"
)
REPO_DIR = Path("/home/antigravity/hhjht11005-ZJ/rich4")
ASSETS_DIR = REPO_DIR / "assets"
SCRATCH_DIR = ARTIFACT_DIR / "scratch"

SRC_MAP = ARTIFACT_DIR / "taiwan_map_bg_1798528096840.jpg"
SRC_BUILDINGS = ARTIFACT_DIR / "buildings_5stage_1798528088529.jpg"
SRC_CHARACTERS = ARTIFACT_DIR / "characters_5sheet_1798528089398.jpg"
SRC_VEHICLES = ARTIFACT_DIR / "rich4_drivers_2sheet_1798611633297.jpg"
SRC_SPECIAL_BUILDINGS = ARTIFACT_DIR / "rich4_special_buildings_4sheet_1798614396537.jpg"


def remove_white_bg(img: Image.Image) -> Image.Image:
    """Edge-connected BFS flood fill + 2px soft fringe cleanup."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    visited = bytearray(w * h)
    is_bg = bytearray(w * h)
    q = deque()

    def is_white_bg(r: int, g: int, b: int) -> bool:
        mx = max(r, g, b)
        mn = min(r, g, b)
        return r >= 230 and g >= 230 and b >= 230 and (mx - mn) <= 26

    # Seed from all 4 borders
    for x in range(w):
        for y in (0, h - 1):
            idx = y * w + x
            if not visited[idx]:
                r, g, b, _ = px[x, y]
                if is_white_bg(r, g, b):
                    visited[idx] = 1
                    is_bg[idx] = 1
                    q.append((x, y))
    for y in range(1, h - 1):
        for x in (0, w - 1):
            idx = y * w + x
            if not visited[idx]:
                r, g, b, _ = px[x, y]
                if is_white_bg(r, g, b):
                    visited[idx] = 1
                    is_bg[idx] = 1
                    q.append((x, y))

    # Flood fill 4-connected
    while q:
        x, y = q.popleft()
        if x > 0:
            ni = y * w + (x - 1)
            if not visited[ni]:
                visited[ni] = 1
                r, g, b, _ = px[x - 1, y]
                if is_white_bg(r, g, b):
                    is_bg[ni] = 1
                    q.append((x - 1, y))
        if x + 1 < w:
            ni = y * w + (x + 1)
            if not visited[ni]:
                visited[ni] = 1
                r, g, b, _ = px[x + 1, y]
                if is_white_bg(r, g, b):
                    is_bg[ni] = 1
                    q.append((x + 1, y))
        if y > 0:
            ni = (y - 1) * w + x
            if not visited[ni]:
                visited[ni] = 1
                r, g, b, _ = px[x, y - 1]
                if is_white_bg(r, g, b):
                    is_bg[ni] = 1
                    q.append((x, y - 1))
        if y + 1 < h:
            ni = (y + 1) * w + x
            if not visited[ni]:
                visited[ni] = 1
                r, g, b, _ = px[x, y + 1]
                if is_white_bg(r, g, b):
                    is_bg[ni] = 1
                    q.append((x, y + 1))

    # Apply transparency to background
    for y in range(h):
        row = y * w
        for x in range(w):
            if is_bg[row + x]:
                r, g, b, _ = px[x, y]
                px[x, y] = (r, g, b, 0)

    # 2-pass soft fringe cleanup for anti-aliased white halos
    for pass_num in range(2):
        updates = []
        alpha_thresh = 0 if pass_num == 0 else 180
        for y in range(1, h - 1):
            for x in range(1, w - 1):
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                # Check if adjacent to transparent pixel
                adj_bg = False
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    if px[x + dx, y + dy][3] <= alpha_thresh:
                        adj_bg = True
                        break
                if not adj_bg:
                    continue
                lum = 0.299 * r + 0.587 * g + 0.114 * b
                chroma = max(r, g, b) - min(r, g, b)
                if lum > 215 and chroma < 28:
                    # Fade alpha based on brightness
                    t = min(1.0, max(0.0, (252 - lum) / 37.0))
                    new_a = int(a * (t ** 1.4))
                    updates.append((x, y, (r, g, b, new_a)))
                elif pass_num == 0 and lum > 195 and chroma < 20:
                    new_a = int(a * 0.65)
                    updates.append((x, y, (r, g, b, new_a)))
        for x, y, val in updates:
            px[x, y] = val

    return rgba


def find_horizontal_segments(rgba: Image.Image, expected: int) -> list[tuple[int, int]]:
    """Split horizontally into `expected` sprites via column alpha projection."""
    w, h = rgba.size
    px = rgba.load()
    col_counts = [0] * w
    for x in range(w):
        cnt = 0
        for y in range(h):
            if px[x, y][3] > 25:
                cnt += 1
        col_counts[x] = cnt

    # Raw active runs (ignoring tiny dust columns <= 1px)
    runs = []
    in_run = False
    start = 0
    for x, cnt in enumerate(col_counts):
        active = cnt > 2
        if active and not in_run:
            in_run = True
            start = x
        elif not active and in_run:
            in_run = False
            runs.append([start, x - 1])
    if in_run:
        runs.append([start, w - 1])

    # Merge tiny gaps (< 10px)
    merged = []
    for r in runs:
        if merged and r[0] - merged[-1][1] < 10:
            merged[-1][1] = r[1]
        else:
            merged.append(r)

    # Filter tiny specks (width < 12px)
    merged = [r for r in merged if (r[1] - r[0]) >= 12]

    if len(merged) == expected:
        return [(s, e + 1) for s, e in merged]

    # Fallback: pick expected-1 lowest valley minima across equal bands
    print(f"  [fallback valley split] found {len(merged)} runs, expected {expected}")
    splits = [0]
    for i in range(1, expected):
        center = int(w * i / expected)
        lo = max(splits[-1] + 10, center - w // (expected * 3))
        hi = min(w - 10, center + w // (expected * 3))
        best_x = min(range(lo, hi), key=lambda x: col_counts[x])
        splits.append(best_x)
    splits.append(w)
    return [(splits[i], splits[i + 1]) for i in range(expected)]


def crop_and_resize(
    sheet_rgba: Image.Image,
    x0: int,
    x1: int,
    max_w: int | None = None,
    max_h: int | None = None,
    pad: int = 4,
) -> Image.Image:
    sub = sheet_rgba.crop((x0, 0, x1, sheet_rgba.height))
    # Clear very faint noise alpha <= 16 before bbox
    px = sub.load()
    sw, sh = sub.size
    min_x, min_y, max_x, max_y = sw, sh, -1, -1
    for y in range(sh):
        for x in range(sw):
            if px[x, y][3] > 20:
                if x < min_x:
                    min_x = x
                if y < min_y:
                    min_y = y
                if x > max_x:
                    max_x = x
                if y > max_y:
                    max_y = y
    if max_x < 0:
        raise ValueError(f"Empty sprite slice [{x0}:{x1}]")

    cropped = sub.crop((min_x, min_y, max_x + 1, max_y + 1))
    cw, ch = cropped.size
    scale = 1.0
    if max_w is not None:
        scale = min(scale, max_w / cw)
    if max_h is not None:
        scale = min(scale, max_h / ch)
    nw = max(1, round(cw * scale))
    nh = max(1, round(ch * scale))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)

    out = Image.new("RGBA", (nw + pad * 2, nh + pad * 2), (0, 0, 0, 0))
    out.alpha_composite(resized, (pad, pad))
    return out


def make_grid_overlay(map_img: Image.Image, out_path: Path) -> None:
    overlay = map_img.convert("RGBA")
    draw = ImageDraw.Draw(overlay)
    w, h = overlay.size
    for x in range(0, w + 1, 50):
        major = x % 100 == 0
        color = (255, 255, 0, 150) if major else (255, 255, 255, 65)
        draw.line([(x, 0), (x, h)], fill=color, width=2 if major else 1)
        if major and x < w:
            draw.rectangle([x + 2, 2, x + 46, 18], fill=(0, 0, 0, 170))
            draw.text((x + 5, 4), str(x), fill=(255, 240, 100, 255))
            draw.rectangle([x + 2, h - 20, x + 46, h - 2], fill=(0, 0, 0, 170))
            draw.text((x + 5, h - 18), str(x), fill=(255, 240, 100, 255))
    for y in range(0, h + 1, 50):
        major = y % 100 == 0
        color = (255, 255, 0, 150) if major else (255, 255, 255, 65)
        draw.line([(0, y), (w, y)], fill=color, width=2 if major else 1)
        if major and y < h:
            draw.rectangle([2, y + 2, 42, y + 18], fill=(0, 0, 0, 170))
            draw.text((5, y + 4), str(y), fill=(255, 240, 100, 255))
            draw.rectangle([w - 44, y + 2, w - 2, y + 18], fill=(0, 0, 0, 170))
            draw.text((w - 40, y + 4), str(y), fill=(255, 240, 100, 255))
    overlay.convert("RGB").save(out_path, quality=90)


def main() -> None:
    (ASSETS_DIR / "buildings").mkdir(parents=True, exist_ok=True)
    (ASSETS_DIR / "characters").mkdir(parents=True, exist_ok=True)
    (ASSETS_DIR / "vehicles").mkdir(parents=True, exist_ok=True)
    SCRATCH_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Process map background (sharpness + subtle contrast/color clarity pass)
    print("Processing Taiwan map background...")
    map_src = Image.open(SRC_MAP).convert("RGB")
    map_1600 = map_src.resize((1600, 900), Image.Resampling.LANCZOS)
    map_1600 = map_1600.filter(ImageFilter.UnsharpMask(radius=1.2, percent=115, threshold=2))
    map_1600 = ImageEnhance.Contrast(map_1600).enhance(1.06)
    map_1600 = ImageEnhance.Color(map_1600).enhance(1.04)
    map_1600.save(ASSETS_DIR / "map_taiwan.webp", format="WEBP", quality=94, method=6)
    map_1600.save(ASSETS_DIR / "map_taiwan_hq.webp", format="WEBP", quality=91, method=6)
    make_grid_overlay(map_1600, SCRATCH_DIR / "map_grid.png")
    print(f"  map_taiwan.webp: {(ASSETS_DIR / 'map_taiwan.webp').stat().st_size // 1024} KB")
    print(f"  map_taiwan_hq.webp: {(ASSETS_DIR / 'map_taiwan_hq.webp').stat().st_size // 1024} KB")

    def sharpen_rgba_rgb(rgba_img: Image.Image) -> Image.Image:
        r, g, b, a = rgba_img.split()
        rgb = Image.merge("RGB", (r, g, b)).filter(
            ImageFilter.UnsharpMask(radius=0.8, percent=80, threshold=2)
        )
        r2, g2, b2 = rgb.split()
        return Image.merge("RGBA", (r2, g2, b2, a))

    cutouts: list[tuple[str, Image.Image]] = []

    # 2. Buildings (5)
    print("Processing 5-stage buildings sheet...")
    b_rgba = remove_white_bg(Image.open(SRC_BUILDINGS))
    b_segs = find_horizontal_segments(b_rgba, 5)
    print("  segments:", b_segs)
    for i, (x0, x1) in enumerate(b_segs, start=1):
        sp = sharpen_rgba_rgb(crop_and_resize(b_rgba, x0, x1, max_h=220, pad=4))
        out = ASSETS_DIR / "buildings" / f"b{i}.png"
        sp.save(out, optimize=True)
        cutouts.append((f"b{i} ({sp.size[0]}x{sp.size[1]})", sp))
        print(f"  saved {out.name}: {sp.size}, {out.stat().st_size // 1024} KB")

    # 3. Characters (5)
    print("Processing 5-character sheet...")
    c_names = ["tudigong", "caishen", "qiongshen", "villain", "dog"]
    c_rgba = remove_white_bg(Image.open(SRC_CHARACTERS))
    c_segs = find_horizontal_segments(c_rgba, 5)
    print("  segments:", c_segs)
    for name, (x0, x1) in zip(c_names, c_segs):
        sp = crop_and_resize(c_rgba, x0, x1, max_h=240, pad=4)
        out = ASSETS_DIR / "characters" / f"{name}.png"
        sp.save(out, optimize=True)
        cutouts.append((f"{name} ({sp.size[0]}x{sp.size[1]})", sp))
        print(f"  saved {out.name}: {sp.size}, {out.stat().st_size // 1024} KB")

    # 4. Vehicles (2)
    print("Processing 2-vehicle sheet...")
    v_names = ["civic", "moto"]
    v_rgba = remove_white_bg(Image.open(SRC_VEHICLES))
    v_segs = find_horizontal_segments(v_rgba, 2)
    print("  segments:", v_segs)
    for name, (x0, x1) in zip(v_names, v_segs):
        sp = sharpen_rgba_rgb(crop_and_resize(v_rgba, x0, x1, max_w=240, max_h=240, pad=4))
        out = ASSETS_DIR / "vehicles" / f"{name}.png"
        sp.save(out, optimize=True)
        cutouts.append((f"{name} ({sp.size[0]}x{sp.size[1]})", sp))
        print(f"  saved {out.name}: {sp.size}, {out.stat().st_size // 1024} KB")

    # 5. Special & Grand Buildings (4)
    def remove_enclosed_white_pockets(rgba: Image.Image, max_y_frac: float = 0.78, min_area: int = 8) -> Image.Image:
        """Clear trapped near-pure-white sky pockets inside Ferris wheel / archways / pennants."""
        out_img = rgba.copy()
        w, h = out_img.size
        px = out_img.load()
        visited = bytearray(w * h)
        y_limit = int(h * max_y_frac)

        def is_sky_white(r: int, g: int, b: int, a: int) -> bool:
            if a == 0:
                return False
            mx = max(r, g, b)
            mn = min(r, g, b)
            return r >= 242 and g >= 242 and b >= 242 and (mx - mn) <= 10

        cleared_total = 0
        for sy in range(y_limit):
            for sx in range(w):
                idx = sy * w + sx
                if visited[idx]:
                    continue
                r, g, b, a = px[sx, sy]
                if not is_sky_white(r, g, b, a):
                    visited[idx] = 1
                    continue
                comp = []
                q = deque([(sx, sy)])
                visited[idx] = 1
                touches_below_limit = False
                while q:
                    x, y = q.popleft()
                    comp.append((x, y))
                    if y >= y_limit:
                        touches_below_limit = True
                    for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < w and 0 <= ny < h:
                            ni = ny * w + nx
                            if not visited[ni]:
                                nr, ng, nb, na = px[nx, ny]
                                if is_sky_white(nr, ng, nb, na):
                                    visited[ni] = 1
                                    q.append((nx, ny))
                if not touches_below_limit and len(comp) >= min_area:
                    for cx, cy in comp:
                        cr, cg, cb, _ = px[cx, cy]
                        px[cx, cy] = (cr, cg, cb, 0)
                    cleared_total += len(comp)

        if cleared_total:
            # 1-pass soft fringe fade next to newly cleared pockets
            updates = []
            for y in range(1, y_limit):
                for x in range(1, w - 1):
                    r, g, b, a = px[x, y]
                    if a == 0:
                        continue
                    lum = 0.299 * r + 0.587 * g + 0.114 * b
                    chroma = max(r, g, b) - min(r, g, b)
                    if lum > 220 and chroma < 22:
                        if any(px[x + dx, y + dy][3] == 0 for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1))):
                            t = min(1.0, max(0.0, (252 - lum) / 32.0))
                            updates.append((x, y, (r, g, b, int(a * (t ** 1.3)))))
            for x, y, val in updates:
                px[x, y] = val
            print(f"    cleared {cleared_total} trapped sky-white px")
        return out_img

    print("Processing 4 special buildings sheet...")
    sb_specs = [("factory", 220), ("mall", 240), ("museum", 240), ("park", 250)]
    sb_rgba = remove_white_bg(Image.open(SRC_SPECIAL_BUILDINGS))
    sb_segs = find_horizontal_segments(sb_rgba, 4)
    print("  segments:", sb_segs)
    for (name, mh), (x0, x1) in zip(sb_specs, sb_segs):
        sp = crop_and_resize(sb_rgba, x0, x1, max_h=mh, pad=4)
        if name == "park":
            sp = remove_enclosed_white_pockets(sp, max_y_frac=0.72, min_area=6)
        elif name in ("factory", "mall", "museum"):
            sp = remove_enclosed_white_pockets(sp, max_y_frac=0.45, min_area=10)
        sp = sharpen_rgba_rgb(sp)
        out = ASSETS_DIR / "buildings" / f"{name}.png"
        sp.save(out, optimize=True)
        cutouts.append((f"{name} ({sp.size[0]}x{sp.size[1]})", sp))
        print(f"  saved {out.name}: {sp.size}, {out.stat().st_size // 1024} KB")

    # 6. Cutout verification sheet on green #4EA84C canvas (4 tidy non-overlapping rows)
    canvas = Image.new("RGBA", (1280, 1060), (78, 168, 76, 255))
    draw = ImageDraw.Draw(canvas)
    draw.text((20, 12), "Cut-out Sprite Verification Sheet (on #4EA84C meadow green)", fill=(255, 255, 255, 255))

    # Row 1: buildings (5)
    for i, (label, sp) in enumerate(cutouts[:5]):
        cx = 130 + i * 245
        cy = 250 - sp.height
        canvas.alpha_composite(sp, (cx - sp.width // 2, cy))
        draw.text((cx - 50, 258), label, fill=(255, 255, 200, 255))

    # Row 2: characters (5)
    for i, (label, sp) in enumerate(cutouts[5:10]):
        cx = 130 + i * 245
        cy = 520 - sp.height
        canvas.alpha_composite(sp, (cx - sp.width // 2, cy))
        draw.text((cx - 60, 528), label, fill=(255, 255, 200, 255))

    # Row 3: vehicles (2)
    for i, (label, sp) in enumerate(cutouts[10:12]):
        cx = 360 + i * 440
        cy = 775 - sp.height
        canvas.alpha_composite(sp, (cx - sp.width // 2, cy))
        draw.text((cx - 55, 782), label, fill=(255, 255, 200, 255))

    # Row 4: special buildings (4)
    for i, (label, sp) in enumerate(cutouts[12:16]):
        cx = 175 + i * 310
        cy = 1025 - sp.height
        canvas.alpha_composite(sp, (cx - sp.width // 2, cy))
        draw.text((cx - 60, 1032), label, fill=(255, 255, 200, 255))

    canvas.convert("RGB").save(SCRATCH_DIR / "cutout_check.png")
    print(f"Saved cutout check sheet: {SCRATCH_DIR / 'cutout_check.png'}")


if __name__ == "__main__":
    main()
