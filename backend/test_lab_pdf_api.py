import io
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
import main
from lft_pdf_parser import LftExtractionResult, LabBiomarkerReading

class DigitalPdfApiTests(unittest.TestCase):
    def setUp(self): self.client=TestClient(main.app)
    def tearDown(self): main.app.dependency_overrides.clear(); self.client.close()
    def auth(self): main.app.dependency_overrides[main.authenticated_user]=lambda:{'sub':'test'}
    def test_requires_auth_and_valid_pdf(self):
        self.assertEqual(self.client.post('/api/lab-pdf-extract',content=b'%PDF-x',headers={'content-type':'application/pdf'}).status_code,401)
        self.auth()
        self.assertEqual(self.client.post('/api/lab-pdf-extract',content=b'abc',headers={'content-type':'application/pdf'}).status_code,422)
        self.assertEqual(self.client.post('/api/lab-pdf-extract',content=b'%PDF-x',headers={'content-type':'text/plain'}).status_code,415)
        self.assertEqual(self.client.post('/api/lab-pdf-extract',content=b'%PDF-'+b'x'*(4*1024*1024),headers={'content-type':'application/pdf'}).status_code,413)
    def test_returns_results_without_unmapped_patient_data(self):
        self.auth()
        r=LftExtractionResult(readings=[LabBiomarkerReading(canonical_name='alt_sgpt',raw_test_name='ALT',current_value=32.0,previous_value=26.0)],unmapped_rows=[{'raw_test_name':'private'}])
        with patch.object(main,'extract_lft_pdf',return_value=r):
            response=self.client.post('/api/lab-pdf-extract',content=b'%PDF-example',headers={'content-type':'application/pdf'})
        self.assertEqual(response.status_code,200)
        self.assertEqual((response.json()['readings'][0]['current_value'],response.json()['readings'][0]['previous_value']),(32,26))
        self.assertNotIn('private',response.text)
    def test_scanned_file_fallback(self):
        self.auth()
        with patch.object(main,'extract_lft_pdf',return_value=LftExtractionResult(readings=[],requires_ocr_fallback=True)):
            result=self.client.post('/api/lab-pdf-extract',content=b'%PDF-example',headers={'content-type':'application/pdf'})
        self.assertTrue(result.json()['requires_ocr_fallback'])
    def test_generated_idc_pdf_through_endpoint(self):
        try:
            from reportlab.platypus import SimpleDocTemplate, Table, TableStyle
            from reportlab.lib import colors
        except ImportError:
            self.skipTest('reportlab is optional for PDF fixture generation')
        stream=io.BytesIO()
        table=Table([['Test','Results','Last Results','Reference Ranges','Units'],['S.G.P.T. (ALT)','32','26','0 - 40','U/L']],colWidths=[130,75,75,110,55])
        table.setStyle(TableStyle([('GRID',(0,0),(-1,-1),0.5,colors.black)]))
        SimpleDocTemplate(stream).build([table])
        self.auth()
        response=self.client.post('/api/lab-pdf-extract',content=stream.getvalue(),headers={'content-type':'application/pdf'})
        self.assertEqual(response.status_code,200)
        data=response.json()
        self.assertFalse(data['requires_ocr_fallback'])
        self.assertEqual((data['readings'][0]['current_value'],data['readings'][0]['previous_value']),(32,26))

if __name__=='__main__': unittest.main()
