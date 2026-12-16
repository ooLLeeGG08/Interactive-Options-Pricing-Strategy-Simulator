"""The web client builds strategy templates in TypeScript (web/src/strategy.ts).

Both sides test against the same fixture so they cannot drift apart.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from strategies import strategy_strikes

FIXTURE = json.loads((Path(__file__).resolve().parents[1] / "web/src/__fixtures__/templates.json").read_text())


@pytest.mark.parametrize("spot", list(FIXTURE))
def test_python_templates_match_shared_fixture(spot):
    for outlook, expected in FIXTURE[spot].items():
        got = [[t, p, k] for t, p, k in strategy_strikes(outlook, float(spot))]
        assert got == expected, (spot, outlook)
