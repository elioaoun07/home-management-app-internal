import { differenceInCalendarDays, parseISO } from "date-fns";

export function daysSinceMatch(timestamp: string | null | undefined, now: Date | null) {
  if (!timestamp || !now) return null;
  const days = differenceInCalendarDays(now, parseISO(timestamp));
  return Number.isFinite(days) ? Math.max(0, days) : null;
}

export function countAge(timestamp: string | null | undefined, now: Date | null) {
  if (!timestamp || !now) return null;
  const counted = parseISO(timestamp);
  const minutes = Math.max(0, Math.floor((now.getTime() - counted.getTime()) / 60000));
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${differenceInCalendarDays(now, counted)}d`;
}
