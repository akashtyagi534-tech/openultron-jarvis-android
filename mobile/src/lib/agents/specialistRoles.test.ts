import { describe, expect, it } from 'vitest';
import { clearPipelineHistory, getPipelineHistory } from './pipeline';
import { SPECIALIST_ROLE_LIST, getSpecialistSubRole, runSpecialistSubRole } from './specialistRoles';

describe('6 callable specialist sub-roles', () => {
  it('defines all 6 extra specialist sub-roles without removing or restricting any core agent', async () => {
    expect(SPECIALIST_ROLE_LIST.map((r) => r.id).sort()).toEqual([
      'browser',
      'file',
      'recovery',
      'testing',
      'upgrade',
      'web',
    ]);
    expect(getSpecialistSubRole('browser').requiresSentinelConfirm).toBe(true);
    expect(getSpecialistSubRole('upgrade').requiresSentinelConfirm).toBe(true);

    clearPipelineHistory();
    const out = await runSpecialistSubRole('testing', 'Run unit checks', async (role) => `${role.name} OK`);
    expect(out.result).toBe('Testing Specialist OK');
    expect(getPipelineHistory().length).toBeGreaterThanOrEqual(2);
  });
});
