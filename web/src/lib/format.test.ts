import { describe, expect, it } from "vitest";
import {
  daysUntil,
  formatLatencyMs,
  formatNanosecondsDuration,
  formatPercent,
  formatRate,
} from "./format";

describe("format utilities", () => {
  it("formats nanoseconds durations cleanly", () => {
    expect(formatNanosecondsDuration(500_000_000)).toBe("500ms");
    expect(formatNanosecondsDuration(45_000_000_000)).toBe("45s");
    expect(formatNanosecondsDuration(3_720_000_000_000)).toBe("1h 2m");
    expect(formatNanosecondsDuration(90_000_000_000_000)).toBe("1d 1h");
  });

  it("formats rates, percentages, and latencies", () => {
    expect(formatRate(0)).toBe("0");
    expect(formatRate(2.45)).toBe("2.5");
    expect(formatRate(1284.2)).toBe("1,284");
    expect(formatPercent(0.9999)).toBe("100%");
    expect(formatPercent(0.984)).toBe("98.4%");
    expect(formatLatencyMs(12.34)).toBe("12.3 ms");
    expect(formatLatencyMs(null)).toBe("—");
  });

  it("computes days until expiry", () => {
    const now = Date.UTC(2026, 5, 1, 0, 0, 0);
    const future = new Date(now + 15 * 86400 * 1000).toISOString();
    expect(daysUntil(future, now)).toBe(15);
  });
});
