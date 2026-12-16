import { describe, expect, it } from "vitest";
import { describeGreek, formatGreek, GREEK_KINDS } from "./greeks";

describe("describeGreek", () => {
  it("delta: gains vs loses with the live dollar amount", () => {
    expect(describeGreek("delta", 52.314)).toBe("Your position gains roughly $52.31 for every $1 the stock rises.");
    expect(describeGreek("delta", -18.5)).toBe("Your position loses roughly $18.50 for every $1 the stock rises, and gains about that much for every $1 it falls.");
  });

  it("theta: signed per-day decay", () => {
    expect(describeGreek("theta", -4.123)).toBe("Time decay changes your position value by -$4.12 per day if the stock stays flat.");
    expect(describeGreek("theta", 3.2)).toBe("Time decay changes your position value by +$3.20 per day if the stock stays flat, so waiting works for you.");
  });

  it("vega: per 1 volatility point, matching the slider's pts", () => {
    expect(describeGreek("vega", 11.2)).toBe("Your position gains about $11.20 for each 1 pt rise in volatility.");
    expect(describeGreek("vega", -7)).toBe("Your position loses about $7.00 for each 1 pt rise in volatility, and gains when volatility falls.");
  });

  it("gamma: how delta changes per $1", () => {
    expect(describeGreek("gamma", 3.98)).toContain("adds about $3.98 to your delta");
    expect(describeGreek("gamma", -2.5)).toContain("lowers your delta by about $2.50");
  });

  it("zero, negative zero, rounding-to-zero and non-finite values read naturally", () => {
    for (const k of GREEK_KINDS) {
      for (const v of [0, -0, 0.004, -0.004, Number.NaN, Number.POSITIVE_INFINITY]) {
        const line = describeGreek(k, v);
        expect(line).not.toMatch(/\$0\.00|-\$|NaN|Infinity/);
        expect(line).toMatch(/barely|stays about the same/);
      }
    }
  });

  it("expiration (t = 0): gamma, theta and vega say why they are zero", () => {
    expect(describeGreek("theta", 0, true)).toBe("At expiration there is no time value left to decay.");
    expect(describeGreek("vega", 0, true)).toBe("At expiration volatility no longer affects your position.");
    expect(describeGreek("gamma", 0, true)).toBe("At expiration your delta no longer shifts as the stock moves.");
    // An in-the-money call at expiry moves dollar for dollar with 100 shares.
    expect(describeGreek("delta", 100, true)).toBe("Your position gains roughly $100.00 for every $1 the stock rises.");
  });
});

describe("formatGreek", () => {
  it("adds units and never prints -$0.00", () => {
    expect(formatGreek("delta", 52.314)).toBe("+$52.31");
    expect(formatGreek("theta", -4.123)).toBe("-$4.12/day");
    expect(formatGreek("vega", 11.2)).toBe("+$11.20/pt");
    expect(formatGreek("gamma", -0.001)).toBe("$0.00");
    expect(formatGreek("theta", -0)).toBe("$0.00/day");
  });
});
