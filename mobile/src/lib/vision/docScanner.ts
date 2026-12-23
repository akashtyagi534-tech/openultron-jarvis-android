/**
 * JARVIS ULTRA Phase 6 — Document Scanner Utilities:
 *  - Image brightness & Laplacian variance blur/sharpness quality checker
 *  - Pure-JS multi-page JPEG Images -> PDF 1.4 writer (zero external deps!)
 */
export type QualityReport = {
  meanBrightness: number; // 0..255
  sharpness: number; // Laplacian variance proxy
  verdict: 'sharp' | 'ok' | 'blurry' | 'dark' | 'overexposed';
  hint: string;
};

export function analyzeImageQuality(rgba: Uint8ClampedArray, width: number, height: number): QualityReport {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return { meanBrightness: 0, sharpness: 0, verdict: 'blurry', hint: 'Image too small to analyze.' };
  }
  const gray = new Float32Array(width * height);
  let sum = 0;
  for (let i = 0; i < width * height; i++) {
    const lum = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    gray[i] = lum;
    sum += lum;
  }
  const meanBrightness = Math.round((sum / (width * height)) * 10) / 10;

  let lapSum = 0;
  let lapSq = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const c = gray[y * width + x];
      const lap = gray[(y - 1) * width + x] + gray[(y + 1) * width + x] + gray[y * width + x - 1] + gray[y * width + x + 1] - 4 * c;
      lapSum += lap;
      lapSq += lap * lap;
      n++;
    }
  }
  const meanLap = n ? lapSum / n : 0;
  const variance = n ? Math.max(0, lapSq / n - meanLap * meanLap) : 0;
  const sharpness = Math.round(variance * 10) / 10;

  let verdict: QualityReport['verdict'] = 'ok';
  let hint = 'Document scan quality looks usable.';
  if (meanBrightness < 45) {
    verdict = 'dark';
    hint = 'Photo too dark — turn on flash or move to better light.';
  } else if (meanBrightness > 230) {
    verdict = 'overexposed';
    hint = 'Photo overexposed — reduce glare or flash.';
  } else if (sharpness < 80) {
    verdict = 'blurry';
    hint = 'Image looks blurry — hold phone steady and refocus.';
  } else if (sharpness >= 300) {
    verdict = 'sharp';
    hint = 'Crisp scan quality — great for OCR & PDF.';
  }
  return { meanBrightness, sharpness, verdict, hint };
}

export type JpegPage = { bytes: Uint8Array; width: number; height: number };

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((a, c) => a + c.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

/** Combine 1+ JPEG images into a valid multi-page PDF 1.4 document (A4 portrait fit). */
export function imagesToPdf(pages: JpegPage[]): Uint8Array {
  if (!pages.length) throw new Error('Kam se kam ek JPEG image add karo.');
  const objects: Uint8Array[] = [];
  const addObj = (body: Uint8Array): number => {
    objects.push(body);
    return objects.length;
  };
  addObj(enc('')); // 1: Catalog
  addObj(enc('')); // 2: Pages
  const pageIds: number[] = [];

  for (const p of pages) {
    const imgId = addObj(
      concatBytes([
        enc(`<< /Type /XObject /Subtype /Image /Width ${Math.max(1, Math.round(p.width))} /Height ${Math.max(1, Math.round(p.height))} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.byteLength} >>\nstream\n`),
        p.bytes,
        enc('\nendstream'),
      ]),
    );
    const pw = 595;
    const ph = 842;
    const scale = Math.min((pw - 36) / Math.max(1, p.width), (ph - 36) / Math.max(1, p.height));
    const dw = Math.round(p.width * scale);
    const dh = Math.round(p.height * scale);
    const dx = Math.round((pw - dw) / 2);
    const dy = Math.round((ph - dh) / 2);
    const cmd = `q ${dw} 0 0 ${dh} ${dx} ${dy} cm /Im0 Do Q`;
    const contentId = addObj(enc(`<< /Length ${cmd.length} >>\nstream\n${cmd}\nendstream`));
    const pageId = addObj(
      enc(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`),
    );
    pageIds.push(pageId);
  }

  objects[0] = enc('<< /Type /Catalog /Pages 2 0 R >>');
  objects[1] = enc(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);

  const chunks: Uint8Array[] = [enc('%PDF-1.4\n')];
  let len = chunks[0].byteLength;
  const offsets: number[] = [0];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(len);
    const header = enc(`${i + 1} 0 obj\n`);
    const footer = enc('\nendobj\n');
    chunks.push(header, objects[i], footer);
    len += header.byteLength + objects[i].byteLength + footer.byteLength;
  }

  const xrefPos = len;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(enc(xref));
  return concatBytes(chunks);
}
