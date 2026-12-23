import { describe, expect, it } from 'vitest';
import { matchesCondition, matchesRule, type AutomationRule, type RuleContext } from './rulesEngine';

const ctx: RuleContext = {
  batteryPct: 14,
  charging: false,
  networkType: 'wifi',
  notificationText: 'Urgent server alert',
  hour: 23,
};

describe('rulesEngine', () => {
  it('evaluates battery, charging, network, keyword, and wrap-around hour windows', () => {
    expect(matchesCondition({ kind: 'battery_below', value: '20' }, ctx)).toBe(true);
    expect(matchesCondition({ kind: 'battery_charging', value: 'false' }, ctx)).toBe(true);
    expect(matchesCondition({ kind: 'network_type', value: 'wifi' }, ctx)).toBe(true);
    expect(matchesCondition({ kind: 'notif_keyword', value: 'urgent' }, ctx)).toBe(true);
    expect(matchesCondition({ kind: 'hour_window', value: '22-6' }, ctx)).toBe(true);
    expect(matchesCondition({ kind: 'hour_window', value: '8-18' }, ctx)).toBe(false);
  });

  it('supports AND / OR compound conditions', () => {
    const ruleAnd: AutomationRule = {
      id: '1',
      name: 'test',
      enabled: true,
      trigger: { kind: 'battery_below', value: '20' },
      extraOp: 'AND',
      extraCondition: { kind: 'network_type', value: 'cellular' },
      action: 'notify_log',
      actionText: 'hi',
      cooldownMin: 10,
      lastRunAt: 0,
    };
    expect(matchesRule(ruleAnd, ctx)).toBe(false);
    expect(matchesRule({ ...ruleAnd, extraOp: 'OR' }, ctx)).toBe(true);
  });
});
