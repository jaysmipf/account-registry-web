// Day-based dates, like the app's DayDate: transactions are stored at noon local time so the day
// doesn't shift with time zones or daylight saving.

export const noon = (year, monthIndex, day) => new Date(year, monthIndex, day, 12);
export const normalize = (date) => noon(date.getFullYear(), date.getMonth(), date.getDate());
export const today = () => normalize(new Date());
export const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
export const startOfMonth = (date) => new Date(date.getFullYear(), date.getMonth(), 1);
export const daysInMonth = (date) => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();

export function addDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

/// Adds months, keeping the day when the month has it and using the month's last day otherwise
/// (Jan 31 + 1 month = Feb 28), like Calendar.date(byAdding: .month).
export function addMonths(date, months) {
  const result = new Date(date.getFullYear(), date.getMonth() + months, 1,
    date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
  result.setDate(Math.min(date.getDate(), daysInMonth(result)));
  return result;
}

/// Whole days from one date's day to another's.
export const daysBetween = (from, to) => Math.round((startOfDay(to) - startOfDay(from)) / 86_400_000);

/// yyyymm, the app's month keys for budgets.
export const monthKey = (date) => date.getFullYear() * 100 + date.getMonth() + 1;

/// "2027-01-15", matching the keys in a recurring item's scheduled amounts.
export function dayKey(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
