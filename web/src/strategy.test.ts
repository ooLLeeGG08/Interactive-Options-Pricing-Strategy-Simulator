import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/templates.json";
import { legsLabel, roundStrike, strikeIncrement, templateLegs } from "./strategy";

describe("templateLegs", () => {
  // The same fixture is checked against strategies.strategy_strikes in tests/test_strategy_fixture.py,
  // so the client templates and the Python engine cannot drift apart.
  for (const [spot, byOutlook] of Object.entries(fixture as unknown as Record<string, Record<string, [string, number, number][]>>)) {
    for (const [outlook, expected] of Object.entries(byOutlook)) {
      it(`${outlook} at $${spot} matches the Python engine`, () => {
        const legs = templateLegs(outlook, Number(spot));
        expect(legs.map((l) => [l.type, l.position, l.strike])).toEqual(expected);
      });
    }
  }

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
