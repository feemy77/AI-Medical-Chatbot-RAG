import { extractPdfPages, MAX_REPORT_TEXT } from './reportPages';
import { BACKEND_URL } from './storageSync';

const MAX_FILE = 15 * 1024 * 1024;
const MAX_FILES = 10;
const MAX_TEXT = MAX_REPORT_TEXT;
const MAX_IMAGE_BASE64 = 2100000;

export async function extractDigitalLft(file, user) {
  if (!file.name.toLowerCase().endsWith('.pdf') || file.size > 4 * 1024 * 1024) return null;
  const token = await user.getIdToken();
  const response = await fetch(`${BACKEND_URL}/api/lab-pdf-extract`, {
    method:'POST', headers:{'Content-Type':'application/pdf', Authorization:`Bearer ${token}`}, body:file,
  });
  if (!response.ok) {
    if (response.status === 413) return null;
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Could not read the PDF.');
  }
  const data = await response.json();
  return data.readings?.length && !data.requires_ocr_fallback ? data : null;
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

async function imageAsJpeg(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not read the image on this device.');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', 0.8); const encoded = url.split(',')[1];
    if (!encoded || encoded.length > MAX_IMAGE_BASE64) throw new Error('Image is too large. Try a smaller image.');
    return { image_base64:encoded, image_mime:'image/jpeg', preview:url };
  } finally { bitmap.close(); }
}

// Crops are suggestions only: removing red pixels can also erase parts of digits.
async function addAlternateReadings(worker, imageUrl, processed, blocks) {
  const words = (blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => (p.lines || []).flatMap(l => l.words || [])));
  const headings = words.filter(w => /^last$/i.test(w.text?.trim()));
  const pairs = headings.flatMap(last => words.filter(w => /^results?$/i.test(w.text?.trim()) && w.bbox.x0 < last.bbox.x0 && Math.abs(w.bbox.y0-last.bbox.y0)<35).map(current => ({last,current})));
  if (pairs.length !== 1) return;
  const {last,current} = pairs[0];
  const limit = (current.bbox.x0 + last.bbox.x0)/2;
  const candidates = words.filter(w => w.bbox && w.bbox.y0 > current.bbox.y1 && w.bbox.x0 >= current.bbox.x0*0.75 && w.bbox.x1 < limit && /\d/.test(w.text) && w.bbox.x1-w.bbox.x0 < 300 && w.bbox.y1-w.bbox.y0 < 150).slice(0,15);
  if (!candidates.length) return;
  const [original, adjusted] = await Promise.all([createImageBitmap(await (await fetch(imageUrl)).blob()),createImageBitmap(processed)]);
  try {
    await worker.setParameters({tessedit_pageseg_mode:'7'});
    for (const word of candidates) {
      const sx=original.width/adjusted.width, sy=original.height/adjusted.height;
      const x=Math.max(0,(word.bbox.x0-12)*sx), y=Math.max(0,(word.bbox.y0-10)*sy);
      const width=Math.min(original.width-x,(word.bbox.x1-word.bbox.x0+24)*sx), height=Math.min(original.height-y,(word.bbox.y1-word.bbox.y0+20)*sy);
      if (width<1 || height<1) continue;
      const canvas=document.createElement('canvas'); canvas.width=Math.ceil(width*3); canvas.height=Math.ceil(height*3);
      const ctx=canvas.getContext('2d'); if (!ctx) continue;
      ctx.drawImage(original,x,y,width,height,0,0,canvas.width,canvas.height);
      // Keep an original-color crop locally for human review before modifying pixels.
      word.originalCrop = canvas.toDataURL('image/png');
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
      let redCount=0;
      for(let i=0;i<pixels.data.length;i+=4){const r=pixels.data[i],g=pixels.data[i+1],b=pixels.data[i+2];if(r>150 && r>g*1.4 && r>b*1.4){redCount++;pixels.data[i]=255;pixels.data[i+1]=255;pixels.data[i+2]=255;}}
      word.redMark = redCount > 10;
      if (!word.redMark && word.confidence >= 85 && /^\d+(?:\.\d+)?$/.test(word.text.trim())) continue;
      ctx.putImageData(pixels,0,0);
      const alt=await withTimeout(worker.recognize(canvas),30000,'Crop recognition timed out.');
      const candidate=alt.data.text.trim();
      if (/^\d+(?:\.\d+)?$/.test(candidate) && candidate.length<=20) word.alternate=candidate;
    }
  } finally { await worker.setParameters({tessedit_pageseg_mode:'3'}); original.close(); adjusted.close(); }
}

async function recognizeImage(blob, getWorker, prepare, recordConfidence, recordWords) {
  const image = await imageAsJpeg(blob);
  const worker = await getWorker();
  const processed = await prepare(image.preview);
  const result = await withTimeout(worker.recognize(processed, {}, {blocks:true}), 90000, 'Reading this image took too long. Try a clearer or smaller file.');
  recordConfidence(result.data.confidence);
  try { await addAlternateReadings(worker, image.preview, processed, result.data.blocks); } catch { /* Initial OCR remains available. */ }
  recordWords(result.data.blocks);
  const text = result.data.text.trim();
  if (!text) throw new Error('No readable text found. Try a clearer image.');
  return { text, preview:image.preview, ocr:true };
}

