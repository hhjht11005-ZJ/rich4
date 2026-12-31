#!/usr/bin/env python3
"""Bundle the modular Taiwan Rich4 game into a zero-dependency standalone HTML file."""

import base64
import io
import json
import re
from pathlib import Path
from PIL import Image

REPO_DIR = Path("/home/antigravity/hhjht11005-ZJ/rich4")
ARTIFACT_HTML = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/5ce51531-ba0b-4e19-9509-0f60066daf98/taiwan-rich4-draft.html"
)
DIST_HTML = REPO_DIR / "dist" / "taiwan-rich4-standalone.html"

JS_ORDER = [
    "js/data/boardData.js",
    "js/data/landmarkCoords.js",
    "js/utils/photoExifMatcher.js",
    "js/data/playersConfig.js",
    "js/data/cardsData.js",
    "js/engine/audioFx.js",
    "js/engine/gameState.js",
    "js/cloud/onlineClient.js",
    "js/render/boardRenderer.js",
    "js/render/uiController.js",
    "js/main.js",
]


def img_to_webp_data_uri(path: Path, quality: int = 84) -> str:
    if path.suffix.lower() == ".webp":
        raw = path.read_bytes()
        b64 = base64.b64encode(raw).decode("ascii")
        return f"data:image/webp;base64,{b64}"
    img = Image.open(path).convert("RGBA")
    buf = io.BytesIO()
    img.save(buf, format="WEBP", quality=quality, method=6)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/webp;base64,{b64}"


def strip_esm(code: str) -> str:
    # Remove single-line and multi-line import statements
    code = re.sub(r"^\s*import\s+[\s\S]*?from\s+['\"][^'\"]+['\"];?\s*$", "", code, flags=re.M)
    # Remove export keywords before declarations
    code = re.sub(r"^\s*export\s+(?=(async\s+function|const|let|var|class|function)\b)", "", code, flags=re.M)
    return code


def main() -> None:
    assets_dir = REPO_DIR / "assets"
    assets_payload = {
        "map": img_to_webp_data_uri(assets_dir / "map_taiwan_hq.webp"),
        "buildings": [
            img_to_webp_data_uri(assets_dir / "buildings" / f"b{i}.png", quality=94)
            for i in range(1, 6)
        ],
        "specialBuildings": {
            name: img_to_webp_data_uri(assets_dir / "buildings" / f"{name}.png", quality=94)
            for name in ("mall", "museum", "park")
        },
        "characters": {
            name: img_to_webp_data_uri(assets_dir / "characters" / f"{name}.png", quality=90)
            for name in ("tudigong", "caishen", "qiongshen", "villain", "dog")
        },
        "vehicles": {
            name: img_to_webp_data_uri(assets_dir / "vehicles" / f"{name}.png", quality=94)
            for name in ("civic", "moto")
        },
    }

    html_src = (REPO_DIR / "index.html").read_text(encoding="utf-8")
    css_src = (REPO_DIR / "css" / "styles.css").read_text(encoding="utf-8")

    # Strip PWA absolute links from standalone single-file HTML (avoids file:// 404/CORS)
    html_src = re.sub(r'\s*<link\s+rel="manifest"[^>]*/>\s*', '\n', html_src)
    html_src = re.sub(r'\s*<link\s+rel="apple-touch-icon"[^>]*/>\s*', '\n', html_src)

    # Replace external CSS link with inline <style>
    html_src = re.sub(
        r'<link\s+rel="stylesheet"\s+href="css/styles\.css"\s*/?>',
        lambda _: f"<style>\n{css_src}\n</style>",
        html_src,
    )

    # Inline avatar src right in HTML so initial paint never triggers missing-file error
    html_src = html_src.replace('src="assets/vehicles/civic.png"', f'src="{assets_payload["vehicles"]["civic"]}"')
    html_src = html_src.replace('src="assets/vehicles/moto.png"', f'src="{assets_payload["vehicles"]["moto"]}"')

    # Concatenate JS in dependency order inside an IIFE
    parts = [
        f"window.__RICH4_ASSETS__ = {json.dumps(assets_payload, separators=(',', ':'))};",
        "(function() {",
        "'use strict';",
    ]
    for rel in JS_ORDER:
        src = (REPO_DIR / rel).read_text(encoding="utf-8")
        parts.append(f"\n// === {rel} ===\n")
        parts.append(strip_esm(src))
    parts.append("\n})();")
    bundle_js = "\n".join(parts)

    # Replace module script tag with inline bundle
    html_out = re.sub(
        r'<script\s+type="module"\s+src="js/main\.js"\s*>\s*</script>',
        lambda _: f"<script>\n{bundle_js}\n</script>",
        html_src,
    )

    DIST_HTML.parent.mkdir(parents=True, exist_ok=True)
    DIST_HTML.write_text(html_out, encoding="utf-8")
    ARTIFACT_HTML.write_text(html_out, encoding="utf-8")

    size_kb = DIST_HTML.stat().st_size / 1024
    print(f"Built standalone HTML: {DIST_HTML} ({size_kb:.1f} KB)")
    print(f"Copied to artifact:    {ARTIFACT_HTML} ({ARTIFACT_HTML.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
