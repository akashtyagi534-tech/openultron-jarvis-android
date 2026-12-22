import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

vi.mock('../../plugins/brain-memory', () => ({
  BrainMemory: {
    putKnowledgeChunk: vi.fn(),
    listKnowledgeChunks: vi.fn(async () => ({ chunks: [] })),
    searchKnowledgeChunks: vi.fn(async () => ({ chunks: [] })),
    deleteKnowledgeChunk: vi.fn(),
    clearKnowledgeChunks: vi.fn(),
  },
}));

import {
  addKnowledgeDocument,
  chunkText,
  extractTextFromPdfBytes,
  searchKnowledgeContext,
  stripHtmlToText,
} from './rag';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Knowledge Base / RAG Trainer', () => {
  it('chunks long text cleanly with overlap and strips HTML scripts/tags', () => {
    const long = 'OWASP API Security check. '.repeat(60);
    const chunks = chunkText(long, 300, 50);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[0].length).toBeLessThanOrEqual(310);

    const clean = stripHtmlToText('<html><script>alert(1)</script><body><h1>Checklist</h1><p>Use HTTPS &amp; Auth</p></body></html>');
    expect(clean).toContain('Checklist');
    expect(clean).toContain('Use HTTPS & Auth');
    expect(clean).not.toContain('alert(1)');
  });

  it('extracts readable literal text from simple PDF streams', async () => {
    const rawPdf = '%PDF-1.4\nBT /F1 12 Tf (OWASP Top 10 defensive audit guide) Tj ET\n';
    const bytes = new TextEncoder().encode(rawPdf);
    const text = await extractTextFromPdfBytes(bytes);
    expect(text).toContain('OWASP Top 10 defensive audit guide');
  });

  it('indexes documents per agent and returns top matching RAG snippets with source citations', async () => {
    const count = await addKnowledgeDocument({
      title: 'owasp-guide.pdf',
      source: 'owasp-guide.pdf',
      text: 'OWASP Broken Access Control checklist: verify authorization server-side on every endpoint and log denied attempts.',
      tags: 'security owasp',
      agentId: 'spidey',
    });
    expect(count).toBe(1);

    const hit = await searchKnowledgeContext('Spidey mere PDF se OWASP access control checklist batao', 'spidey');
    expect(hit.sources).toEqual(['owasp-guide.pdf']);
    expect(hit.context).toContain('Broken Access Control');
  });
});
