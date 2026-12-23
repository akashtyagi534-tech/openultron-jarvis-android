/**
 * JARVIS ULTRA Phase 2 — Pure-JS Document & Archive Toolbox (reuses `fflate`).
 *
 * - ZIP create & safe extract (zip-slip protection + uncompressed size cap)
 * - OOXML readers: .docx, .xlsx (sharedStrings + inlineStr), .pptx
 * - Minimal valid .docx generator (Word / Google Docs / LibreOffice compatible)
 * - Minimal valid PDF 1.4 text document generator (multi-page, accurate xref)
 * - Size-first duplicate file grouping helper (hashes only size collisions!)
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export const MAX_EXTRACT_TOTAL_BYTES = 40 * 1024 * 1024;

export function sanitizeZipPath(raw: string): string | null {
  const norm = String(raw || '').replace(/\\/g, '/').trim();
  if (!norm || norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) return null;
  const parts = norm.split('/').filter((p) => p && p !== '.');
  if (!parts.length || parts.some((p) => p === '..')) return null;
  return parts.join('/');
}

export function createZip(entries: Record<string, Uint8Array>): Uint8Array {
  const clean: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(entries)) {
    const safe = sanitizeZipPath(k);
    if (safe) clean[safe] = v;
  }
  return zipSync(clean, { level: 6 });
}

export function extractZipSafe(
  archive: Uint8Array,
  maxTotalBytes = MAX_EXTRACT_TOTAL_BYTES,
): { files: Array<{ path: string; data: Uint8Array }>; skipped: string[] } {
  const raw = unzipSync(archive);
  const files: Array<{ path: string; data: Uint8Array }> = [];
  const skipped: string[] = [];
  let total = 0;

  for (const [name, data] of Object.entries(raw)) {
    if (name.endsWith('/')) continue;
    const safe = sanitizeZipPath(name);
    if (!safe) {
      skipped.push(name);
      continue;
    }
    total += data.byteLength;
    if (total > maxTotalBytes) {
      throw new Error(`Archive uncompressed size limit exceeded (${Math.round(maxTotalBytes / 1024 / 1024)} MB).`);
    }
    files.push({ path: safe, data });
  }
  return { files, skipped };
}

const xmlDecode = (s: string): string =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&amp;/g, '&');

const xmlEsc = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');

/** Read plain paragraphs from a .docx OOXML archive. */
export function readDocxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes);
  const doc = files['word/document.xml'];
  if (!doc) throw new Error('Invalid DOCX (missing word/document.xml).');
  const xml = strFromU8(doc);
  const paragraphs = xml.split(/<\/w:p>/i);
  const lines: string[] = [];
  for (const p of paragraphs) {
    const runs = [...p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi)].map((m) => xmlDecode(m[1]));
    const text = runs.join('').trim();
    if (text) lines.push(text);
  }
  return lines.join('\n');
}

/** Read sheet rows from a .xlsx archive (supports inlineStr, sharedStrings `s`, and numeric cells). */
export function readXlsxSheets(bytes: Uint8Array): Array<{ name: string; rows: string[][] }> {
  const files = unzipSync(bytes);
  const shared: string[] = [];
  if (files['xl/sharedStrings.xml']) {
    const sXml = strFromU8(files['xl/sharedStrings.xml']);
    for (const si of sXml.matchAll(/<si>([\s\S]*?)<\/si>/gi)) {
      const text = [...si[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)].map((m) => xmlDecode(m[1])).join('');
      shared.push(text);
    }
  }
  const sheetNames: string[] = [];
  if (files['xl/workbook.xml']) {
    const wb = strFromU8(files['xl/workbook.xml']);
    for (const m of wb.matchAll(/<sheet\b[^>]*name="([^"]+)"/gi)) sheetNames.push(xmlDecode(m[1]));
  }
  const sheetPaths = Object.keys(files)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/\d+/)?.[0] ?? '0', 10);
      const nb = parseInt(b.match(/\d+/)?.[0] ?? '0', 10);
      return na - nb;
    });

  return sheetPaths.map((path, idx) => {
    const xml = strFromU8(files[path]);
    const rows: string[][] = [];
    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
      const row: string[] = [];
      for (const cMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
        const attrs = cMatch[1];
        const inner = cMatch[2];
        const tAttr = attrs.match(/\bt="([^"]+)"/i)?.[1] ?? '';
        if (tAttr === 'inlineStr') {
          const val = [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)].map((m) => xmlDecode(m[1])).join('');
          row.push(val);
        } else {
          const v = inner.match(/<v>([\s\S]*?)<\/v>/i)?.[1] ?? '';
          if (tAttr === 's') row.push(shared[parseInt(v, 10)] ?? '');
          else row.push(xmlDecode(v));
        }
      }
      if (row.length) rows.push(row);
    }
    return { name: sheetNames[idx] || `Sheet${idx + 1}`, rows };
  });
}

