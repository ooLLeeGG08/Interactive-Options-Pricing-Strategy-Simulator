import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/templates.json";
import { keepsOrder, scaleStrikes, legsLabel, maxStrike, roundStrike, stepStrike, strikeGroups, strikeIncrement, strikeStep, templateLegs, type LegSpec, type Mode } from "./strategy";

describe("templateLegs", () => {
  // The same fixture is checked against strategies.strategy_strikes in tests/test_strategy_fixture.py,
  // so the client templates and the Python engine cannot drift apart.
  type Fixture = Record<string, Record<Mode, Record<string, [string, number, number][]>>>;
  for (const [spot, byMode] of Object.entries(fixture as unknown as Fixture)) {
    for (const [mode, byOutlook] of Object.entries(byMode) as [Mode, Record<string, [string, number, number][]>][]) {
      for (const [outlook, expected] of Object.entries(byOutlook)) {
        it(`${outlook} (${mode}) at $${spot} matches the Python engine`, () => {
          const legs = templateLegs(outlook, Number(spot), mode);
          expect(legs.map((l) => [l.type, l.position, l.strike])).toEqual(expected);
        });
      }
    }
  }

  it("simple mode: one long leg for Steady Rise / Crash Protection, spreads elsewhere", () => {
    expect(templateLegs("Steady Rise", 100, "simple")).toEqual([{ type: "call", position: 1, strike: 100, quantity: 1 }]);
    expect(templateLegs("Crash Protection", 100, "simple")).toEqual([{ type: "put", position: 1, strike: 100, quantity: 1 }]);
    expect(templateLegs("Stay in a Calm Range", 100, "simple")).toHaveLength(4);
    expect(templateLegs("Big Move Either Way", 100, "simple")).toHaveLength(2);
  });

  it("rejects unknown outlooks", () => {
    expect(() => templateLegs("Moon", 100)).toThrow("Unknown outlook");
  });
});

describe("strike grid", () => {
  it("uses realistic increments", () => {
    expect([4.99, 5, 24.9, 25, 249, 250, 999, 1000].map(strikeIncrement)).toEqual([0.1, 0.5, 0.5, 1, 1, 5, 5, 10]);
    expect(() => strikeIncrement(0)).toThrow("positive finite");
    expect(() => strikeIncrement(Number.NaN)).toThrow("positive finite");
  });

  it("rounds to the grid and never below one increment", () => {
    expect(roundStrike(332.67, 5)).toBe(335);
    expect(roundStrike(0.01, 0.1)).toBe(0.1);
    expect(roundStrike(102.5, 1)).toBe(102); // ties to even, like Python
  });
});

describe("legsLabel", () => {
  it("labels 1, 2 and 4 legs", () => {
    expect(legsLabel(templateLegs("Steady Rise", 100))).toBe("Buy $100C / Sell $105C");
    expect(legsLabel(templateLegs("Big Move Either Way", 100))).toBe("Buy $100C + $100P");
    expect(legsLabel(templateLegs("Stay in a Calm Range", 100))).toBe("$90/$95P · $105/$110C");
    expect(legsLabel([{ type: "call", position: 1, strike: 100, quantity: 1 }])).toBe("Buy $100C");
  });
});

