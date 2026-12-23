/**
 * 6 Callable Specialist Sub-Roles inside the JARVIS ULTRA orchestrator.
 *
 * IMPORTANT: All 9 core agents (`Jarvis`, `Ultron`, `Spidey`, `Thunder`, `Vision`,
 * `Hacker`, `Biz`, `Sentinel`, `Dilruba` + pink holographic avatar + Voice ID
 * `06llJPvI62CjqSWOX9Gp`) stay 100% UNRESTRICTED with full shared tool access.
 *
 * These 6 extra specialist sub-roles cleanly cover the 15-role architecture in
 * Section 18 without breaking or restricting any of the 9 core agents.
 */
import type { AgentId } from './registry';
import type { RoutingMode } from '../ai/router';
import { agentPipeline } from './pipeline';

export type SpecialistRoleId = 'browser' | 'file' | 'web' | 'upgrade' | 'testing' | 'recovery';

export type SpecialistSubRole = {
  id: SpecialistRoleId;
  name: string;
  hostAgent: AgentId;
  responsibility: string;
  systemPrompt: string;
  preferredRouting: RoutingMode;
  requiresSentinelConfirm: boolean;
};

export const SPECIALIST_SUB_ROLES: Record<SpecialistRoleId, SpecialistSubRole> = {
  browser: {
    id: 'browser',
    name: 'Browser Specialist',
    hostAgent: 'spidey',
    responsibility: 'Website navigation, structured form preparation, multi-tab reading, and link extraction (never bypasses CAPTCHA/auth).',
    systemPrompt:
      'SUB-ROLE: Browser Specialist. Help inspect websites, prepare online form drafts safely, extract structured links/info, and ALWAYS stop for Boss confirmation before submitting any form or login.',
    preferredRouting: 'fast',
    requiresSentinelConfirm: true,
  },
  file: {
    id: 'file',
    name: 'File Specialist',
    hostAgent: 'hacker',
    responsibility: 'Document reading, PDF/DOCX/XLSX/TXT/JSON extraction, ZIP compression/archiving, duplicate detection, and backup planning.',
    systemPrompt:
      'SUB-ROLE: File Specialist. Handle document summaries, archive organization, duplicate detection, and safe backup plans. Always require confirmation before deleting files.',
    preferredRouting: 'fast',
    requiresSentinelConfirm: true,
  },
  web: {
    id: 'web',
    name: 'Web Research Specialist',
    hostAgent: 'jarvis',
    responsibility: 'Deep search comparison, product price research, government service lookup, and cited research synthesis.',
    systemPrompt:
      'SUB-ROLE: Web Research Specialist. Synthesize concise cited research reports, compare multiple sources objectively, flag uncertainty, and never fabricate URLs or prices.',
    preferredRouting: 'powerful',
    requiresSentinelConfirm: false,
  },
  upgrade: {
    id: 'upgrade',
    name: 'Upgrade Specialist',
    hostAgent: 'ultron',
    responsibility: 'Self-audit, upgrade proposals, dependency checks, diff review, backup/rollback verification (no unapproved merges).',
    systemPrompt:
      'SUB-ROLE: Upgrade Specialist. Produce structured upgrade proposals listing changes, benefits, risks, dependencies, permissions, effort, backup status, and tests. NEVER bypass Sentinel or auto-merge.',
    preferredRouting: 'powerful',
    requiresSentinelConfirm: true,
  },
  testing: {
    id: 'testing',
    name: 'Testing Specialist',
    hostAgent: 'ultron',
    responsibility: 'Unit test generation, regression matrices, build-error triage, and edge-case verification.',
    systemPrompt:
      'SUB-ROLE: Testing Specialist. Design thorough edge-case unit tests, verify compilation/runtime failure causes, and report exact pass/fail evidence honestly.',
    preferredRouting: 'powerful',
    requiresSentinelConfirm: false,
  },
  recovery: {
    id: 'recovery',
    name: 'Recovery Specialist',
    hostAgent: 'sentinel',
    responsibility: 'Error analysis, retry backoff, fallback routing, rollback checklists, and safe failure containment.',
    systemPrompt:
      'SUB-ROLE: Recovery Specialist. Diagnose failed steps rapidly, prevent cascading failures across agents, propose safe retries or rollback steps, and preserve user data.',
    preferredRouting: 'fast',
    requiresSentinelConfirm: false,
  },
};

export const SPECIALIST_ROLE_LIST: SpecialistSubRole[] = Object.values(SPECIALIST_SUB_ROLES);

export function getSpecialistSubRole(id: SpecialistRoleId): SpecialistSubRole {
  return SPECIALIST_SUB_ROLES[id];
}

/**
 * Invoke any of the 6 specialist sub-roles through the existing `agentPipeline`
 * event bus, hosted by its paired core agent without restricting core agents.
 */
export async function runSpecialistSubRole<T>(
  roleId: SpecialistRoleId,
  goal: string,
  executor: (role: SpecialistSubRole) => Promise<T>,
): Promise<{ role: SpecialistSubRole; result: T }> {
  const role = SPECIALIST_SUB_ROLES[roleId];
  agentPipeline.emit({
    agent: role.hostAgent,
    fromAgent: 'jarvis',
    label: `[${role.name}] ${goal.slice(0, 64)}`,
    status: 'working',
  });
  try {
    const result = await executor(role);
    agentPipeline.emit({
      agent: role.hostAgent,
      label: `[${role.name}] Done`,
      status: 'done',
    });
    return { role, result };
  } catch (e) {
    agentPipeline.emit({
      agent: 'sentinel',
      fromAgent: role.hostAgent,
      label: `[${role.name}] Failed — Recovery engaged`,
      detail: e instanceof Error ? e.message : String(e),
      status: 'error',
    });
    throw e;
  }
}
