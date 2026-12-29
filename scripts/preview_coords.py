#!/usr/bin/env python3
"""Render coordinate preview of 36 Taiwan tiles, ON SALE badges, and sample buildings onto the map."""

import math
import re
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

REPO_DIR = Path("/home/antigravity/hhjht11005-ZJ/rich4")
ARTIFACT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/5ce51531-ba0b-4e19-9509-0f60066daf98"
)
BOARD_JS = REPO_DIR / "js" / "data" / "boardData.js"
MAP_PATH = REPO_DIR / "assets" / "map_taiwan.webp"
OUT_PATH = ARTIFACT_DIR / "scratch" / "coord_preview.png"


def parse_tiles(js_text: str) -> list[dict]:
    tiles = []
    # Match each object literal with id, shortName, type, x, y, hx, hy, price
    pat = re.compile(
        r"id:\s*(\d+),\s*name:\s*'([^']+)',\s*shortName:\s*'([^']+)',\s*region:\s*'([^']+)',\s*type:\s*'([^']+)',\s*"
        r"x:\s*(\d+),\s*y:\s*(\d+),\s*hx:\s*(\d+),\s*hy:\s*(\d+),\s*price:\s*(\d+)",
        re.S,
    )
    for m in pat.finditer(js_text):
        tiles.append(
            {
                "id": int(m.group(1)),
                "name": m.group(2),
                "shortName": m.group(3),
                "region": m.group(4),
                "type": m.group(5),
                "x": int(m.group(6)),
                "y": int(m.group(7)),
                "hx": int(m.group(8)),
                "hy": int(m.group(9)),
                "price": int(m.group(10)),
            }
        )
    return tiles


def main() -> None:
    tiles = parse_tiles(BOARD_JS.read_text(encoding="utf-8"))
    print(f"Parsed {len(tiles)} tiles")

    # Distance report
    min_pair = (9999.0, -1, -1)
    for i in range(len(tiles)):
        for j in range(i + 1, len(tiles)):
            d = math.hypot(tiles[i]["x"] - tiles[j]["x"], tiles[i]["y"] - tiles[j]["y"])
            if d < min_pair[0]:
                min_pair = (d, i, j)
            if d < 56:
                print(f"  WARN close tiles: {i}({tiles[i]['shortName']}) <-> {j}({tiles[j]['shortName']}): {d:.1f}px")

    # Neighbor step distances
    step_dists = []
    for i in range(len(tiles)):
        a = tiles[i]
        b = tiles[(i + 1) % len(tiles)]
        d = math.hypot(a["x"] - b["x"], a["y"] - b["y"])
        step_dists.append((i, (i + 1) % len(tiles), d))
    print(f"Min pairwise dist: {min_pair[0]:.1f}px between #{min_pair[1]} and #{min_pair[2]}")
    print(f"Min neighbor dist: {min(step_dists, key=lambda t: t[2])}")
    print(f"Max neighbor dist: {max(step_dists, key=lambda t: t[2])}")

    # Check house vs tile collisions
    for t in tiles:
        if t["type"] != "land":
            continue
        for o in tiles:
            if o["id"] == t["id"]:
                continue
            d = math.hypot(t["hx"] - o["x"], t["hy"] - o["y"])
            if d < 36:
                print(f"  WARN house #{t['id']} near tile #{o['id']}: {d:.1f}px")

    # Render preview
    img = Image.open(MAP_PATH).convert("RGBA")
    draw = ImageDraw.Draw(img)

    # Path loop
    pts = [(t["x"], t["y"]) for t in tiles] + [(tiles[0]["x"], tiles[0]["y"])]
    draw.line(pts, fill=(255, 240, 180, 210), width=7)
    draw.line(pts, fill=(212, 130, 32, 230), width=2)

    # Sample buildings at hx, hy
    b_imgs = [Image.open(REPO_DIR / "assets" / "buildings" / f"b{i}.png").convert("RGBA") for i in range(1, 6)]
    for t in tiles:
        if t["type"] != "land":
            continue
        sp = b_imgs[t["id"] % 5]
        scale = 44 / max(sp.width, sp.height)
        sp_s = sp.resize((max(1, round(sp.width * scale)), max(1, round(sp.height * scale))), Image.Resampling.LANCZOS)
        draw.line([(t["x"], t["y"]), (t["hx"], t["hy"])], fill=(255, 255, 255, 130), width=1)
        img.alpha_composite(sp_s, (t["hx"] - sp_s.width // 2, t["hy"] - sp_s.height + 10))

    # Draw 2.5D elliptical discs
    for t in tiles:
        x, y = t["x"], t["y"]
        rx, ry = 20, 12
        # shadow
        draw.ellipse([x - rx + 3, y - ry + 5, x + rx + 3, y + ry + 5], fill=(20, 30, 40, 140))
        color = (242, 183, 5, 255) if t["type"] == "start" else (
            (56, 161, 105, 255) if t["type"] == "chance" else (
                (49, 130, 206, 255) if t["type"] == "news" else (250, 241, 214, 255)
            )
        )
        draw.ellipse([x - rx, y - ry, x + rx, y + ry], fill=color, outline=(74, 42, 14, 255), width=3)
        draw.text((x - 7, y - 6), str(t["id"]), fill=(30, 20, 10, 255))
        if t["type"] == "land":
            # tiny red ON SALE marker
            draw.rectangle([x + 6, y - 16, x + 28, y - 5], fill=(217, 43, 43, 255), outline=(255, 255, 255, 255))

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    img.convert("RGB").save(OUT_PATH)
    print(f"Saved preview: {OUT_PATH}")


if __name__ == "__main__":
    main()
