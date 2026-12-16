export const MAX_REPORT_PAGES = 20;
export const MAX_REPORT_TEXT = 32000;

// PDF text items frequently arrive column-by-column rather than row-by-row.
// Group by baseline before parsing; keep a conservative plain-text fallback.
export function pdfTextRows(items) {
  const parts = items.filter(item => typeof item.str === 'string' && item.str.trim());
  if (!parts.length) return '';
  if (parts.some(item => !Array.isArray(item.transform) || !Number.isFinite(item.transform[4]) || !Number.isFinite(item.transform[5]))) {
    return items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('').trim();
  }
  const rows = [];
  for (const item of parts) {
    const y = item.transform[5];
    let row = rows.find(candidate => Math.abs(candidate.y - y) <= 2);
    if (!row) { row = { y, parts: [] }; rows.push(row); }
    row.parts.push(item);
  }
  return rows.sort((a,b) => b.y-a.y).map(row => row.parts.sort((a,b) => a.transform[4]-b.transform[4]).map(item => item.str.trim()).join(' ')).join('\n');
}

// Keep each page separate so that users can compare extracted values with the source.
export async function extractPdfPages(pdf, { ocrPage, cancelled = () => false, progress = () => {} }) {
  if (!Number.isInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > MAX_REPORT_PAGES) throw new Error(`Choose a PDF with 1 to ${MAX_REPORT_PAGES} pages.`);
  const sections = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    if (cancelled()) throw new Error('Report processing cancelled.');
    progress(i, pdf.numPages);
    const page = await pdf.getPage(i);
    try {
      const content = await page.getTextContent();
      const layer = pdfTextRows(content.items);
      // A PDF can mix text headers with scanned tables, so inspect image operations.
      // If inspection fails, OCR rather than silently missing an image.
      let needsOcr = !layer || layer.length < 80;
      try {
        const { OPS } = await import('pdfjs-dist');
        const operators = await page.getOperatorList();
        needsOcr ||= operators.fnArray.some(fn => [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintJpegXObject].includes(fn));
      } catch { needsOcr = true; }
      const scanned = needsOcr ? (await ocrPage(page, i)).trim() : '';
      if (!layer && !scanned) throw new Error(`Page ${i} has no readable text. Please upload a clearer page.`);
      let section = `Page ${i}:`;
      if (layer) section += `\nText layer:\n${layer}`;
      if (scanned) section += `\nImage reading (may differ; verify against original):\n${scanned}`;
      sections.push(section);
      if (sections.join('\n\n').length > MAX_REPORT_TEXT) throw new Error('Extracted text is too long. Split the report into smaller files.');
    } finally { page.cleanup?.(); }
  }
  return sections.join('\n\n');
}
