import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { colName, xlsx } from './xlsx';

describe('colName', () => {
  it('maps zero-based indexes to Excel column names', () => {
    expect(colName(0)).toBe('A');
    expect(colName(25)).toBe('Z');
    expect(colName(26)).toBe('AA');
    expect(colName(27)).toBe('AB');
    expect(colName(51)).toBe('AZ');
    expect(colName(52)).toBe('BA');
    expect(colName(701)).toBe('ZZ');
    expect(colName(702)).toBe('AAA');
  });
});

describe('xlsx', () => {
  it('writes a valid zip with workbook, relationship and worksheet parts', () => {
    const bytes = xlsx([
      {
        name: 'FLIPKART_BULK_READY',
        rows: [
          ['Seller SKU ID', 'Price', 'Title'],
          ['UT-TEE-0001', 499, 'Urban Thread <Tee> & "quotes"'],
        ],
      },
      { name: 'Summary', rows: [['Listings', 1]] },
    ]);
    expect(bytes).toBeInstanceOf(Uint8Array);
    // Zip local file header signature "PK\x03\x04"
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const files = unzipSync(bytes);
    const names = Object.keys(files).sort();
    expect(names).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);

    const wb = strFromU8(files['xl/workbook.xml']);
    expect(wb).toContain('name="FLIPKART_BULK_READY"');
    expect(wb).toContain('name="Summary"');

    const sheet1 = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet1).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve">Seller SKU ID</t></is></c>');
    expect(sheet1).toContain('<c r="B2"><v>499</v></c>');
    // XML special characters must be escaped.
    expect(sheet1).toContain('Urban Thread &lt;Tee&gt; &amp; &quot;quotes&quot;');
    expect(sheet1).not.toContain('<Tee>');
  });

  it('skips empty cells and non-finite numbers, and keeps numbers as numbers', () => {
    const files = unzipSync(xlsx([{ name: 'S', rows: [[null, undefined, '', 0, Number.NaN, 'x']] }]));
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<c r="D1"><v>0</v></c>');
    expect(sheet).toContain('<c r="F1" t="inlineStr"><is><t xml:space="preserve">x</t></is></c>');
    expect(sheet).not.toContain('r="A1"');
    expect(sheet).not.toContain('r="B1"');
    expect(sheet).not.toContain('r="E1"');
  });

  it('sanitises sheet names (invalid characters, >31 chars) and falls back to Sheet1 when empty', () => {
    const files = unzipSync(xlsx([]));
    const wb = strFromU8(files['xl/workbook.xml']);
    expect(wb).toContain('name="Sheet1"');

    const long = unzipSync(xlsx([{ name: 'Bad/[name]:*?\\' + 'x'.repeat(40), rows: [] }]));
    const wb2 = strFromU8(long['xl/workbook.xml']);
    const name = /name="([^"]+)"/.exec(wb2)?.[1] ?? '';
    expect(name.length).toBeLessThanOrEqual(31);
    for (const ch of ['[', ']', ':', '*', '?', '/', '\\']) expect(name.includes(ch), ch).toBe(false);
  });
});
