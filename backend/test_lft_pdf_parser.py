import io
import unittest
from unittest.mock import MagicMock, patch
from lft_pdf_parser import _read_table, extract_lft_pdf, LabBiomarkerReading, LftExtractionResult
from pydantic import ValidationError

HEADER = ['Test', 'Results\n27-Oct-26', 'Last Results\n23-Oct-26', 'Reference Ranges', 'Units']
ROWS = [
 ['Total Bilirubin','0.7','0.5','0.2 - 1.2','mg/dL'],
 ['S.G.P.T. (ALT)','32','26','0 - 40','U/L'],
 ['S.G.O.T. (AST)','29','25','0 - 40','U/L'],
 ['Alkaline Phosphatase','88','75','40 - 129','U/L'],
 ['Gamma GT','22','19','0 - 50','U/L'],
 ['Total Protein','7.2','6.8','6.4 - 8.3','g/dL'],
 ['Albumin','4.1','3.9','3.5 - 5.2','g/dL'],
 ['Globulin','3.1','2.9','2.0 - 3.5','g/dL'],
 ['A/G Ratio','1.3','1.4','1.0 - 2.0',''],
]

class LftPdfTests(unittest.TestCase):
    def test_all_markers_and_current_previous(self):
        readings, unmapped, date = _read_table([HEADER] + ROWS)
        self.assertEqual([x.canonical_name for x in readings], ['total_bilirubin','alt_sgpt','ast_sgot','alkaline_phosphatase','gamma_gt','total_protein','albumin','globulin','ag_ratio'])
        self.assertEqual((readings[0].current_value, readings[0].previous_value), (0.7,0.5))
        self.assertEqual(readings[1].raw_test_name,'S.G.P.T. (ALT)')
        self.assertEqual(readings[-1].unit,None)
        self.assertEqual(date,'27-Oct-26')
        self.assertEqual(unmapped,[])
    def test_reordered_columns(self):
        rows=[['Test','Last Results','Reference Ranges','Units','Results'], ['ALT','10','0 - 40','U/L','55']]
        marker=_read_table(rows)[0][0]
        self.assertEqual((marker.current_value,marker.previous_value),(55,10))
    def test_ambiguous_header_and_duplicate_results_are_not_guessed(self):
        self.assertEqual(_read_table([['Test','27-Oct-26','23-Oct-26'],['ALT','55','10']])[0],[])
        self.assertEqual(_read_table([['Test','Results','Results'],['ALT','55','10']])[0],[])
    def test_missing_malformed_values(self):
        for value in ('','1.2.3','<2','1,2','NaN','10H'):
            reading=_read_table([HEADER,['ALT',value,'10','0 - 40','U/L']])[0][0]
            self.assertIsNone(reading.current_value)
            self.assertTrue(reading.needs_verification)
            self.assertTrue(reading.reason)
        previous=_read_table([HEADER,['ALT','30','?','0 - 40','U/L']])[0][0]
        self.assertEqual(previous.current_value,30)
        self.assertIsNone(previous.previous_value)
        self.assertTrue(previous.needs_verification)
    def test_unmapped_rows_and_aliases(self):
        readings,unmapped,_=_read_table([HEADER,[' sgpt ','20','','0 - 40','U/L'],['Unlisted Test','1','','0 - 1','U/L']])
        self.assertEqual(readings[0].canonical_name,'alt_sgpt')
        self.assertEqual(unmapped[0]['raw_test_name'],'Unlisted Test')
    def test_no_text_or_table_requests_ocr(self):
        for text,tables in [('',[]),('scanned header only',[]),('',[[HEADER]+ROWS])]:
            pdf=MagicMock(); page=MagicMock(); page.extract_text.return_value=text; page.extract_tables.return_value=tables; pdf.pages=[page]
            with patch('lft_pdf_parser.pdfplumber.open') as opener:
                opener.return_value.__enter__.return_value=pdf
                self.assertTrue(extract_lft_pdf(io.BytesIO()).requires_ocr_fallback)
    def test_strict_schema_disallows_extra_and_nan(self):
        with self.assertRaises(ValidationError): LabBiomarkerReading(canonical_name='alt_sgpt',raw_test_name='ALT',current_value=float('nan'))
        with self.assertRaises(ValidationError): LftExtractionResult(readings=[],extra_field='x')
    def test_real_generated_digital_pdf_table(self):
        try:
            from reportlab.platypus import SimpleDocTemplate, Table, TableStyle
            from reportlab.lib import colors
        except ImportError:
            self.skipTest('reportlab is optional for PDF fixture generation')
        stream=io.BytesIO()
        table=Table([HEADER]+ROWS, colWidths=[130,75,75,110,55])
        table.setStyle(TableStyle([('GRID',(0,0),(-1,-1),0.5,colors.black),('FONTSIZE',(0,0),(-1,-1),8)]))
        SimpleDocTemplate(stream).build([table]); stream.seek(0)
        result=extract_lft_pdf(stream)
        self.assertFalse(result.requires_ocr_fallback)
        self.assertEqual(len(result.readings),9)
        self.assertEqual((result.readings[1].current_value,result.readings[1].previous_value),(32,26))
        self.assertEqual(result.report_date,'27-Oct-26')

    def test_actual_image_only_pdf_requests_ocr(self):
        try:
            from reportlab.pdfgen.canvas import Canvas
            from reportlab.lib.utils import ImageReader
            from PIL import Image
        except ImportError:
            self.skipTest('reportlab is optional for PDF fixture generation')
        stream = io.BytesIO()
        pdf = Canvas(stream)
        pdf.drawImage(ImageReader(Image.new('RGB', (100, 100), 'white')), 10, 10, 100, 100)
        pdf.showPage(); pdf.save(); stream.seek(0)
        result = extract_lft_pdf(stream)
        self.assertTrue(result.requires_ocr_fallback)
        self.assertEqual(result.readings, [])

if __name__=='__main__': unittest.main()
