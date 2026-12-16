"""Conservative, extensible extraction of explicitly printed LFT rows."""
import math
import re
from typing import Optional
from pydantic import BaseModel, ConfigDict, Field

class LabMarker(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    marker_name: str
    raw_label: str
    value: Optional[float] = None
    unit: Optional[str] = None
    reference_range: Optional[str] = None
    is_clear: bool = False
    needs_user_confirmation: bool = True
    review_reasons: list[str] = Field(default_factory=list)
    source_excerpt: Optional[str] = None
    previous_value: Optional[float] = None
    crop_id: Optional[str] = None

# Ordered longest labels first. Extend this registry for additional panels.
MARKERS = [
 ('Total Bilirubin', r'(?:total\s+bilirubin|bilirubin\s*[,\-]?\s*total)', {'mg/dl','umol/l','µmol/l'}, 100),
 ('Direct Bilirubin', r'(?:direct\s+bilirubin|bilirubin\s*[,\-]?\s*direct)', {'mg/dl','umol/l','µmol/l'}, 100),
 ('ALT', r'(?:alanine\s+(?:amino)?transferase|s\.?g\.?p\.?t\.?\s*\(alt\)|alt\s*[/\(]\s*sgpt\)?|sgpt\s*[/\(]\s*alt\)?|alt|sgpt)', {'u/l','iu/l'}, 10000),
 ('AST', r'(?:aspartate\s+(?:amino)?transferase|s\.?g\.?o\.?t\.?\s*\(ast\)|ast\s*[/\(]\s*sgot\)?|sgot\s*[/\(]\s*ast\)?|ast|sgot)', {'u/l','iu/l'}, 10000),
 ('GGT', r'(?:gamma[ -]?glutamyl\s+transferase|gamma\s*gt|ggt)', {'u/l','iu/l'}, 10000),
 ('Alkaline Phosphatase', r'(?:alkaline\s+phosphatase|alp)', {'u/l','iu/l'}, 10000),
 ('Total Protein', r'(?:total\s+protein)', {'g/dl','g/l'}, 100),
 ('Albumin', r'(?:albumin)', {'g/dl','g/l'}, 100),
 ('Globulin', r'(?:globulin)', {'g/dl','g/l'}, 100),
 ('A/G Ratio', r'(?:a\s*/\s*g\s+ratio)', set(), 100),
]
NUMBER = r'(?:\d+(?:\.\d+)?|\.\d+)'
ROW = re.compile(r'^\s*(?P<value>'+NUMBER+r')(?![\d.,])\s*(?P<unit>mg/dl|g/dl|g/l|(?:i?u|µmol|umol)/l)\s+(?:range\s*:?[ \t]*)?(?P<range>(?:<|>|≤|≥)\s*'+NUMBER+r'|'+NUMBER+r'\s*[-–]\s*'+NUMBER+r')\s*$', re.I)
TWO_RESULTS = re.compile(r'^\s*(?P<first>'+NUMBER+r')\s+(?P<second>'+NUMBER+r')\s+(?P<unit>mg/dl|(?:i?u|µmol|umol)/l)\s+(?:range\s*:?[ \t]*)?(?P<range>(?:<|>|≤|≥)\s*'+NUMBER+r'|'+NUMBER+r'\s*[-–]\s*'+NUMBER+r')\s*$', re.I)
TWO_RESULTS_RANGE_UNIT = re.compile(r'^\s*(?P<first>'+NUMBER+r')\s+(?P<second>'+NUMBER+r')\s+(?P<range>(?:<|>|≤|≥)\s*'+NUMBER+r'|'+NUMBER+r'\s*[-–]\s*'+NUMBER+r')\s+(?P<unit>mg/dl|g/dl|g/l|(?:i?u|µmol|umol)/l)\s*$', re.I)

def extract_markers(text: str) -> list[LabMarker]:
    results = []
    result_order = None
    for line in text.splitlines():
        # Only distinguish current from previous when explicit column headings
        # establish their order. Never assume that the leftmost number is current.
        current = re.search(r'\b(?:current|latest)\b', line, re.I)
        if not current:
            current = re.search(r'(?<!last )(?<!previous )(?<!prior )(?<!old )\bresults?\b', line, re.I)
        previous = re.search(r'\b(?:last|previous|prior|old)\b', line, re.I)
        if current and previous:
            result_order = 'first' if current.start() < previous.start() else 'second'
            continue
        if re.match(r'^\s*(?:File|Page)\s+\d+\s*:', line, re.I):
            result_order = None
        for name, pattern, units, ceiling in MARKERS:
            match = re.match(r'^\s*(?P<label>'+pattern+r')\s*[:\-]?\s+', line, re.I)
            if not match: continue
            raw_label = match.group('label')
            row = ROW.fullmatch(line[match.end():].strip())
            two_results = TWO_RESULTS.fullmatch(line[match.end():].strip()) or TWO_RESULTS_RANGE_UNIT.fullmatch(line[match.end():].strip())
            if not row and two_results and result_order:
                row = two_results
            reasons = []
            value = unit = ref = None
            if row:
                try:
                    value = float(row.group(result_order if row.re in (TWO_RESULTS, TWO_RESULTS_RANGE_UNIT) else 'value'))
                    if not math.isfinite(value): value = None
                except ValueError: value = None
                unit, ref = row.group('unit'), row.group('range')
                if unit.lower() not in units: reasons.append('Unexpected unit for this marker.')
                if value is not None and value > ceiling: reasons.append('Extreme value: check against the original report.')
                if value is not None and len(row.group(result_order if row.re in (TWO_RESULTS, TWO_RESULTS_RANGE_UNIT) else 'value').split('.')[0]) >= 4:
                    reasons.append('Long OCR number may contain merged symbols; verify every digit.')
                if row.re in (TWO_RESULTS, TWO_RESULTS_RANGE_UNIT) and value is not None:
                    other = float(row.group('second' if result_order == 'first' else 'first'))
                    if other > 0 and (value > other * 10 or other > value * 10):
                        reasons.append('Large difference from the other result column; verify both values.')
                limits = re.fullmatch(r'\s*('+NUMBER+r')\s*[-–]\s*('+NUMBER+r')\s*', ref)
                if limits:
                    low, high = float(limits.group(1)), float(limits.group(2))
                    if low > high:
                        ref = None
                        reasons.append('Reference range is ambiguous: check the original report.')
                    elif value is not None and not low <= value <= high:
                        reasons.append('Outside the printed reference range: review.')
                        if high > 0 and value > high * 10:
                            reasons.append('Large deviation from the printed range; verify digits and decimal point.')
            else:
                reasons.append('Could not confidently identify value, unit and reference range on the same line.')
            results.append(LabMarker(marker_name=name, raw_label=raw_label, value=value, unit=unit, reference_range=ref, is_clear=bool(row and ref), needs_user_confirmation=True, review_reasons=reasons, source_excerpt=line.strip()[:240]))
            break
    # Conflicting readings for the same marker cannot be resolved automatically.
    conflicts = {name for name, *_ in MARKERS if len({(x.value, x.unit and x.unit.lower(), re.sub(r'\s+', '', x.reference_range or '').replace('–', '-')) for x in results if x.marker_name == name and x.value is not None}) > 1}
    for item in results:
        if item.marker_name in conflicts:
            item.value = None; item.is_clear = False
            item.review_reasons.append('Conflicting readings: verify the original report.')
    return results

def compare_markers(local_text: str, other_text: str) -> list[LabMarker]:
    """Only retain a candidate if both sources report the same complete row."""
    local, other = extract_markers(local_text), extract_markers(other_text)
    names = list(dict.fromkeys(item.marker_name for item in local + other))
    output = []
    def signature(item):
        return (item.value, (item.unit or '').lower(), re.sub(r'\s+', '', item.reference_range or '').replace('–', '-'))
    for name in names:
        left = [item for item in local if item.marker_name == name]
        right = [item for item in other if item.marker_name == name]
        item = (left or right)[0].model_copy(deep=True)
        signatures = {signature(marker) for marker in left + right}
        if not left or not right or len(signatures) != 1 or any(not marker.is_clear or marker.value is None for marker in left + right):
            item.value = None
            item.is_clear = False
            item.needs_user_confirmation = True
            item.review_reasons.append('OCR readings differ or are incomplete; check the original report.')
        output.append(item)
    return output
