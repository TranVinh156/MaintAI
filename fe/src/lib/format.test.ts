import { describe, expect, it } from 'vitest';
import {
  addDays, formatDate, formatDateTime, formatDayShort, formatMinutes, fromLocalInput, parseDateKey, toDateKey, toLocalInput,
  weekStart,
} from './format';

// Bậc 1 — unit: tiện ích ngày giờ của lịch ca (giờ địa phương, không lệch múi giờ như toISOString).
describe('date keys', () => {
  it('round-trips local dates', () => {
    expect(toDateKey(parseDateKey('2026-11-04'))).toBe('2026-11-04');
    expect(toDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('finds Monday of the week (week starts on Monday, Sunday belongs to previous week)', () => {
    expect(weekStart('2026-11-04')).toBe('2026-11-02'); // thứ Tư
    expect(weekStart('2026-11-02')).toBe('2026-11-02'); // thứ Hai
    expect(weekStart('2026-11-08')).toBe('2026-11-02'); // Chủ nhật
  });
});

describe('display formats', () => {
  it('formats day labels in Vietnamese', () => {
    expect(formatDayShort('2026-11-02')).toBe('T2 02/11');
    expect(formatDayShort('2026-11-08')).toBe('CN 08/11');
  });

  it('formats dates and handles empty values', () => {
    expect(formatDate('2026-11-03')).toBe('03/11/2026');
    expect(formatDate('2026-11-03T10:00:00Z')).toBe('03/11/2026');
    expect(formatDate(null)).toBe('—');
    expect(formatDateTime(undefined)).toBe('—');
  });

  it('formats date-time in local time', () => {
    const local = new Date(2026, 10, 3, 14, 5);
    expect(formatDateTime(local.toISOString())).toBe('14:05 03/11');
  });

  it.each([
    [null, '—'], [0, '0 phút'], [45, '45 phút'], [60, '1 giờ'], [95, '1 giờ 35 phút'], [125, '2 giờ 5 phút'],
  ])('formatMinutes(%s) = %s', (input, expected) => {
    expect(formatMinutes(input)).toBe(expected);
  });
});

describe('datetime-local input', () => {
  it('converts ISO to input value and back', () => {
    const iso = new Date(2026, 10, 4, 7, 30).toISOString();
    const local = toLocalInput(iso);
    expect(local).toBe('2026-11-04T07:30');
    expect(fromLocalInput(local)).toBe(iso);
  });

  it('keeps empty values empty', () => {
    expect(toLocalInput(null)).toBe('');
    expect(fromLocalInput('')).toBeNull();
  });
});
