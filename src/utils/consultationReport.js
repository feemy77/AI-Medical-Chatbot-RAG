const sectionPatterns = [
  ['condition', /^(?:diagnosis\s*\/\s*condition|preliminary relief\s*\/\s*condition|condition)\b/i],
  ['description', /^description\b/i],
  ['medicines', /^(?:(?:recommended|suggested)\s+)?(?:medicines|medications|medication|dawaiyan|dawain)\b/i],
  ['tests', /^(?:recommended|suggested)\s+(?:lab\s+)?tests\b/i],
  ['precautions', /^precautions(?:\s*&\s*home care)?\b/i],
  ['advice', /^important medical advice\b/i],
];

function sectionName(line) {
  const heading = line.replace(/\p{Extended_Pictographic}/gu, '').replace(/\uFE0F|\u200D/g, '').replace(/^[\s*_#-]+/u, '').trim();
  // Only recognise headings, not a medicine or test mentioned in prose.
  if (heading.length > 100 || /[.!?]$/.test(heading)) return null;
  return sectionPatterns.find(([, pattern]) => pattern.test(heading))?.[0] || null;
}

export function buildConsultationSummary(messages) {
  const userMessages = messages.filter(m => m.sender === 'user' && typeof m.text === 'string' && m.text.trim()).map(m => m.text.trim());
  const replies = [...messages].reverse().filter(m => m.sender === 'ai' && typeof m.text === 'string' && m.text.trim());
  const latestWithMedicines = replies.find(m => m.text.split(/\r?\n/).some(line => sectionName(line) === 'medicines'));
  const lastReply = latestWithMedicines?.text || replies[0]?.text || '';
  const sections = {};
  const preamble = [];
  let current = null;
  for (const line of lastReply.split(/\r?\n/)) {
    const title = sectionName(line);
    if (title) { current = title; sections[current] ||= []; continue; }
    if (!current) preamble.push(line);
    else if (!/^[-\s─━═_]+$/u.test(line)) sections[current].push(line);
  }
  for (const key of Object.keys(sections)) sections[key] = sections[key].join('\n').trim();
  const recognized = Object.values(sections).some(Boolean);
  return { userMessages, ...sections, unclassified: recognized ? preamble.join('\n').trim() : lastReply.trim() };
}

// Keep the original medicine section, including its conditions and cautions.
export function conciseReport(summary) {
  const clean = text => (text || '').replace(/[*_#]/g, '').replace(/^[\s•-]+/, '').trim();
  const condition = clean((summary.condition || '').split(/\r?\n/).find(line => clean(line)) || '');
  const medicines = (summary.medicines || '').split(/\r?\n/).map(clean).filter(Boolean);
  return { condition, medicines };
}
