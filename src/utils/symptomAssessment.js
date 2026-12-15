export const symptomLabels = { headache: ['Headache', 'Sar dard'], fever: ['Fever', 'Bukhar'], back: ['Back pain', 'Kamar dard'], stomach: ['Stomach pain', 'Pait dard'], cough: ['Cough', 'Khansi'], other: ['Something else', 'Kuch aur'] };
export const commonQuestions = [
  { id:'duration', en:'When did it start?', ur:'Yeh kab se hai?', options:[['today','Today','Aaj'],['days','A few days ago','Kuch din pehle'],['longer','More than a week ago','Ek haftay se zyada'],['unsure','Not sure','Pata nahi']] },
  { id:'severity', en:'How severe is it?', ur:'Takleef kitni hai?', options:[['mild','Mild','Halki'],['moderate','Moderate','Darmiyani'],['severe','Severe','Bohat zyada'],['unsure','Not sure','Pata nahi']] },
];
export const symptomQuestions = {
  headache:{ id:'location', en:'Where is the headache?', ur:'Sar dard kahan hai?', options:[['one','One side','Ek taraf'],['both','Both sides','Dono taraf'],['other','Somewhere else','Kahin aur'],['unsure','Not sure','Pata nahi']] },
  back:{ id:'location', en:'Where is the back pain?', ur:'Kamar dard kahan hai?', options:[['lower','Lower back','Neeche'],['upper','Upper back','Ooper'],['other','Somewhere else','Kahin aur'],['unsure','Not sure','Pata nahi']] },
  stomach:{ id:'location', en:'Where is the stomach pain?', ur:'Pait dard kahan hai?', options:[['upper','Upper abdomen','Ooper'],['lower','Lower abdomen','Neeche'],['other','Elsewhere or all over','Kahin aur ya poore pait mein'],['unsure','Not sure','Pata nahi']] },
  fever:{ id:'temperature', en:'Have you measured a fever?', ur:'Kya aapne bukhar measure kiya hai?', options:[['yes','Yes','Haan'],['no','No','Nahi'],['unsure','Not sure','Pata nahi']] },
  cough:{ id:'cough', en:'What kind of cough is it?', ur:'Khansi kaisi hai?', options:[['dry','Dry','Khushk'],['phlegm','With phlegm','Balgham ke saath'],['unsure','Not sure','Pata nahi']] },
  other:{ id:'details', en:'Would you like to add details?', ur:'Kya aap mazeed tafseel dena chahte hain?', options:[['yes','I will add details','Haan, main likhunga'],['no','No additional details','Nahi'],['unsure','Not sure','Pata nahi']] },
};
export function questionsFor(symptom) { return [...commonQuestions, symptomQuestions[symptom] || symptomQuestions.other]; }
export function emergencyOutcome(value) { return value === 'yes' ? 'emergency' : value === 'unsure' ? 'uncertain' : value === 'no' ? 'continue' : null; }
export function answerText(question, value, lang='en') { const option = question.options.find(item => item[0] === value); return option ? option[lang === 'ur' ? 2 : 1] : ''; }
export function buildSummary(data, lang='en') {
  const title = symptomLabels[data.symptom]?.[lang === 'ur' ? 1 : 0] || '';
  const rows = [['Symptom', data.symptom === 'other' ? `${title}: ${data.otherText || ''}` : title]];
  for (const question of questionsFor(data.symptom)) rows.push([lang === 'ur' ? question.ur : question.en, answerText(question, data.answers?.[question.id], lang)]);
  if (data.notes?.trim()) rows.push([lang === 'ur' ? 'Mazeed tafseel' : 'Additional details', data.notes.trim()]);
  return rows;
}


// General reading, not a diagnosis or individualized recommendation.
export const assessmentReading = {
  headache: { title: 'Headaches', url: 'https://www.nhs.uk/symptoms/headaches/' },
  fever: { title: 'Fever in adults', url: 'https://www.nhs.uk/symptoms/fever-in-adults/' },
  back: { title: 'Back pain', url: 'https://www.nhs.uk/conditions/back-pain/' },
  stomach: { title: 'Stomach ache', url: 'https://www.nhs.uk/symptoms/stomach-ache/' },
  cough: { title: 'Cough', url: 'https://www.nhs.uk/symptoms/cough/' },
  other: { title: 'Symptoms', url: 'https://www.nhs.uk/symptoms/' },
};
export function getAssessmentReading(symptom) { return assessmentReading[symptom] || assessmentReading.other; }
