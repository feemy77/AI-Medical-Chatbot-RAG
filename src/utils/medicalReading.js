// Curated educational links, matched locally to the user's text. They are not citations.
const topics = [
  { title: 'Back pain', url: 'https://medlineplus.gov/backpain.html', match: /\b(back\s*pain|backache|lower\s*back|qamar|kamar|kamar dard)\b/i },
  { title: 'Headache', url: 'https://medlineplus.gov/headache.html', match: /\b(headache|head\s*ache|migraine|sar\s*(?:ka\s*)?dard|sir\s*(?:ka\s*)?dard)\b/i },
  { title: 'Fever', url: 'https://medlineplus.gov/fever.html', match: /\b(fever|bukhar|bukhaar|pyrexia)\b/i },
  { title: 'Cough', url: 'https://medlineplus.gov/cough.html', match: /\b(cough|khansi|khasi)\b/i },
  { title: 'Abdominal pain', url: 'https://medlineplus.gov/abdominalpain.html', match: /\b(abdominal\s*pain|stomach\s*(?:pain|ache)|belly\s*(?:pain|ache)|pet\s*(?:mein|me|ka)?\s*dard|maiday\s*(?:ka|mein)?\s*dard)\b/i },
];

export function relatedMedicalReading(userText) {
  const matching = topics.filter(topic => topic.match.test(userText || '')).map(({ title, url }) => ({ title, url }));
  return matching.length ? matching : [{ title: 'Browse health topics', url: 'https://medlineplus.gov/healthtopics.html' }];
}
