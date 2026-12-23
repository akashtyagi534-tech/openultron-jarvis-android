import { describe, expect, it } from 'vitest';
import { buildKnowledgeGraphFromItems } from './knowledgeGraph';

describe('knowledgeGraph', () => {
  it('links items to JARVIS hub and creates keyword cross-edges', () => {
    const g = buildKnowledgeGraphFromItems([
      { id: 'a', label: 'Cybersecurity Quiz', kind: 'plan' },
      { id: 'b', label: 'Cybersecurity Audit', kind: 'task' },
      { id: 'c', label: 'Grocery Milk', kind: 'habit' },
    ]);
    expect(g.nodes).toHaveLength(4);
    expect(g.edges.some((e) => e.reason === 'keyword' && e.from === 'a' && e.to === 'b')).toBe(true);
    expect(g.edges.some((e) => e.reason === 'keyword' && e.to === 'c')).toBe(false);
  });
});
