import { describe, expect, it } from 'vitest';
import { computeHabitStreak, monthlyExpenseTotal, todayIsoDate, upcomingBirthdays } from './assistantStore';

describe('assistantStore helpers', () => {
  it('computes upcoming birthdays within window including year wrap', () => {
    const now = new Date(2026, 11, 23);
    const list = [
      { id: '1', name: 'Asha', month: 12, day: 25, note: '' },
      { id: '2', name: 'Ravi', month: 1, day: 5, note: '' },
      { id: '3', name: 'Far', month: 6, day: 10, note: '' },
    ];
    const up = upcomingBirthdays(list, 20, now);
    expect(up.map((x) => x.name)).toEqual(['Asha', 'Ravi']);
    expect(up[0].daysLeft).toBe(2);
  });

  it('totals monthly expenses by category and computes habit streak', () => {
    const now = new Date(2026, 11, 23);
    const res = monthlyExpenseTotal(
      [
        { id: 'a', amount: 250, category: 'Food', note: '', ts: new Date(2026, 11, 10).getTime() },
        { id: 'b', amount: 150, category: 'Food', note: '', ts: new Date(2026, 11, 15).getTime() },
        { id: 'c', amount: 999, category: 'Rent', note: '', ts: new Date(2026, 10, 15).getTime() },
      ],
      now,
    );
    expect(res.total).toBe(400);
    expect(res.byCategory.Food).toBe(400);

    const d0 = todayIsoDate(now);
    const y1 = todayIsoDate(new Date(2026, 11, 22));
    const y2 = todayIsoDate(new Date(2026, 11, 21));
    expect(computeHabitStreak([d0, y1, y2], now)).toBe(3);
  });
});
