import { appDateStr, isoDateParts } from "./dates";

/**
 * השנים שמוצגות כלשוניות, מהחדשה לישנה: כל שנה שיש בה נתונים, תמיד גם השנה הנוכחית,
 * ומתחילת דצמבר גם השנה הבאה - כדי שהלשונית תהיה מוכנה לפני שנרשם בה משהו.
 */
export function yearTabs(dataYears: Iterable<number>, now: Date = new Date()): number[] {
  const { year, month } = isoDateParts(appDateStr(now));
  const years = new Set(dataYears).add(year);
  if (month === 12) years.add(year + 1);
  return Array.from(years).sort((a, b) => b - a);
}
