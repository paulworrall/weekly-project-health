/**
 * The week key shared with the Reporting Hub (decision log, 8 Dec 2026): "2026-W49", ISO 8601.
 * Checked against the test cases both apps share (tests/fixtures/week-key-vectors.json),
 * including the 53-week years and the turn of the year.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isoWeekOfDate, parseWeekKey, weekKey, weekRange, weeksInYear } from "@/lib/week";

const vectors = JSON.parse(
  readFileSync(path.join("tests", "fixtures", "week-key-vectors.json"), "utf8")
) as {
  dates: { date: string; key: string; monday: string }[];
  valid: string[];
  invalid: string[];
};

describe("the shared week key", () => {
  it.each(vectors.dates)("$date is in $key, which starts on $monday", ({ date, key, monday }) => {
    const ref = isoWeekOfDate(date);
    expect(weekKey(ref)).toBe(key);
    expect(weekRange(parseWeekKey(key)!).monday).toBe(monday);
  });

  it.each(vectors.valid)("accepts %s and writes it back the same", (key) => {
    const ref = parseWeekKey(key);
    expect(ref).not.toBeNull();
    expect(weekKey(ref!)).toBe(key);
  });

  it.each(vectors.invalid)("refuses %j", (key) => {
    expect(parseWeekKey(key)).toBeNull();
  });

  it("knows which years have 53 weeks", () => {
    expect([2020, 2024, 2025, 2026, 2027, 2032].map(weeksInYear)).toEqual([53, 52, 52, 53, 52, 53]);
  });
});
