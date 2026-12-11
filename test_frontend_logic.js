// Test suite for cleanTextForSpeech and BMI calculations
import { cleanTextForSpeech } from './src/utils/speech.js';

function assert(condition, message) {
  if (!condition) {
    console.error(`❌ FAILED: ${message}`);
    process.exit(1);
  }
}

console.log('Testing cleanTextForSpeech...');

const input1 = `🩺 DIAGNOSIS / CONDITION
──────────────────────────────
FEVER
📋 DESCRIPTION
──────────────────────────────
High temperature and body pain.
💊 RECOMMENDED MEDICINES
──────────────────────────────
• PARACETAMOL (500mg)
🛡️ PRECAUTIONS
──────────────────────────────
• Drink plenty of water`;

const cleaned1 = cleanTextForSpeech(input1);
assert(!cleaned1.includes('🩺'), 'Should remove emojis');
assert(!cleaned1.includes('───'), 'Should remove divider lines');
assert(!cleaned1.includes('•'), 'Should replace bullet points');
assert(cleaned1.includes('FEVER'), 'Should preserve medical terms');
assert(cleaned1.includes('PARACETAMOL'), 'Should preserve medicines');

console.log('Testing BMI logic...');
function calculateBmi(heightCm, weightKg) {
  const hMeters = heightCm / 100;
  return +(weightKg / (hMeters * hMeters)).toFixed(1);
}

function getBmiCategory(bmi) {
  if (bmi < 18.5) return 'Underweight';
  if (bmi <= 24.9) return 'Normal weight';
  if (bmi <= 29.9) return 'Overweight';
  return 'Obesity';
}

assert(calculateBmi(175, 70) === 22.9, 'Height 175cm, Weight 70kg should yield 22.9 BMI');
assert(getBmiCategory(22.9) === 'Normal weight', '22.9 should be Normal weight');
assert(getBmiCategory(17.5) === 'Underweight', '17.5 should be Underweight');
assert(getBmiCategory(27.0) === 'Overweight', '27.0 should be Overweight');
assert(getBmiCategory(32.5) === 'Obesity', '32.5 should be Obesity');

console.log('✅ ALL FRONTEND UNIT TESTS PASSED!');
