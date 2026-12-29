import { describe, expect, it } from "vitest";
import { yearTabs } from "./year-tabs";

describe("yearTabs", () => {
  it("בדצמבר מוסיף כבר את השנה הבאה, מהחדשה לישנה", () => {
    expect(yearTabs([2025, 2026, 2025], new Date("2026-12-29T10:00:00Z"))).toEqual([2027, 2026, 2025]);
  });

  it("לפני דצמבר לא מוסיף את השנה הבאה", () => {
    expect(yearTabs([2025], new Date("2026-11-30T10:00:00Z"))).toEqual([2026, 2025]);
  });

  it("בתחילת שנה השנה הנוכחית מופיעה גם בלי נתונים", () => {
    expect(yearTabs([2026], new Date("2027-01-01T10:00:00Z"))).toEqual([2027, 2026]);
  });

  it("בלי נתונים בכלל מחזיר את השנה הנוכחית", () => {
    expect(yearTabs([], new Date("2026-06-15T10:00:00Z"))).toEqual([2026]);
  });

  it("קובע את השנה לפי שעון ישראל: 1 בינואר ב-00:30 הוא עדיין 31 בדצמבר ב-UTC", () => {
    expect(yearTabs([], new Date("2026-12-31T22:30:00Z"))).toEqual([2027]);
  });
});