/** Read text per slide from a .pptx archive. */
export function readPptxSlides(bytes: Uint8Array): Array<{ slide: number; text: string }> {
  const files = unzipSync(bytes);
  const paths = Object.keys(files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/\d+/)?.[0] ?? '0', 10);
      const nb = parseInt(b.match(/\d+/)?.[0] ?? '0', 10);
      return na - nb;
    });
  return paths.map((p, i) => {
    const xml = strFromU8(files[p]);
    const lines = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/gi)].map((m) => xmlDecode(m[1]).trim()).filter(Boolean);
    return { slide: i + 1, text: lines.join('\n') };
  });
}

/** Generate a valid .docx Word document from plain text paragraphs. */
export function generateDocx(title: string, body: string): Uint8Array {
  const paras = [title.trim(), ...body.split(/\r?\n/)].filter((l) => l.length > 0);
  const bodyXml = paras
    .map((line, i) =>
      i === 0
        ? `<w:p><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r></w:p>`
        : `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r></w:p>`,
    )
    .join('');
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '</Types>',
      ),
      '_rels/.rels': strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          '</Relationships>',
      ),
      'word/document.xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          `<w:body>${bodyXml}<w:sectPr/></w:body></w:document>`,
      ),
    },
    { level: 6 },
  );
}

const pdfEsc = (s: string): string =>
  s
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');

function wrapLines(text: string, maxChars = 84): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (const w of words) {
      if (!line) line = w;
      else if (line.length + 1 + w.length <= maxChars) line += ` ${w}`;
      else {
        out.push(line);
        line = w;
      }
    }
    if (line) out.push(line);
  }
  return out.length ? out : [''];
}

/** Generate a valid multi-page PDF 1.4 document using built-in Helvetica (ASCII/Latin-1). */
export function generateSimplePdf(title: string, body: string): Uint8Array {
  const lines = [title.trim(), '', ...wrapLines(body, 82)];
  const linesPerPage = 48;
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += linesPerPage) pages.push(lines.slice(i, i + linesPerPage));
  if (!pages.length) pages.push(['']);

  const objs: string[] = [];
  const addObj = (content: string): number => {
    objs.push(content);
    return objs.length;
  };

  // Object 1: Catalog, Object 2: Pages (placeholder), Object 3: Font
  addObj(''); // 1
  addObj(''); // 2
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds: number[] = [];

  for (const pageLines of pages) {
    const streamCmds = [
      'BT',
      '/F1 11 Tf',
      '46 760 Td',
      '15 TL',
      ...pageLines.map((l, idx) => `${idx === 0 ? '' : 'T* '}(${pdfEsc(l)}) Tj`),
      'ET',
    ].join('\n');
    const contentId = addObj(`<< /Length ${streamCmds.length} >>\nstream\n${streamCmds}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objs.length; i++) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xrefOffset = out.length;
  out += `xref\n0 ${objs.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return strToU8(out);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Size-first duplicate finder candidate grouping: only hash files that share an exact size! */
export function groupBySize<T extends { size: number }>(files: T[]): T[][] {
  const map = new Map<number, T[]>();
  for (const f of files) {
    if (f.size <= 0) continue;
    const list = map.get(f.size) ?? [];
    list.push(f);
    map.set(f.size, list);
  }
  return [...map.values()].filter((g) => g.length >= 2);
}

export function groupByHash<T extends { uri: string; size: number }>(
  items: Array<{ file: T; sha256: string }>,
): Array<{ sha256: string; size: number; files: T[] }> {
  const map = new Map<string, T[]>();
  for (const { file, sha256 } of items) {
    const list = map.get(sha256) ?? [];
    list.push(file);
    map.set(sha256, list);
  }
  return [...map.entries()]
    .filter(([, files]) => files.length >= 2)
    .map(([sha256, files]) => ({ sha256, size: files[0].size, files }));
}
