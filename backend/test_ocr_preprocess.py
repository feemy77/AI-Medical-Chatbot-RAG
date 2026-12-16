import io
import unittest
from unittest.mock import patch
from PIL import Image
from fastapi.testclient import TestClient
import main
from ocr_preprocess import preprocess_ocr_image
from lab_extraction import extract_markers

class OcrPreprocessTests(unittest.TestCase):
    def image(self):
        out=io.BytesIO(); Image.new('RGB',(200,100),'white').save(out,'JPEG'); return out.getvalue()
    def test_preprocess_preserves_aspect_and_uses_grayscale(self):
        image=Image.open(io.BytesIO(preprocess_ocr_image(self.image())))
        self.assertEqual(image.format,'PNG'); self.assertEqual(image.mode,'L')
        self.assertEqual(image.size,(400,200))
    def test_rejects_invalid_image(self):
        with self.assertRaises(ValueError): preprocess_ocr_image(b'not an image')
    def test_endpoint_is_authenticated_and_does_not_cache(self):
        with TestClient(main.app) as client:
            self.assertEqual(client.post('/api/lab-ocr-preprocess',content=self.image(),headers={'content-type':'image/jpeg'}).status_code,401)
            main.app.dependency_overrides[main.authenticated_user]=lambda:{'sub':'test'}
            try:
                result=client.post('/api/lab-ocr-preprocess',content=self.image(),headers={'content-type':'image/jpeg'})
                self.assertEqual(result.status_code,200); self.assertEqual(result.headers['cache-control'],'no-store')
                self.assertEqual(client.post('/api/lab-ocr-preprocess',content=b'bad',headers={'content-type':'image/jpeg'}).status_code,422)
                self.assertEqual(client.post('/api/lab-ocr-preprocess',content=self.image(),headers={'content-type':'text/plain'}).status_code,415)
            finally: main.app.dependency_overrides.clear()
    def test_confidence_noisy_digits_and_column_separation(self):
        bad=extract_markers('ALT 4?83 U/L 10 - 50')[0]
        self.assertIsNone(bad.value); self.assertTrue(bad.needs_user_confirmation)
        suspect=extract_markers('ALT 4983 U/L 10 - 50')[0]
        self.assertTrue(suspect.needs_user_confirmation)
        self.assertTrue(any('merged' in r for r in suspect.review_reasons))
        self.assertEqual(suspect.source_excerpt,'ALT 4983 U/L 10 - 50')
        row=extract_markers('Test Current Previous Unit Range\nALT 4983 32 U/L 10 - 50')[0]
        self.assertTrue(any('difference' in r for r in row.review_reasons))
        self.assertIsNone(extract_markers('ALT 4983 32 U/L 10 - 50')[0].value)
        idc=extract_markers('Test Name Results Last Results Reference Ranges\nS.G.P.T. (ALT) 4983 2135 10-50 U/L')[0]
        self.assertEqual(idc.value,4983)
        self.assertTrue(idc.needs_user_confirmation)
        self.assertTrue(any('merged' in reason for reason in idc.review_reasons))
        self.assertIsNone(extract_markers('S.G.P.T. (ALT) 4983 2135 10-50 U/L')[0].value)
    def test_low_confidence_is_shown_not_trusted(self):
        main.app.dependency_overrides[main.authenticated_user]=lambda:{'sub':'test'}
        try:
            with TestClient(main.app) as client:
                result=client.post('/api/lab-extract',json={'text':'ALT 4983 U/L 10 - 50','ocr_confidence':30})
                marker=result.json()['markers'][0]
                self.assertTrue(marker['needs_user_confirmation'])
                self.assertTrue(any('confidence' in s for s in marker['review_reasons']))
                self.assertEqual(client.post('/api/lab-extract',json={'text':'ALT 20 U/L 0 - 40','ocr_confidence':101}).status_code,422)
        finally: main.app.dependency_overrides.clear()

if __name__=='__main__': unittest.main()
