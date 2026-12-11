import unittest
import sys
import os

# Ensure backend directory is in path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import (
    detect_emergency,
    get_emergency_response,
    is_med_allergic,
    detect_language,
    is_non_medical_offline,
    get_medicines
)

class TestMedicalSafetyAndLogic(unittest.TestCase):

    # ── 1. EMERGENCY DETECTION TESTS (ALL 9 CATEGORIES) ───────────────────────
    def test_01_cardiac_emergency(self):
        self.assertEqual(detect_emergency("Doctor I have severe chest pain and pressure"), "chest_cardiac")
        self.assertEqual(detect_emergency("mere seena dard ho raha hai bohot zyada"), "chest_cardiac")

    def test_02_respiratory_emergency(self):
        self.assertEqual(detect_emergency("I have difficulty breathing right now"), "breathing")
        self.assertEqual(detect_emergency("saans lene mein takleef ho rahi hai"), "breathing")

    def test_03_stroke_emergency(self):
        self.assertEqual(detect_emergency("Patient has face drooping and sudden confusion"), "neuro_stroke")
        self.assertEqual(detect_emergency("chehra tirha ho gaya achanak"), "neuro_stroke")

    def test_04_unconscious_seizure_emergency(self):
        self.assertEqual(detect_emergency("He fell unconscious on the floor"), "unconscious_seizure")
        self.assertEqual(detect_emergency("mareez behosh ho gaya hai"), "unconscious_seizure")

    def test_05_severe_bleeding_emergency(self):
        self.assertEqual(detect_emergency("Patient is vomiting blood continuously"), "severe_bleeding")
        self.assertEqual(detect_emergency("bohat zyada khoon aa raha hai zakhm se"), "severe_bleeding")

    def test_06_allergic_anaphylaxis_emergency(self):
        self.assertEqual(detect_emergency("I have sudden throat swelling and can't swallow"), "allergic_severe")
        self.assertEqual(detect_emergency("gala soojh gaya achanak"), "allergic_severe")

    def test_07_poisoning_overdose_emergency(self):
        self.assertEqual(detect_emergency("Child swallowed poison by mistake"), "poisoning_overdose")
        self.assertEqual(detect_emergency("usne zeher pee liya hai"), "poisoning_overdose")

    def test_08_self_harm_emergency(self):
        self.assertEqual(detect_emergency("I want to end my life and hurt myself"), "self_harm")
        self.assertEqual(detect_emergency("main marna chahta hun"), "self_harm")

    def test_09_severe_burn_trauma_emergency(self):
        self.assertEqual(detect_emergency("Patient has a severe burn on the body"), "severe_burn_trauma")
        self.assertEqual(detect_emergency("shadeed jalna hua hai aag se"), "severe_burn_trauma")

    def test_10_non_emergency_cases(self):
        self.assertIsNone(detect_emergency("I have mild cold and sneezing"))
        self.assertIsNone(detect_emergency("halka sa sar dard hai"))
        self.assertIsNone(detect_emergency("fever since yesterday"))

    # ── 2. EMERGENCY RESPONSE CONTENT & EMERGENCY NUMBER ──────────────────────
    def test_11_emergency_responses_contain_emergency_service(self):
        for cat in ["chest_cardiac", "breathing", "neuro_stroke", "unconscious_seizure", 
                    "severe_bleeding", "allergic_severe", "poisoning_overdose", 
                    "self_harm", "severe_burn_trauma"]:
            en_resp = get_emergency_response(cat, "english")
            ur_resp = get_emergency_response(cat, "roman_urdu")
            self.assertIn("1122", en_resp, f"English response for {cat} must include 1122")
            self.assertIn("1122", ur_resp, f"Urdu response for {cat} must include 1122")

    # ── 3. MEDICATION ALLERGY FILTERING ───────────────────────────────────────
    def test_12_allergy_filtering_positive_cases(self):
        self.assertTrue(is_med_allergic("PARACETAMOL 500mg", "paracetamol"))
        self.assertTrue(is_med_allergic("AMOXICILLIN 250mg", "penicillin, amoxicillin"))
        self.assertTrue(is_med_allergic("IBUPROFEN", "I have allergy to ibuprofen"))
        self.assertTrue(is_med_allergic("Aspirin 75mg", "aspirin"))

    def test_13_allergy_filtering_negative_cases(self):
        self.assertFalse(is_med_allergic("PARACETAMOL 500mg", "None"))
        self.assertFalse(is_med_allergic("PARACETAMOL 500mg", ""))
        self.assertFalse(is_med_allergic("PARACETAMOL 500mg", "penicillin"))
        self.assertFalse(is_med_allergic("CETIRIZINE", "dust, pollen"))

    def test_14_get_medicines_excludes_allergic_drug(self):
        meds = get_medicines("Fever", "paracetamol")
        for m in meds:
            self.assertNotIn("PARACETAMOL", m.upper(), "Allergic drug PARACETAMOL must not be recommended")

    # ── 4. LANGUAGE DETECTION ─────────────────────────────────────────────────
    def test_15_language_detection(self):
        self.assertEqual(detect_language("I have a high fever and headache"), "english")
        self.assertEqual(detect_language("mujhe kal se bukhar aur sar dard hai"), "roman_urdu")
        self.assertEqual(detect_language("pait mein shadeed dard hai"), "roman_urdu")
        self.assertEqual(detect_language("What medicine should I take for flu?"), "english")

    # ── 5. MEDICAL VS NON-MEDICAL FILTERING ────────────────────────────────────
    def test_16_non_medical_offline(self):
        self.assertTrue(is_non_medical_offline("hello"))
        self.assertTrue(is_non_medical_offline("kaise ho"))
        self.assertTrue(is_non_medical_offline("who are you"))
        self.assertFalse(is_non_medical_offline("sar dard hai"))
        self.assertFalse(is_non_medical_offline("I have fever and stomach ache"))

if __name__ == '__main__':
    unittest.main()
