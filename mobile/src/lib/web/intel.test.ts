import { describe, expect, it } from 'vitest';
import {
  buildFormPreview,
  extractYoutubeVideoId,
  isSafeHttpUrl,
  parseYoutubeCaptionXml,
  stripHtmlToText,
} from './intel';

describe('web intel', () => {
  it('strips HTML scripts/styles and extracts title, headings, and prices', () => {
    const out = stripHtmlToText(
      '<html><head><title>Phone Deal</title><style>.x{}</style></head><body><h1>Best Phone</h1><script>alert(1)</script><p>Price is ₹14,999 today &amp; free delivery.</p></body></html>',
    );
    expect(out.title).toBe('Phone Deal');
    expect(out.headings).toEqual(['Best Phone']);
    expect(out.prices).toContain('₹14,999');
    expect(out.text).not.toContain('alert(1)');
    expect(out.text).toContain('today & free delivery');
  });

  it('validates http(s) URLs only', () => {
    expect(isSafeHttpUrl('https://example.com')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
  });

  it('extracts YouTube video IDs and parses caption XML', () => {
    expect(extractYoutubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYoutubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10')).toBe('dQw4w9WgXcQ');
    expect(extractYoutubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYoutubeVideoId('invalid')).toBeNull();
    expect(parseYoutubeCaptionXml('<transcript><text start="0" dur="2">Hello &amp; welcome</text><text start="2" dur="2">Boss</text></transcript>')).toBe(
      'Hello & welcome Boss',
    );
  });

  it('flags sensitive fields inside form-fill previews', () => {
    const preview = buildFormPreview('https://example.com/form', [
      { label: 'Full Name', value: 'Akash' },
      { label: 'OTP Code', value: '1234' },
    ]);
    expect(preview.requiresConfirm).toBe(true);
    expect(preview.fields[1].sensitive).toBe(true);
    expect(preview.warnings.length).toBe(1);
  });
});