async function readReport(file, context) {
  if (!file || file.size === 0 || file.size > MAX_FILE) throw new Error('Choose non-empty files with a combined size up to 15 MB.');
  const name = file.name.toLowerCase();
  if (/\.(jpg|jpeg|png)$/.test(name)) return recognizeImage(file, context.getWorker, context.prepare, context.recordConfidence, context.recordWords);
  if (name.endsWith('.docx')) {
    const mammoth = await import('mammoth/mammoth.browser');
    const result = await mammoth.extractRawText({ arrayBuffer:await file.arrayBuffer() });
    const text = result.value.trim();
    if (!text) throw new Error('No readable text was found in this Word document. Upload image-only documents as PDF or images.');
    if (text.length > MAX_TEXT) throw new Error('This document is too long. Split it into smaller reports.');
    return { text };
  }
  if (name.endsWith('.pdf')) {
    const pdfjs = await import('pdfjs-dist');
    const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const loadingTask = pdfjs.getDocument({ data:await file.arrayBuffer() });
    try {
      const pdf = await loadingTask.promise;
      const text = await extractPdfPages(pdf, {
        cancelled: context.cancelled,
        progress: context.progress,
        ocrPage: async page => {
          const base = page.getViewport({scale:1});
          const viewport = page.getViewport({scale:Math.min(3,2400/Math.max(base.width,base.height))});
          const canvas = document.createElement('canvas'); canvas.width=Math.ceil(viewport.width); canvas.height=Math.ceil(viewport.height);
          const canvasContext = canvas.getContext('2d');
          if (!canvasContext) throw new Error('Could not read a PDF page on this device.');
          await page.render({canvasContext,viewport}).promise;
          const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',0.85));
          if (!blob) throw new Error('Could not read a PDF page.');
          const image = await imageAsJpeg(blob);
          const worker = await context.getWorker();
          const processed = await context.prepare(image.preview);
          const result = await withTimeout(worker.recognize(processed, {}, {blocks:true}), 90000, 'Reading this PDF page took too long. Try a smaller batch.');
          context.recordConfidence(result.data.confidence);
          try { await addAlternateReadings(worker, image.preview, processed, result.data.blocks); } catch { /* Initial OCR remains available. */ }
          context.recordWords(result.data.blocks);
          const text = result.data.text || '';
          return text;
        },
      });
      return { text };
    } finally { await loadingTask.destroy(); }
  }
  throw new Error('Choose JPG, PNG, PDF or DOCX files. Older .doc files are not supported.');
}

export async function extractReports(files, progress = () => {}, options = {}) {
  if (!files.length || files.length > MAX_FILES || files.some(file => !file.size) || files.reduce((sum, file) => sum + file.size, 0) > MAX_FILE) throw new Error('Choose up to 10 non-empty files, 15 MB total.');
  let workerPromise;
  const confidences = [];
  const ocrPages = [];
  const reviewCrops = {};
  const recordWords = blocks => {
    const words = (blocks || []).flatMap(block => (block.paragraphs || []).flatMap(para => (para.lines || []).flatMap(line => line.words || [])))
      .filter(word => word.text?.trim() && word.bbox && Number.isFinite(word.confidence))
      .map((word,index) => { const cropId = word.originalCrop ? `${ocrPages.length}-${index}` : null; if (cropId) reviewCrops[cropId] = word.originalCrop; return {text:word.text.trim().slice(0,100),x0:word.bbox.x0,y0:word.bbox.y0,x1:word.bbox.x1,y1:word.bbox.y1,confidence:Math.max(0,Math.min(100,word.confidence)),alternate:word.alternate || null,crop_id:cropId,red_mark:!!word.redMark}; });
    ocrPages.push(words.slice(0, 5000));
  };
  let confidenceUnavailable = false;
  const recordConfidence = value => { if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100) confidences.push(value); else confidenceUnavailable = true; };
  const prepare = async dataUrl => {
    const token = await options.user.getIdToken();
    const blob = await (await fetch(dataUrl)).blob();
    const response = await fetch(`${BACKEND_URL}/api/lab-ocr-preprocess`, {method:'POST',headers:{'Content-Type':'image/jpeg',Authorization:`Bearer ${token}`},body:blob});
    if (!response.ok) throw new Error('Image preprocessing failed. Try a smaller or clearer report.');
    return response.blob();
  };
  const getWorker = () => {
    if (!workerPromise) {
      const start = import('tesseract.js').then(({ createWorker }) => createWorker('eng'));
      let expired = false;
      start.then(worker => { if (expired) worker.terminate(); }).catch(() => {});
      workerPromise = withTimeout(start, 30000, 'Text recognition could not start. Check your connection and try again.').catch(error => { expired = true; throw error; });
    }
    return workerPromise;
  };
  try {
    const sections = [];
    for (let i = 0; i < files.length; i++) {
      progress(`Reading file ${i + 1} of ${files.length}...`);
      const parsed = await readReport(files[i], { getWorker, prepare, recordConfidence, recordWords, cancelled: () => false, progress: (page,total) => progress(`Reading file ${i + 1} of ${files.length}, page ${page} of ${total}...`) });
      sections.push(`File ${i + 1}:\n${parsed.text}`);
      if (sections.join('\n\n').length > MAX_TEXT) throw new Error('Extracted text is too long. Split the reports into smaller batches.');
    }
    return {text:sections.join('\n\n'), ocrPages, reviewCrops, ocrConfidence:!confidenceUnavailable && confidences.length ? Math.min(...confidences) : null};
  } finally {
    if (workerPromise) try { const worker = await workerPromise; await worker.terminate(); } catch { /* Worker failed to initialize. */ }
  }
}
