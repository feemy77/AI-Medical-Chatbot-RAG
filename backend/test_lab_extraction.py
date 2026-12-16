import unittest
import base64
from unittest.mock import patch
from fastapi.testclient import TestClient
from lab_extraction import extract_markers, compare_markers
import main

class LabExtractionTests(unittest.TestCase):
    def test_clear_lft_and_anomaly(self):
        markers = extract_markers('Total Bilirubin 2.3 mg/dL 0.1 - 1.2\nALT/SGPT 35 U/L 0 - 40')
        self.assertEqual([x.marker_name for x in markers], ['Total Bilirubin','ALT'])
        self.assertEqual(markers[0].value,2.3)
        self.assertTrue(markers[0].needs_user_confirmation)
        self.assertTrue(any('Outside' in reason for reason in markers[0].review_reasons))
        self.assertEqual(markers[1].raw_label,'ALT/SGPT')
    def test_ambiguous_value_is_not_guessed(self):
        for line in ['Total Bilirubin 1.? mg/dL 0.1 - 1.2','ALT 48,1 U/L 0 - 40','AST 4..1 U/L 0 - 40','ALT 5']:
            marker=extract_markers(line)[0]
            self.assertIsNone(marker.value)
            self.assertFalse(marker.is_clear)
    def test_conflicting_sources_are_not_chosen(self):
        markers=extract_markers('ALT 48.1 U/L 0 - 40\nALT 4.1 U/L 0 - 40')
        self.assertEqual([x.value for x in markers],[None,None])
        self.assertTrue(all(x.needs_user_confirmation for x in markers))
    def test_ocr_spacing_does_not_create_a_false_conflict(self):
        markers=extract_markers('AST 31U/L RANGE 10-40\nAST 31 U/L RANGE 10 - 40')
        self.assertEqual([x.value for x in markers],[31,31])
        self.assertTrue(all(x.needs_user_confirmation for x in markers))
        self.assertEqual(compare_markers('AST 31U/L RANGE 10-40','AST 31 U/L RANGE 10 - 40')[0].value,31)
    def test_comparison_never_selects_disputed_or_missing_value(self):
        self.assertIsNone(compare_markers('ALT 54 U/L 0 - 40','ALT 84 U/L 0 - 40')[0].value)
        self.assertIsNone(compare_markers('ALT 54 U/L 0 - 40','AST 31 U/L 0 - 40')[0].value)
    def test_current_and_previous_need_explicit_order(self):
        current_first = extract_markers('Test Current Previous Unit Range\nALT 54 32 U/L 0 - 40')[0]
        previous_first = extract_markers('Test Previous Current Unit Range\nALT 32 54 U/L 0 - 40')[0]
        no_header = extract_markers('ALT 54 32 U/L 0 - 40')[0]
        self.assertEqual(current_first.value,54)
        self.assertEqual(previous_first.value,54)
        self.assertIsNone(no_header.value)
        self.assertTrue(current_first.needs_user_confirmation)
    def test_previous_result_label_alone_does_not_define_current(self):
        result = extract_markers('Previous Result Unit Range\nALT 32 54 U/L 0 - 40')[0]
        self.assertIsNone(result.value)
    def test_unknown_units_are_not_accepted(self):
        marker=extract_markers('ALT 20 bananas 0 - 40')[0]
        self.assertIsNone(marker.value)
        mismatch=extract_markers('ALT 20 mg/dL 0 - 40')[0]
        self.assertTrue(any('unit' in reason for reason in mismatch.review_reasons))
        self.assertTrue(mismatch.needs_user_confirmation)
    def test_server_requires_auth_and_confirmation(self):
        client=TestClient(main.app)
        self.assertEqual(client.post('/api/lab-extract',json={'text':'ALT 20 U/L 0 - 40'}).status_code,401)
        main.app.dependency_overrides[main.authenticated_user]=lambda:{'sub':'test'}
        try:
            data=client.post('/api/lab-extract',json={'text':'ALT 20 U/L 0 - 40'}).json()
            self.assertEqual(client.post('/api/lab-analyze',json={'markers':data['markers'],'confirmed':True}).status_code,422)
            data['markers'][0].update({'is_clear':True,'needs_user_confirmation':False})
            self.assertEqual(client.post('/api/lab-analyze',json={'markers':data['markers'],'confirmed':False}).status_code,422)
            with patch.object(main,'explain_uploaded_report',return_value={'explanation':'test'}) as explain:
                self.assertEqual(client.post('/api/lab-analyze',json={'markers':data['markers'],'confirmed':True}).status_code,200)
                self.assertIn('ALT: 20.0 U/L',explain.call_args.args[0].text)
        finally:
            main.app.dependency_overrides.clear(); client.close()

    def test_external_ocr_endpoint_is_not_available(self):
        client = TestClient(main.app)
        try:
            self.assertEqual(client.post('/api/lab-ocr-compare', json={}).status_code, 404)
        finally:
            client.close()

if __name__ == '__main__': unittest.main()
