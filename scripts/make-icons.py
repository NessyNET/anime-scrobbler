"""Render the extension icons (rounded square + play arrow + sync tick) as PNGs. Stdlib only."""
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "src" / "icons"
SS = 4  # supersampling


def inside_rounded(x, y, r):
    cx = min(max(x, r), 1 - r)
    cy = min(max(y, r), 1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def inside_triangle(x, y, a, b, c):
    def s(p, q, r):
        return (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1])
    d1, d2, d3 = s((x, y), a, b), s((x, y), b, c), s((x, y), c, a)
    neg = d1 < 0 or d2 < 0 or d3 < 0
    pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (neg and pos)


def near_segment(x, y, p, q, w):
    px, py = q[0] - p[0], q[1] - p[1]
    t = max(0, min(1, ((x - p[0]) * px + (y - p[1]) * py) / (px * px + py * py)))
    dx, dy = x - (p[0] + t * px), y - (p[1] + t * py)
    return dx * dx + dy * dy <= w * w


def color_at(x, y):
    if not inside_rounded(x, y, 0.22):
        return None
    top, bottom = (0x5B, 0x8D, 0xF0), (0x2A, 0x5B, 0xC8)
    bg = tuple(int(top[i] + (bottom[i] - top[i]) * y) for i in range(3))
    if inside_triangle(x, y, (0.30, 0.24), (0.30, 0.76), (0.74, 0.50)):
        return (255, 255, 255)
    # small green badge with a tick, bottom-right
    if (x - 0.76) ** 2 + (y - 0.76) ** 2 <= 0.20 ** 2:
        if near_segment(x, y, (0.67, 0.77), (0.735, 0.835), 0.032) or near_segment(x, y, (0.735, 0.835), (0.86, 0.69), 0.032):
            return (255, 255, 255)
        return (0x2E, 0xA8, 0x63)
    if (x - 0.76) ** 2 + (y - 0.76) ** 2 <= 0.235 ** 2:
        return bg  # ring separating badge from arrow
    return bg


def render(size):
    rows = []
    n = size * SS
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(SS):
                for sx in range(SS):
                    c = color_at((px * SS + sx + 0.5) / n, (py * SS + sy + 0.5) / n)
                    if c:
                        acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]; acc[3] += 255
            k = SS * SS
            a = acc[3] // k
            if a:
                row += bytes([acc[0] * 255 // acc[3], acc[1] * 255 // acc[3], acc[2] * 255 // acc[3], a])
            else:
                row += bytes(4)
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        (OUT / f"icon-{size}.png").write_bytes(render(size))
    print("icons written to", OUT)
