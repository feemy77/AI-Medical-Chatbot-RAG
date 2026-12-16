"""Map OCR words to explicitly headed table columns; never repair OCR digits."""
import re
from lab_extraction import LabMarker
from lft_pdf_parser import LABELS, _normalized

NAMES={'total_bilirubin':'Total Bilirubin','alt_sgpt':'ALT','ast_sgot':'AST','alkaline_phosphatase':'Alkaline Phosphatase','gamma_gt':'GGT','total_protein':'Total Protein','albumin':'Albumin','globulin':'Globulin','ag_ratio':'A/G Ratio'}
NUMBER=re.compile(r'^\d+(?:\.\d+)?$')
RANGE=re.compile(r'^(?:\d+(?:\.\d+)?\s*[-–]\s*\d+(?:\.\d+)?|[<>≤≥]\s*\d+(?:\.\d+)?)$')
UNIT=re.compile(r'^(?:mg/dl|g/dl|g/l|u/l|iu/l|[µu]mol/l)$',re.I)

def extract_coordinate_markers(words):
    """Return None if unrecognized; group only well-bounded, explicitly headed tables."""
    if not words: return None
    words=sorted(words,key=lambda w:(w['y0'],w['x0']))
    bands=[]
    for word in words:
        mid=(word['y0']+word['y1'])/2
        row=next((row for row in reversed(bands[-5:]) if abs(row['mid']-mid)<=max(7,min(18,(word['y1']-word['y0'])*0.6))),None)
        if row is None:
            row={'mid':mid,'words':[]}; bands.append(row)
        row['words'].append(word)
    for row in bands: row['words'].sort(key=lambda w:w['x0'])
    header=None
    for i,row in enumerate(bands):
        ws=row['words']; tokens=[w['text'].lower().strip(':') for w in ws]
        current=[j for j,t in enumerate(tokens) if t in ('result','results') and (j==0 or tokens[j-1] not in ('last','previous','prior'))]
        previous=[j for j,t in enumerate(tokens) if t in ('last','previous','prior') and j+1<len(tokens) and tokens[j+1] in ('result','results')]
        reference=[j for j,t in enumerate(tokens) if t in ('reference','references')]
        if len(current)==len(previous)==len(reference)==1:
            positions=[ws[current[0]]['x0'],ws[previous[0]]['x0'],ws[reference[0]]['x0']]
            if not (positions[0]+30<positions[1] and positions[1]+30<positions[2]): continue
            header=(i,positions); break
    if header is None:return None
    start,(cur,prev,ref)=header
    label_edge=cur*0.75; cur_edge=(cur+prev)/2; prev_edge=(prev+ref)/2
    readings=[]
    for row in bands[start+1:]:
        groups=[[],[],[],[]]
        for word in row['words']:
            x=(word['x0']+word['x1'])/2
            groups[0 if x<label_edge else 1 if x<cur_edge else 2 if x<prev_edge else 3].append(word)
        label=' '.join(w['text'] for w in groups[0]).strip()
        canonical=LABELS.get(_normalized(label))
        # Only recognize the common OCR confusion O/0 when the AST label is explicit.
        if not canonical and re.fullmatch(r's\.?\s*g\.?\s*0\.?\s*t\.?\s*\(\s*ast\s*\)',label,re.I):canonical='ast_sgot'
        if not canonical and re.fullmatch(r's\.?\s*g\.?\s*p\.?\s*t\.?\s*\(\s*alt\s*\)',label,re.I):canonical='alt_sgpt'
        if canonical not in NAMES:continue
        reasons=['OCR result requires checking against the original report.']
        def numeric(group, which):
            if len(group)!=1 or not NUMBER.fullmatch(group[0]['text']):
                if group: reasons.append(f'{which} column is unclear; do not assume a value.')
                return None
            word=group[0]
            if which == 'Current' and (word.get('red_mark') or len(word['text'].split('.')[0]) >= 4):
                reasons.append('Current result has a nearby red mark or long digits that may be merged; check the original.')
                return None
            if word.get('confidence',0)<85:
                reasons.append(f'{which} column has low OCR confidence; check each digit.')
                return None
            return float(word['text'])
        value=numeric(groups[1],'Current')
        alternate = groups[1][0].get('alternate') if len(groups[1]) == 1 else None
        if alternate and NUMBER.fullmatch(alternate):
            reasons.append('An alternate OCR reading is shown for comparison only; red-mark removal can damage digits.')
        previous=numeric(groups[2],'Previous')
        right=groups[3]; units=[w for w in right if UNIT.fullmatch(w['text'])]
        ranges=[w for w in right if RANGE.fullmatch(w['text']) and w.get('confidence',0)>=85]
        unit=units[0]['text'] if len(units)==1 else None
        reference=ranges[0]['text'] if len(ranges)==1 else None
        if reference and any(len(n.split('.')[0]) > 1 and n.startswith('0') for n in re.findall(r'\d+(?:\.\d+)?', reference)):
            reference = None
            reasons.append('Reference range contains ambiguous leading zeros; verify the original.')
        if reference and re.fullmatch(r'\d+(?:\.\d+)?\s*[-–]\s*\d+(?:\.\d+)?', reference):
            lower, upper = [float(n) for n in re.split(r'\s*[-–]\s*', reference)]
            if lower > upper or (lower > 0 and upper > 100 and upper / lower > 50):
                reference = None
                reasons.append('Reference range has a suspicious spread or order; verify the original.')
        if not reference: reasons.append('Reference range is unclear; check the original.')
        excerpt=' | '.join(f'{name}: '+(' '.join(w['text'] for w in group) or '(blank)') for name,group in zip(('Test','Current','Previous','Range / unit'),groups))
        if alternate and NUMBER.fullmatch(alternate):
            excerpt += f' | Alternate OCR (unverified): {alternate}'
        crop_id=groups[1][0].get('crop_id') if len(groups[1]) == 1 else None
        readings.append(LabMarker(marker_name=NAMES[canonical],raw_label=label,value=value,unit=unit,reference_range=reference,is_clear=value is not None,needs_user_confirmation=True,review_reasons=reasons,source_excerpt=excerpt[:240],previous_value=previous,crop_id=crop_id))
    return readings
