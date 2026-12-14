import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { buildConsultationSummary, conciseReport } from '../utils/consultationReport';

const ReportPrint = registerPlugin('ReportPrint');
const warning = 'AI-GENERATED INFORMATION — NOT A PRESCRIPTION. Information may be inaccurate; consult a licensed clinician before treatment.';
const missing = 'Not clearly listed in the consultation.';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function reportHtml({ name, age, allergies, createdAt, summary }) {
  const concise = conciseReport(summary);
  const entry = (title, value) => `<section><h2>${escapeHtml(title)}</h2><p>${escapeHtml(value || missing)}</p></section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>AI consultation note</title><style>@page{margin:15mm}body{font:12px Arial,sans-serif;color:#152033;line-height:1.5}h1{font-size:21px;margin:0 0 6px}h2{font-size:12px;margin:0 0 5px;text-transform:uppercase;color:#345}p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}section{border-top:1px solid #d8e0eb;padding:12px 0;break-inside:auto}.warning{border:2px solid #b91c1c;padding:10px;font-weight:bold;color:#991b1b}.meta{margin:16px 0;display:flex;flex-wrap:wrap;gap:12px 25px}.columns{display:table;width:100%;table-layout:fixed}.left,.right{display:table-cell;vertical-align:top}.left{width:34%;padding-right:16px}.footer{border-top:1px solid #d8e0eb;margin-top:16px;padding-top:10px;color:#555}</style></head><body><h1>MedAssist AI</h1><p class="warning">${escapeHtml(warning)}</p><div class="meta"><span><strong>Patient:</strong> ${escapeHtml(name)}</span><span><strong>Age:</strong> ${escapeHtml(age)}</span><span><strong>Allergies (profile):</strong> ${escapeHtml(allergies)}</span><span><strong>Generated:</strong> ${escapeHtml(createdAt)}</span></div><div class="columns"><div class="left">${entry('Possible condition — unverified', concise.condition || 'Not clearly identified in the latest reply.')}</div><div class="right">${entry('Medicines mentioned', concise.medicines.length ? concise.medicines.map(item => `• ${item}`).join('\n') : 'No medicine section was found in this conversation.')}${entry('Tests mentioned', summary.tests)}${summary.precautions ? entry('Precautions', summary.precautions) : ''}</div></div><p class="footer">This summary uses the latest consultation response containing a medicine section and may omit important details. Review the original chat and share this private note only with someone you trust.</p></body></html>`;
}

export default function ConsultationReport({ name, age, allergies, messages, onClose }) {
  const [createdAt] = useState(() => new Date().toLocaleString());
  const [error, setError] = useState('');
  const closeRef = useRef(null);
  const summary = buildConsultationSummary(messages);
  const concise = conciseReport(summary);
  const displayAge = String(age ?? '').trim() || 'Not provided';
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const escape = event => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', escape);
    return () => { document.body.style.overflow = before; document.removeEventListener('keydown', escape); };
  }, [onClose]);

  const print = async () => {
    setError('');
    try {
      if (Capacitor.isNativePlatform()) await ReportPrint.print({ html: reportHtml({ name, age: displayAge, allergies, createdAt, summary }) });
      else window.print();
    } catch { setError('Could not open print or PDF. Please try again or check your device print service.'); }
  };

  const entry = (title, text) => <section className="report-entry"><h2>{title}</h2><p>{text || missing}</p></section>;
  return createPortal(<div className="report-overlay" role="dialog" aria-modal="true" aria-labelledby="report-title">
    <div className="report-modal">
      <div className="report-actions"><strong>Report preview</strong><div><button type="button" className="btn-secondary" onClick={onClose} ref={closeRef}>Close</button><button type="button" className="btn-primary" onClick={print}>Print / Save PDF</button></div></div>
      {error && <p role="alert" className="report-error">{error}</p>}
      <article className="consultation-report">
        <h1 id="report-title">MedAssist AI</h1>
        <p className="report-warning">{warning}</p>
        <div className="report-meta"><div><strong>Patient</strong><span>{name}</span></div><div><strong>Age</strong><span>{displayAge}</span></div><div><strong>Allergies (profile)</strong><span>{allergies}</span></div><div><strong>Generated</strong><span>{createdAt}</span></div></div>
        <div className="report-columns"><div className="report-side">
          {entry('Possible condition — unverified', concise.condition || 'Not clearly identified in the latest reply.')}
        </div><div className="report-main">
          {entry('Medicines mentioned', concise.medicines.length ? concise.medicines.map(item => `• ${item}`).join('\n') : 'No medicine section was found in this conversation.')}
          {entry('Tests mentioned', summary.tests)}
          {summary.precautions && entry('Precautions', summary.precautions)}
        </div></div>
        <p className="report-intro report-footer">This summary uses the latest consultation response containing a medicine section and may omit important details. Review the original chat and share this private note only with someone you trust.</p>
      </article>
    </div>
  </div>, document.body);
}
