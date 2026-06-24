#!/usr/bin/env python3
"""Convert a large source map image into browser-friendly background tiles.

Example:
  python scripts/import-map-background.py "C:\\path\\world.tif"

The output goes to public/map-background by default:
  public/map-background/metadata.json
  public/map-background/z0/<row>/<col>.webp
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
from pathlib import Path

from PIL import Image


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Tile a large map background for the RTS map view.")
    parser.add_argument("source", help="Source image path, such as a high-resolution TIFF.")
    parser.add_argument("--output", default="public/map-background", help="Output directory for metadata and tiles.")
    parser.add_argument("--tile-size", type=int, default=1024, help="Tile size in pixels.")
    parser.add_argument("--format", choices=["webp", "png"], default="webp", help="Browser tile format.")
    parser.add_argument("--quality", type=int, default=86, help="WebP quality, ignored for PNG.")
    parser.add_argument("--keep-existing", action="store_true", help="Do not delete existing output before writing.")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    source = Path(args.source).expanduser().resolve()
    output = Path(args.output).resolve()
    if not source.exists():
        raise SystemExit(f"Source image does not exist: {source}")
    if args.tile_size <= 0:
        raise SystemExit("--tile-size must be greater than 0")

    Image.MAX_IMAGE_PIXELS = None
    with Image.open(source) as image:
        width, height = image.size
        columns = math.ceil(width / args.tile_size)
        rows = math.ceil(height / args.tile_size)

        if output.exists() and not args.keep_existing:
            shutil.rmtree(output)
        tile_root = output / "z0"
        tile_root.mkdir(parents=True, exist_ok=True)

        for row in range(rows):
            row_dir = tile_root / str(row)
            row_dir.mkdir(parents=True, exist_ok=True)
            top = row * args.tile_size
            bottom = min(top + args.tile_size, height)
            for col in range(columns):
                left = col * args.tile_size
                right = min(left + args.tile_size, width)
                tile = image.crop((left, top, right, bottom)).convert("RGB")
                target = row_dir / f"{col}.{args.format}"
                if args.format == "webp":
                    tile.save(target, "WEBP", quality=args.quality, method=6)
                else:
                    tile.save(target, "PNG", optimize=True)

    metadata = {
        "width": width,
        "height": height,
        "tileSize": args.tile_size,
        "columns": columns,
        "rows": rows,
        "format": args.format,
        "basePath": "/map-background",
        "coordinateSystem": "percent",
        "sourceName": source.name,
        "version": 1,
    }
    output.mkdir(parents=True, exist_ok=True)
    (output / "metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print(json.dumps(metadata, indent=2))


if __name__ == "__main__":
    main()
