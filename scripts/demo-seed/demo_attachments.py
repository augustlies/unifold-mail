"""Tiny fake attachments for the judge demo, generated with the standard library.

Each generator returns (content_type, bytes). Nothing here reads the disk or the network.
"""
from __future__ import annotations

import struct
import zlib

CSV_ROWS = [
    ("name", "team", "diet", "van_seat"),
    ("Alex Rivera", "Platform", "none", "A1"),
    ("Priya Natarajan", "Platform", "vegetarian", "A2"),
    ("Jordan Lee", "Product", "none", "A3"),
    ("Omar Haddad", "Platform", "nut allergy", "A4"),
    ("Mina Park", "Platform", "vegetarian", "B1"),
    ("Dana Whitfield", "People Ops", "none", "B2"),
]


def make_pdf(title: str, lines: list[str]) -> bytes:
    """Return a valid one-page PDF with a title and a few lines of text."""
    def esc(text: str) -> str:
        return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    content = ["BT", "/F1 18 Tf", "72 720 Td", f"({esc(title)}) Tj", "/F1 11 Tf"]
    for line in lines:
        content += ["0 -20 Td", f"({esc(line)}) Tj"]
    content.append("ET")
    stream = "\n".join(content).encode("latin-1", "replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode() + b"0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


def make_csv(rows: list[tuple[str, ...]]) -> bytes:
    return "".join(",".join(row) + "\r\n" for row in rows).encode("utf-8")


def make_png(width: int = 96, height: int = 64) -> bytes:
    """Return a small RGB PNG: a sky gradient over a green hill."""
    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    rows = bytearray()
    for y in range(height):
        rows.append(0)  # filter type: none
        for x in range(width):
            if y > height * 0.62 + 6 * ((x // 8) % 3):
                pixel = (46, 125 + (y % 9), 50)
            else:
                pixel = (70 + y, 130 + y, 235 - y // 2)
            rows += bytes(pixel)
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")


def build_attachment(kind: str, filename: str) -> tuple[str, bytes]:
    """Return (content_type, data) for one fixture attachment entry."""
    if kind == "pdf":
        return "application/pdf", make_pdf(
            "Renewal quote 2025 (fictional)",
            ["Example Hosting Co. for Acme Example", "Term: 12 months", "Capacity: unchanged",
             "Price change: +4%", "Storage rate held if signed before the 20th", f"File: {filename}"])
    if kind == "csv":
        return "text/csv", make_csv(CSV_ROWS)
    if kind == "png":
        return "image/png", make_png()
    raise ValueError(f"unknown attachment kind {kind!r}")
