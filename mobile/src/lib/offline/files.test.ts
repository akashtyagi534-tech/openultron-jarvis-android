import { describe, expect, it } from 'vitest';
import { fileType, formatBytes, sanitizeFileName } from './files';

describe('offline file helpers', () => {
  it('strips folders and dangerous characters', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('C:\\\\Users\\\\me\\\\note.txt')).toBe('note.txt');
    expect(sanitizeFileName('bad<>:"|?*name.txt')).toBe('badname.txt');
    expect(sanitizeFileName('...hidden')).toBe('hidden');
    expect(sanitizeFileName('   ')).toBe('note.txt');
    expect(sanitizeFileName('x'.repeat(120)).length).toBe(80);
  });

  it('formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.00 MB');
    expect(formatBytes(-5)).toBe('0 B');
  });

  it('detects file types', () => {
    expect(fileType('a.txt')).toBe('Text');
    expect(fileType('a.json')).toBe('JSON');
    expect(fileType('a.csv')).toBe('CSV');
    expect(fileType('a.gz')).toBe('Gzip archive');
    expect(fileType('photo.png')).toBe('Image');
    expect(fileType('mystery')).toBe('File');
  });
});
