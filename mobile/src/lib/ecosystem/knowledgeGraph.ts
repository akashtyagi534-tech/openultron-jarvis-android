/**
 * JARVIS ULTRA Phase 7 — Local Knowledge Graph Builder.
 * Connects tasks, rules, habits, learning plans, social drafts & custom skills
 * into an interactive SVG node/edge graph with zero external graph libraries.
 */
import { loadTaskQueue } from '../agents/taskQueue';
import { loadSmartRules } from '../automation/rulesEngine';
import { loadHabits } from '../personal/assistantStore';
import { loadLearningPlans } from '../learning/studio';
import { loadContentCalendar } from '../social/adapters';
import { loadCustomSkills } from './customSkills';

export type GraphNodeKind = 'hub' | 'task' | 'rule' | 'habit' | 'plan' | 'post' | 'skill';

export type GraphNode = {
  id: string;
  label: string;
  kind: GraphNodeKind;
  x: number;
  y: number;
};

export type GraphEdge = { from: string; to: string; reason: 'hub' | 'keyword' };

export type KnowledgeGraph = {
  nodes: GraphNode[];
  edges: GraphEdge[];
};

const STOP = new Set(['with', 'from', 'that', 'this', 'your', 'karo', 'karke', 'mein', 'daily', 'mode', 'plan', 'task']);

const keywords = (s: string): string[] =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !STOP.has(w));

export function buildKnowledgeGraphFromItems(
  items: Array<{ id: string; label: string; kind: Exclude<GraphNodeKind, 'hub'> }>,
): KnowledgeGraph {
  const cx = 160;
  const cy = 120;
  const hub: GraphNode = { id: 'hub:jarvis', label: 'JARVIS', kind: 'hub', x: cx, y: cy };
  const limited = items.slice(0, 18);
  const nodes: GraphNode[] = [hub];
  const edges: GraphEdge[] = [];

  limited.forEach((it, idx) => {
    const angle = (idx / Math.max(1, limited.length)) * Math.PI * 2 - Math.PI / 2;
    const radius = idx % 2 === 0 ? 88 : 66;
    nodes.push({
      id: it.id,
      label: it.label.slice(0, 16),
      kind: it.kind,
      x: Math.round(cx + Math.cos(angle) * radius),
      y: Math.round(cy + Math.sin(angle) * radius),
    });
    edges.push({ from: hub.id, to: it.id, reason: 'hub' });
  });

  // Link pairs that share a meaningful keyword.
  for (let i = 0; i < limited.length; i++) {
    const k1 = new Set(keywords(limited[i].label));
    if (!k1.size) continue;
    for (let j = i + 1; j < limited.length; j++) {
      if (keywords(limited[j].label).some((w) => k1.has(w))) {
        edges.push({ from: limited[i].id, to: limited[j].id, reason: 'keyword' });
      }
    }
  }
  return { nodes, edges };
}

export function buildLocalKnowledgeGraph(): KnowledgeGraph {
  const items: Array<{ id: string; label: string; kind: Exclude<GraphNodeKind, 'hub'> }> = [];
  for (const t of loadTaskQueue().slice(0, 4)) items.push({ id: `t:${t.id}`, label: t.title, kind: 'task' });
  for (const r of loadSmartRules().slice(0, 4)) items.push({ id: `r:${r.id}`, label: r.name, kind: 'rule' });
  for (const h of loadHabits().slice(0, 3)) items.push({ id: `h:${h.id}`, label: h.title, kind: 'habit' });
  for (const p of loadLearningPlans().slice(0, 3)) items.push({ id: `p:${p.id}`, label: p.topic, kind: 'plan' });
  for (const c of loadContentCalendar().slice(0, 2)) items.push({ id: `c:${c.id}`, label: c.title, kind: 'post' });
  for (const s of loadCustomSkills().slice(0, 2)) items.push({ id: `s:${s.id}`, label: s.name, kind: 'skill' });
  return buildKnowledgeGraphFromItems(items);
}
