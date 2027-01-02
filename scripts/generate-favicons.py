#!/usr/bin/env python3
"""Regenerate the raster favicons for search engines.

Search engines don't support SVG favicons. Their results can be light or dark
and crop favicons to a circle, so the raster icons use the untagged Jigsmith
artifact icon: the mark on an ink frame, with the top-right block always cream
(the 16 px grid in Jigsmith's internal/artifacticon). The frame keeps the four
blocks intact through the circle crop, and the ink and cream blocks stay
visible against both light and dark pages. Scale the grid in whole multiples
so every edge stays sharp. Run with --check to verify the committed files.
"""

import re
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GRID = 16
PNG_SIZES = (32, 48, 96, 144)
ICO_SIZES = (16, 32, 48)

# Jigsmith brand pigments (internal/color/brand.go): ink frame, red top-left
# with the tail, blue bottom-right, yellow bottom-left with the socket, and
# the cream top-right block every artifact icon keeps.
LAYERS = (
    ("#1f2a1c", "M0 0h16v16h-16z"),
    ("#d9432b", "M1 1h8v6h-3v2h1v2h-4v-2h1v-2h-3z"),
    ("#2f6fc4", "M10 5h5v10h-5z"),
    ("#f2b63c", "M1 8h2v1h-1v3h6v-3h-1v-1h2v7h-8z"),
    ("#f6efdc", "M10 1h5v3h-5z"),
)


def path_points(d):
    tokens = re.findall(r"[Mhvz]|-?\d+", d)
    points = []
    x = y = 0
    i = 0
    while i < len(tokens):
        command = tokens[i]
        i += 1
        if command == "M":
            x, y = int(tokens[i]), int(tokens[i + 1])
            i += 2
            points.append((x, y))
        elif command == "h":
            x += int(tokens[i])
            i += 1
            points.append((x, y))
        elif command == "v":
            y += int(tokens[i])
            i += 1
            points.append((x, y))
        elif command != "z":
            raise SystemExit(f"unsupported path command {command!r} in {d}")
    return points


def inside(points, x, y):
    hit = False
    for (x1, y1), (x2, y2) in zip(points, points[1:] + points[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            hit = not hit
    return hit


def parse_pixels():
    pixels = [[(0, 0, 0, 0) for _ in range(GRID)] for _ in range(GRID)]
    for fill, d in LAYERS:
        r, g, b = (int(fill[i : i + 2], 16) for i in (1, 3, 5))
        points = path_points(d)
        for px, py in points:
            if px < 0 or py < 0 or px > GRID or py > GRID:
                raise SystemExit(f"point outside {GRID}px grid: {px},{py}")
        for y in range(GRID):
            for x in range(GRID):
                if inside(points, x + 0.5, y + 0.5):
                    pixels[y][x] = (r, g, b, 255)
    if any(pixel[3] != 255 for row in pixels for pixel in row):
        raise SystemExit("icon grid has uncovered pixels")
    return pixels


def raster(pixels, size):
    scale = size // GRID
    return [
        [pixels[y // scale][x // scale] for x in range(size)]
        for y in range(size)
    ]


def png_bytes(pixels, size):
    scale = size // GRID
    rows = []
    for grid_row in pixels:
        row = b"".join(bytes(pixel) * scale for pixel in grid_row)
        rows.extend([b"\x00" + row] * scale)
    if len(rows) != size:
        raise SystemExit(f"row count {len(rows)} does not match {size}px")

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(b"".join(rows), 9))
        + chunk(b"IEND", b"")
    )


def bmp_icon(pixels, size):
    rgba = raster(pixels, size)
    xor = bytearray()
    for row in reversed(rgba):
        for r, g, b, a in row:
            xor.extend((b, g, r, a))
    row_bytes = ((size + 31) // 32) * 4
    mask = bytearray()
    for row in reversed(rgba):
        bits = bytearray(row_bytes)
        for x, pixel in enumerate(row):
            if pixel[3] == 0:
                bits[x // 8] |= 1 << (7 - x % 8)
        mask.extend(bits)
    header = struct.pack(
        "<IiiHHIIiiII",
        40, size, size * 2, 1, 32, 0, len(xor) + len(mask), 0, 0, 0, 0,
    )
    return header + bytes(xor) + bytes(mask)


def ico_bytes(pixels):
    images = [bmp_icon(pixels, size) for size in ICO_SIZES]
    offset = 6 + 16 * len(ICO_SIZES)
    entries = bytearray()
    for size, image in zip(ICO_SIZES, images):
        entries.extend(struct.pack(
            "<BBBBHHII",
            size if size < 256 else 0,
            size if size < 256 else 0,
            0, 0, 1, 32, len(image), offset,
        ))
        offset += len(image)
    return struct.pack("<HHH", 0, 1, len(ICO_SIZES)) + bytes(entries) + b"".join(images)


def main():
    pixels = parse_pixels()
    outputs = {
        ROOT / "favicon.ico": ico_bytes(pixels),
        **{
            ROOT / "art" / f"jigsmith-favicon-{size}.png": png_bytes(pixels, size)
            for size in PNG_SIZES
        },
    }
    if "--check" in sys.argv:
        stale = [str(path.relative_to(ROOT)) for path, content in outputs.items()
                 if not path.exists() or path.read_bytes() != content]
        if stale:
            raise SystemExit("out of date: " + ", ".join(stale))
        print("favicon assets match the 16px artifact icon grid")
        return
    for path, content in outputs.items():
        path.write_bytes(content)
        print(f"wrote {path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
