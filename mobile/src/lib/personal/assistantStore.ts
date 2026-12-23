/**
 * JARVIS ULTRA Phase 4 — Personal Assistant Suite Store:
 *  - To-Do & Shopping Lists
 *  - Birthdays & Important Dates
 *  - Expense Tracker (+ monthly summary)
 *  - Goals & Habit Tracker (+ streak calculator)
 *  - Voice Notes Metadata
 */
import { looksLikeSecret } from '../memory/brain';

export type TodoItem = { id: string; category: 'todo' | 'shopping'; text: string; done: boolean; created: number };
export type BirthdayItem = { id: string; name: string; month: number; day: number; note: string };
export type ExpenseItem = { id: string; amount: number; category: string; note: string; ts: number };
export type HabitItem = { id: string; title: string; targetPerWeek: number; doneDates: string[] };
export type VoiceNoteItem = { id: string; label: string; durationSec: number; mime: string; created: number; dataUrl: string; transcript: string };

const KEYS = {
  todos: 'jarvis.ultra.todos.v1',
  birthdays: 'jarvis.ultra.birthdays.v1',
  expenses: 'jarvis.ultra.expenses.v1',
  habits: 'jarvis.ultra.habits.v1',
  voiceNotes: 'jarvis.ultra.voiceNotes.v1',
};

function readArr<T>(key: string): T[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    const p = raw ? JSON.parse(raw) : [];
    return Array.isArray(p) ? (p as T[]) : [];
  } catch {
    return [];
  }
}

function writeArr<T>(key: string, rows: T[], cap = 150): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(rows.slice(0, cap)));
  } catch {
    /* ignore */
  }
}

const uid = (prefix: string): string => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

export const todayIsoDate = (d = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ---- To-Do & Shopping
export const loadTodos = (): TodoItem[] => readArr<TodoItem>(KEYS.todos);
export function addTodo(category: 'todo' | 'shopping', text: string): TodoItem {
  const clean = text.trim();
  if (!clean || looksLikeSecret(clean)) throw new Error('Invalid or sensitive item text.');
  const item: TodoItem = { id: uid('td'), category, text: clean, done: false, created: Date.now() };
  writeArr(KEYS.todos, [item, ...loadTodos()]);
  return item;
}
export const toggleTodo = (id: string): void => writeArr(KEYS.todos, loadTodos().map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
export const deleteTodo = (id: string): void => writeArr(KEYS.todos, loadTodos().filter((t) => t.id !== id));

// ---- Birthdays
export const loadBirthdays = (): BirthdayItem[] => readArr<BirthdayItem>(KEYS.birthdays);
export function addBirthday(name: string, month: number, day: number, note = ''): BirthdayItem {
  const item: BirthdayItem = {
    id: uid('bd'),
    name: name.trim(),
    month: Math.max(1, Math.min(12, Math.round(month))),
    day: Math.max(1, Math.min(31, Math.round(day))),
    note: note.trim(),
  };
  writeArr(KEYS.birthdays, [item, ...loadBirthdays()]);
  return item;
}
export const deleteBirthday = (id: string): void => writeArr(KEYS.birthdays, loadBirthdays().filter((b) => b.id !== id));

export function upcomingBirthdays(list: BirthdayItem[], withinDays = 30, now = new Date()): Array<BirthdayItem & { daysLeft: number }> {
  const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return list
    .map((b) => {
      let next = new Date(now.getFullYear(), b.month - 1, b.day).getTime();
      if (next < todayMid) next = new Date(now.getFullYear() + 1, b.month - 1, b.day).getTime();
      const daysLeft = Math.round((next - todayMid) / 86_400_000);
      return { ...b, daysLeft };
    })
    .filter((b) => b.daysLeft <= withinDays)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

// ---- Expenses
export const loadExpenses = (): ExpenseItem[] => readArr<ExpenseItem>(KEYS.expenses);
export function addExpense(amount: number, category: string, note = ''): ExpenseItem {
  const item: ExpenseItem = {
    id: uid('ex'),
    amount: Math.max(0, Number(amount) || 0),
    category: category.trim() || 'General',
    note: note.trim(),
    ts: Date.now(),
  };
  writeArr(KEYS.expenses, [item, ...loadExpenses()], 300);
  return item;
}
export const deleteExpense = (id: string): void => writeArr(KEYS.expenses, loadExpenses().filter((e) => e.id !== id));

export function monthlyExpenseTotal(list: ExpenseItem[], now = new Date()): { total: number; byCategory: Record<string, number> } {
  const m = now.getMonth();
  const y = now.getFullYear();
  let total = 0;
  const byCategory: Record<string, number> = {};
  for (const e of list) {
    const d = new Date(e.ts);
    if (d.getMonth() === m && d.getFullYear() === y) {
      total += e.amount;
      byCategory[e.category] = (byCategory[e.category] ?? 0) + e.amount;
    }
  }
  return { total: Math.round(total * 100) / 100, byCategory };
}

// ---- Habits & Goals
export const loadHabits = (): HabitItem[] => readArr<HabitItem>(KEYS.habits);
export function addHabit(title: string, targetPerWeek = 5): HabitItem {
  const item: HabitItem = { id: uid('hb'), title: title.trim(), targetPerWeek: Math.max(1, Math.min(7, targetPerWeek)), doneDates: [] };
  writeArr(KEYS.habits, [item, ...loadHabits()]);
  return item;
}
export function toggleHabitToday(id: string, today = todayIsoDate()): void {
  writeArr(
    KEYS.habits,
    loadHabits().map((h) => {
      if (h.id !== id) return h;
      const exists = h.doneDates.includes(today);
      return { ...h, doneDates: exists ? h.doneDates.filter((d) => d !== today) : [today, ...h.doneDates].slice(0, 120) };
    }),
  );
}
export const deleteHabit = (id: string): void => writeArr(KEYS.habits, loadHabits().filter((h) => h.id !== id));

export function computeHabitStreak(doneDates: string[], now = new Date()): number {
  const set = new Set(doneDates);
  let streak = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  while (set.has(todayIsoDate(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

// ---- Voice Notes (cap 10 clips to respect WebView localStorage limits)
export const loadVoiceNotes = (): VoiceNoteItem[] => readArr<VoiceNoteItem>(KEYS.voiceNotes);
export function saveVoiceNote(item: Omit<VoiceNoteItem, 'id' | 'created'>): VoiceNoteItem {
  const full: VoiceNoteItem = { ...item, id: uid('vn'), created: Date.now() };
  writeArr(KEYS.voiceNotes, [full, ...loadVoiceNotes()], 10);
  return full;
}
export const deleteVoiceNote = (id: string): void => writeArr(KEYS.voiceNotes, loadVoiceNotes().filter((v) => v.id !== id));
