import { describe, expect, it } from "vitest";

function format(value: string, time: boolean, timeZone?: string) {
  const parsed = new Date(value);
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    ...(time ? { timeStyle: "short" as const } : {}),
    ...(timeZone ? { timeZone } : {}),
  }).format(parsed);
}

describe("When fallback", () => {
  it("formats a UTC fallback with a stable width", () => {
    const label = format("2026-03-15T18:30:00Z", false, "UTC");
    expect(label).toMatch(/Mar/);
    expect(label.length).toBeGreaterThan(6);
  });
});