describe("strike steppers", () => {
  const OUTLOOKS = ["Steady Rise", "Big Move Either Way", "Stay in a Calm Range", "Crash Protection"];
  const single = (type: "call" | "put"): LegSpec[] => [{ type, position: 1, strike: 100, quantity: 1 }];

  it("scales the step with the stock price", () => {
    expect([4, 9.99, 10, 49, 50, 199, 200, 3000].map(strikeStep)).toEqual([0.5, 0.5, 1, 1, 5, 5, 10, 10]);
  });

  it("groups shared strikes (straddle) and orders the condor", () => {
    expect(strikeGroups(templateLegs("Big Move Either Way", 100))).toEqual([{ strike: 100, legs: [0, 1] }]);
    expect(strikeGroups(templateLegs("Stay in a Calm Range", 100)).map((g) => g.strike)).toEqual([90, 95, 105, 110]);
    expect(strikeGroups(templateLegs("Crash Protection", 100)).map((g) => g.legs)).toEqual([[1], [0]]);
  });

  it("moves each strike independently", () => {
    const bearPut = templateLegs("Crash Protection", 100); // long 100P, short 92P
    const lowered = stepStrike(bearPut, 0, -1, 100)!;
    expect(lowered.map((l) => l.strike)).toEqual([100, 87]);
    expect(stepStrike(lowered, 1, 1, 100)!.map((l) => l.strike)).toEqual([105, 87]);
  });

  it("bull call: clamps one grid step below the short strike, then disables", () => {
    const legs: LegSpec[] = [
      { type: "call", position: 1, strike: 100, quantity: 1 },
      { type: "call", position: -1, strike: 103, quantity: 1 },
    ];
    const up = stepStrike(legs, 0, 1, 100)!;
    expect(up.map((l) => l.strike)).toEqual([102, 103]);
    expect(stepStrike(up, 0, 1, 100)).toBeNull();
    expect(stepStrike(up, 1, -1, 100)).toBeNull();
  });

  it("iron condor: inner strikes can close in but never touch", () => {
    let legs = templateLegs("Stay in a Calm Range", 100);
    for (let k = 0; k < 10; k++) legs = stepStrike(legs, 1, 1, 100) ?? legs; // short put up
    for (let k = 0; k < 10; k++) legs = stepStrike(legs, 2, -1, 100) ?? legs; // short call down
    expect(legs.map((l) => l.strike)).toEqual([90, 104, 105, 110]); // short put stops at $104, short call cannot move down
    expect(keepsOrder(legs, templateLegs("Stay in a Calm Range", 100))).toBe(true);
  });

  it("single leg: one stepper, limited only by the price bounds", () => {
    let legs = single("call");
    expect(strikeGroups(legs)).toHaveLength(1);
    for (let k = 0; k < 100; k++) legs = stepStrike(legs, 0, -1, 100) ?? legs;
    expect(legs[0].strike).toBe(1);
    expect(stepStrike(legs, 0, -1, 100)).toBeNull();
    for (let k = 0; k < 100; k++) legs = stepStrike(legs, 0, 1, 100) ?? legs;
    expect(legs[0].strike).toBe(maxStrike(100));
    expect(stepStrike(legs, 0, 1, 100)).toBeNull();
  });

  it("an invalid group index is a no-op", () => {
    expect(stepStrike(single("put"), 3, 1, 100)).toBeNull();
  });

  it("no sequence of clicks breaks the order (randomised, every structure, several prices)", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const spot of [3.37, 23, 100, 323.67, 1234.5]) {
      for (const reference of [...OUTLOOKS.map((o) => templateLegs(o, spot)), single("call"), single("put")]) {
        let legs = reference;
        const n = strikeGroups(reference).length;
        for (let k = 0; k < 400; k++) {
          const next = stepStrike(legs, Math.floor(rand() * n), rand() < 0.5 ? -1 : 1, spot);
          if (next) legs = next;
          expect(keepsOrder(legs, reference)).toBe(true);
          expect(strikeGroups(legs)).toHaveLength(n);
        }
      }
    }
  });
});

describe("scaleStrikes", () => {
  const bull = templateLegs("Steady Rise", 100); // 100 / 105

  it("scales by newPrice / oldPrice and rounds to the new grid", () => {
    expect(scaleStrikes(bull, 100, 332.67).map((l) => l.strike)).toEqual([335, 350]); // $5 grid above $250
    expect(scaleStrikes(templateLegs("Stay in a Calm Range", 100), 100, 3.37).map((l) => l.strike)).toEqual([3, 3.2, 3.5, 3.7]);
    expect(scaleStrikes([{ type: "put", position: 1, strike: 100, quantity: 1 }], 100, 118.86)[0].strike).toBe(119);
  });

  it("is a no-op at the same price and round-trips cleanly", () => {
    expect(scaleStrikes(bull, 100, 100)).toEqual(bull);
    expect(scaleStrikes(scaleStrikes(bull, 100, 200), 200, 100)).toEqual(bull);
  });

  it("nudges strikes apart when rounding would collapse them", () => {
    const tight: LegSpec[] = [
      { type: "call", position: 1, strike: 100, quantity: 1 },
      { type: "call", position: -1, strike: 101, quantity: 1 },
    ];
    // 100 -> 250 and 101 -> 252.5, which rounds back to 250 on the $5 grid.
    expect(scaleStrikes(tight, 100, 250).map((l) => l.strike)).toEqual([250, 255]);
  });

  it("keeps the straddle's shared strike shared", () => {
    const s = scaleStrikes(templateLegs("Big Move Either Way", 100), 100, 323.99);
    expect(s[0].strike).toBe(s[1].strike);
  });

  it("preserves every structure's order across many prices", () => {
    for (const o of ["Steady Rise", "Big Move Either Way", "Stay in a Calm Range", "Crash Protection"]) {
      const reference = templateLegs(o, 100);
      for (const p of [0.6, 1.2, 3.37, 9.99, 24.9, 25, 49, 118.86, 249.5, 250, 323.67, 999, 1000, 5400]) {
        const scaled = scaleStrikes(reference, 100, p);
        expect(keepsOrder(scaled, reference)).toBe(true);
        for (const l of scaled) expect(Math.abs(l.strike / strikeIncrement(p) - Math.round(l.strike / strikeIncrement(p)))).toBeLessThan(1e-6);
      }
    }
  });

  it("rejects bad prices", () => {
    expect(() => scaleStrikes(bull, 0, 100)).toThrow("positive finite");
    expect(() => scaleStrikes(bull, 100, Number.NaN)).toThrow("positive finite");
  });
});
