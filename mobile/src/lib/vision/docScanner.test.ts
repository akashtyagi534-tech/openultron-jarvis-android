import { describe, expect, it } from 'vitest';
import { analyzeImageQuality, imagesToPdf } from './docScanner';

describe('docScanner', () => {
  it('flags dark flat images and recognizes sharp checkerboard contrast', () => {
    const dark = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < dark.length; i += 4) {
      dark[i] = 10; dark[i + 1] = 10; dark[i + 2] = 10; dark[i + 3] = 255;
    }
    expect(analyzeImageQuality(dark, 8, 8).verdict).toBe('dark');

    const sharp = new Uint8ClampedArray(12 * 12 * 4);
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 12; x++) {
        const v = (x + y) % 2 === 0 ? 40 : 210;
        const i = (y * 12 + x) * 4;
        sharp[i] = v; sharp[i + 1] = v; sharp[i + 2] = v; sharp[i + 3] = 255;
      }
    }
    expect(analyzeImageQuality(sharp, 12, 12).verdict).toBe('sharp');
  });

  it('embeds JPEG pages into a valid multi-page PDF 1.4', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const pdf = imagesToPdf([{ bytes: fakeJpeg, width: 800, height: 600 }, { bytes: fakeJpeg, width: 600, height: 800 }]);
    const txt = new TextDecoder().decode(pdf);
    expect(txt.startsWith('%PDF-1.4\n')).toBe(true);
    expect(txt).toContain('/Count 2');
    expect(txt).toContain('/Filter /DCTDecode');
    expect(txt).toContain('%%EOF');
  });
});
