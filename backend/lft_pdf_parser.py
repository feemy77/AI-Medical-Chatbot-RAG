"""Extract explicitly labelled IDC-style digital LFT tables without inference.

This module does not log report contents or persist uploaded documents.
"""
from __future__ import annotations

import math
import re
from pathlib import Path
from typing import BinaryIO

import pdfplumber
from pydantic import BaseModel, ConfigDict, Field


class LabBiomarkerReading(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False, strict=True)
    canonical_name: str
    raw_test_name: str
    current_value: float | None
    previous_value: float | None = None
    unit: str | None = None
    reference_range: str | None = None
    needs_verification: bool = False
    reason: str | None = None


class LftExtractionResult(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False, strict=True)
    report_date: str | None = None
    readings: list[LabBiomarkerReading]
    unmapped_rows: list[dict] = Field(default_factory=list)
    requires_ocr_fallback: bool = False


def _normalized(value: str) -> str:
    return ' '.join(re.sub(r'[^a-z0-9]+', ' ', value.lower()).split())


ALIASES = {
    'total_bilirubin': ('total bilirubin', 'bilirubin total'),
    'alt_sgpt': ('s g p t alt', 'sgpt alt', 'alt sgpt', 'alt', 'sgpt', 's g p t'),
    'ast_sgot': ('s g o t ast', 'sgot ast', 'ast sgot', 'ast', 'sgot', 's g o t'),
    'alkaline_phosphatase': ('alkaline phosphatase', 'alp'),
    'gamma_gt': ('gamma gt', 'gamma g t', 'ggt', 'g g t'),
    'total_protein': ('total protein',),
    'albumin': ('albumin',),
    'globulin': ('globulin',),
    'ag_ratio': ('a g ratio', 'ag ratio', 'albumin globulin ratio'),
}
LABELS = {_normalized(label): name for name, aliases in ALIASES.items() for label in aliases}
NUMBER = re.compile(r'^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$')
DATE = re.compile(r'\b\d{1,2}[-/](?:[A-Za-z]{3,9}|\d{1,2})[-/]\d{2,4}\b')


def _cell(row: list, idx: int | None) -> str:
    if idx is None or idx >= len(row) or row[idx] is None:
        return ''
    return ' '.join(str(row[idx]).split())


def _number(cell: str) -> float | None:
    if not NUMBER.fullmatch(cell):
        return None
    value = float(cell)
    return value if math.isfinite(value) else None


def _columns(row: list) -> dict[str, int] | None:
    candidates = {'label': [], 'current': [], 'previous': [], 'reference': [], 'unit': []}
    for index, value in enumerate(row):
        s = _normalized(str(value or ''))
        if not s:
            continue
        if re.search(r'\b(?:last|previous|prior|old)\b', s) and re.search(r'\bresults?\b', s):
            candidates['previous'].append(index)
        elif re.search(r'\b(?:current|latest)\b', s) or re.search(r'\bresults?\b', s):
            candidates['current'].append(index)
        elif re.search(r'\b(?:reference|normal)\b', s) and re.search(r'\b(?:ranges?|limits?|values?)\b', s):
            candidates['reference'].append(index)
        elif s in ('unit', 'units'):
            candidates['unit'].append(index)
        elif s in ('test', 'tests', 'test name', 'test description', 'investigation', 'investigations', 'parameter', 'parameters', 'analyte', 'analytes'):
            candidates['label'].append(index)
    # A duplicate or missing result header is ambiguous; never guess a column.
    if len(candidates['current']) != 1 or any(len(candidates[key]) > 1 for key in candidates):
        return None
    # Accept a blank first header only when the result column is separate;
    # rows still require an exact known biomarker label in that column.
    if not candidates['label'] and row and not _cell(row, 0) and candidates['current'][0] != 0:
        candidates['label'].append(0)
    if len(candidates['label']) != 1:
        return None
    return {key: indexes[0] for key, indexes in candidates.items() if indexes}


def _date_from_header(rows: list[list], header_index: int, column: int, label_column: int) -> str | None:
    for offset, row in enumerate(rows[header_index:header_index + 2]):
        if offset and LABELS.get(_normalized(_cell(row, label_column))):
            break
        match = DATE.search(_cell(row, column))
        if match:
            return match.group()
    return None


def _read_table(rows: list[list]) -> tuple[list[LabBiomarkerReading], list[dict], str | None]:
    readings, unmapped = [], []
    columns = None
    report_date = None
    for index, row in enumerate(rows):
        if not isinstance(row, (list, tuple)):
            continue
        header = _columns(row)
        if header is not None:
            columns = header
            report_date = report_date or _date_from_header(rows, index, columns['current'], columns['label'])
            continue
        if columns is None:
            continue
        label = _cell(row, columns['label'])
        if not label:
            continue
        canonical = LABELS.get(_normalized(label))
        if canonical is None:
            unmapped.append({'raw_test_name': label, 'cells': [_cell(row, i) for i in range(len(row))]})
            continue
        current_cell = _cell(row, columns['current'])
        previous_cell = _cell(row, columns.get('previous'))
        current_value = _number(current_cell)
        previous_value = _number(previous_cell) if previous_cell else None
        reasons = []
        if current_value is None:
            reasons.append('Current result is missing or not an unambiguous number.')
        if previous_cell and previous_value is None:
            reasons.append('Previous result is not an unambiguous number.')
        readings.append(LabBiomarkerReading(
            canonical_name=canonical, raw_test_name=label, current_value=current_value,
            previous_value=previous_value, unit=_cell(row, columns.get('unit')) or None,
            reference_range=_cell(row, columns.get('reference')) or None,
            needs_verification=bool(reasons), reason=' '.join(reasons) or None,
        ))
    return readings, unmapped, report_date


def extract_lft_pdf(source: str | Path | BinaryIO) -> LftExtractionResult:
    """Parse labelled tables from a PDF path or binary stream. Never performs OCR."""
    readings, unmapped = [], []
    dates = set()
    requires_ocr = False
    with pdfplumber.open(source) as pdf:
        if len(pdf.pages) > 20:
            raise ValueError('PDF exceeds the 20-page limit.')
        if not pdf.pages:
            requires_ocr = True
        for page in pdf.pages:
            text = page.extract_text() or ''
            tables = page.extract_tables() or []
            if not text.strip() or not any(table and any(row for row in table) for table in tables):
                requires_ocr = True
                continue
            for table in tables:
                found, unknown, date = _read_table(table or [])
                readings.extend(found)
                unmapped.extend(unknown)
                if date:
                    dates.add(date)
        if len(dates) > 1:
            requires_ocr = True
        if not readings:
            requires_ocr = True
    return LftExtractionResult(report_date=next(iter(dates)) if len(dates) == 1 else None, readings=readings, unmapped_rows=unmapped, requires_ocr_fallback=requires_ocr)
