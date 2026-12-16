import unittest
from ocr_table import extract_coordinate_markers

def w(text,x,y,confidence=95): return {'text':text,'x0':x,'x1':x+40,'y0':y,'y1':y+20,'confidence':confidence}
def header(): return [w('Test',20,10),w('Results',200,10),w('Last',300,10),w('Results',350,10),w('Reference',450,10),w('Ranges',510,10)]

class CoordinateOcrTests(unittest.TestCase):
    def test_current_and_previous_are_separated(self):
        words=header()+[w('ALT',20,80),w('54',200,80),w('32',300,80),w('10-50',450,80),w('U/L',600,80)]
        m=extract_coordinate_markers(words)[0]
        self.assertEqual((m.value,m.previous_value),(54,32))
        self.assertTrue(m.needs_user_confirmation)
        self.assertIn('Current: 54',m.source_excerpt)
    def test_low_confidence_and_noisy_current_is_not_guessed(self):
        for text,conf in [('4983',72),('A783',96),('4.1',0)]:
            m=extract_coordinate_markers(header()+[w('ALT',20,80),w(text,200,80,conf),w('32',300,80),w('10-50',450,80),w('U/L',600,80)])[0]
            self.assertIsNone(m.value); self.assertEqual(m.previous_value,32)
    def test_unheaded_or_reversed_columns_are_not_guessed(self):
        self.assertIsNone(extract_coordinate_markers([w('ALT',20,80),w('54',200,80)]))
        self.assertIsNone(extract_coordinate_markers([w('Results',300,10),w('Last',200,10),w('Results',230,10),w('Reference',450,10)]))
    def test_bad_range_is_not_reported(self):
        m=extract_coordinate_markers(header()+[w('Albumin',20,80),w('3.9',200,80),w('3.8',300,80),w('3-520',450,80),w('g/dL',600,80)])[0]
        self.assertIsNone(m.reference_range)
        self.assertTrue(any('suspicious' in reason for reason in m.review_reasons))
    def test_unclear_label_does_not_map_other_tests(self):
        self.assertEqual(extract_coordinate_markers(header()+[w('Unknown',20,80),w('54',200,80)]),[])
    def test_alternate_is_only_an_unverified_suggestion(self):
        original=w('4983',200,80,60); original['alternate']='783'; original['crop_id']='0-3'
        marker=extract_coordinate_markers(header()+[w('ALT',20,80),original,w('32',300,80),w('10-50',450,80),w('U/L',600,80)])[0]
        self.assertIsNone(marker.value)
        self.assertIn('Alternate OCR (unverified): 783',marker.source_excerpt)
        self.assertTrue(marker.needs_user_confirmation)
        self.assertEqual(marker.crop_id,'0-3')
    def test_red_marker_and_long_ocr_numbers_are_never_prefilled(self):
        red=w('4297',200,80,98); red['red_mark']=True
        marker=extract_coordinate_markers(header()+[w('ALP',20,80),red,w('243',300,80),w('40-129',450,80),w('U/L',600,80)])[0]
        self.assertIsNone(marker.value)
        self.assertTrue(any('red mark' in r for r in marker.review_reasons))
        numeric=w('4297',200,80,99)
        self.assertIsNone(extract_coordinate_markers(header()+[w('ALP',20,80),numeric,w('243',300,80)])[0].value)
    def test_ambiguous_leading_zero_range_is_not_filled(self):
        marker=extract_coordinate_markers(header()+[w('A/G',20,80),w('Ratio',70,80),w('0.9',200,80),w('1.0',300,80),w('09-22',450,80)])[0]
        self.assertIsNone(marker.reference_range)
        self.assertTrue(any('leading zeros' in r for r in marker.review_reasons))
    def test_punctuation_omission_in_alt_label(self):
        marker=extract_coordinate_markers(header()+[w('S.G.PT.',20,80),w('(ALT)',70,80),w('483',200,80,40),w('2135',300,80)])[0]
        self.assertEqual(marker.marker_name,'ALT')
        self.assertIsNone(marker.value)

if __name__=='__main__': unittest.main()
