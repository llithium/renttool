"""Minimal stdlib reader for .xlsx worksheets (no openpyxl needed)."""

import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def _column(cell_ref: str) -> int:
    letters = re.match(r"[A-Z]+", cell_ref)
    if letters is None:
        raise ValueError(f"Bad cell reference: {cell_ref}")
    index = 0
    for letter in letters.group():
        index = index * 26 + (ord(letter) - 64)
    return index - 1


def _sheet_path(archive: zipfile.ZipFile, sheet: str | None) -> str:
    workbook = ElementTree.fromstring(archive.read("xl/workbook.xml"))
    sheets = list(workbook.iter(f"{NS}sheet"))
    if not sheets:
        raise ValueError("Workbook has no sheets")
    chosen = sheets[0] if sheet is None else next((s for s in sheets if s.get("name") == sheet), None)
    if chosen is None:
        raise ValueError(f"Sheet {sheet!r} not found")
    rel_id = chosen.get(f"{REL_NS}id")
    rels = ElementTree.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    for rel in rels:
        if rel.get("Id") == rel_id:
            target = rel.get("Target", "")
            return target.lstrip("/") if target.startswith("/") else f"xl/{target}"
    raise ValueError(f"Sheet relationship {rel_id} not found")


def sheet_names(path: Path) -> list[str]:
    with zipfile.ZipFile(path) as archive:
        workbook = ElementTree.fromstring(archive.read("xl/workbook.xml"))
        return [s.get("name", "") for s in workbook.iter(f"{NS}sheet")]


def read_rows(path: Path, sheet: str | None = None) -> list[list[str | None]]:
    """Return each row as a dense list of cell text (None for empty cells)."""
    with zipfile.ZipFile(path) as archive:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in archive.namelist():
            for item in ElementTree.fromstring(archive.read("xl/sharedStrings.xml")).iter(f"{NS}si"):
                shared.append("".join(t.text or "" for t in item.iter(f"{NS}t")))
        root = ElementTree.fromstring(archive.read(_sheet_path(archive, sheet)))
        rows: list[list[str | None]] = []
        for row in root.iter(f"{NS}row"):
            cells: dict[int, str] = {}
            for cell in row.iter(f"{NS}c"):
                kind = cell.get("t")
                if kind == "inlineStr":
                    text = "".join(t.text or "" for t in cell.iter(f"{NS}t"))
                else:
                    value = cell.find(f"{NS}v")
                    if value is None or value.text is None:
                        continue
                    text = shared[int(value.text)] if kind == "s" else value.text
                cells[_column(cell.get("r", "A1"))] = text
            width = max(cells) + 1 if cells else 0
            rows.append([cells.get(index) for index in range(width)])
        return rows
