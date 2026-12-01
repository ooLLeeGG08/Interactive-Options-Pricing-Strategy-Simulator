"""Headless smoke tests of the Streamlit app using streamlit.testing (offline data)."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from streamlit.testing.v1 import AppTest

APP = str(Path(__file__).resolve().parents[1] / "app.py")
OUTLOOKS = ["Steady Rise", "Big Move Either Way", "Stay in a Calm Range", "Crash Protection"]


@pytest.fixture
def app(monkeypatch):
    monkeypatch.setenv("TRADE_LAB_OFFLINE", "1")
    at = AppTest.from_file(APP, default_timeout=60)
    at.run()
    assert not at.exception, at.exception
    return at


def charts(at: AppTest) -> list[dict]:
    return [json.loads(el.proto.spec) for el in at.get("plotly_chart")]


def metrics(at: AppTest) -> dict[str, str]:
    return {m.label: m.value for m in at.metric}


def slider(at: AppTest, label_start: str):
    return next(s for s in at.sidebar.slider if s.label.startswith(label_start))


def button(at: AppTest, label_part: str):
    return next(b for b in at.sidebar.button if label_part in b.label)


def assert_clean(at: AppTest) -> None:
    assert not at.exception, at.exception
    for label, value in metrics(at).items():
        assert not re.search(r"nan|inf", value, re.IGNORECASE), f"{label} = {value}"
    for spec in charts(at):
        assert "Infinity" not in json.dumps(spec["data"])


def test_initial_load_offline(app):
    assert app.text_input[0].value == "AAPL"
    assert app.number_input[0].value == pytest.approx(185.0)
    assert app.number_input[1].value == pytest.approx(28.0)
    assert len(charts(app)) == 2
    assert {"Max risk / cost", "Max potential profit", "Break-even price(s)", "Simulated win rate"} <= set(metrics(app))
    assert_clean(app)


@pytest.mark.parametrize("timeframe", ["2 Weeks", "1 Month", "3 Months"])
@pytest.mark.parametrize("outlook", OUTLOOKS)
def test_every_outlook_and_timeframe(app, outlook, timeframe):
    app.radio(key="outlook").set_value(outlook)
    app.radio(key="timeframe").set_value(timeframe)
    app.run()
    assert_clean(app)
    m = metrics(app)
    assert m["Simulated win rate"].endswith("%")
    assert m["Break-even price(s)"].startswith("$")


def test_scenario_controls_update_charts_and_pnl(app):
    before_charts, before_pnl = charts(app), metrics(app)["Simulated P&L on day 0"]

    slider(app, "Target stock price").set_value(200.0)
    app.run()
    after_price = charts(app)
    assert after_price[0] != before_charts[0] and after_price[1] != before_charts[1]
    assert metrics(app)["Simulated P&L on day 0"] != before_pnl

    slider(app, "Fast-forward").set_value(20)
    app.run()
    after_time = charts(app)
    assert after_time[0] != after_price[0] and after_time[1] != after_price[1]
    assert "Simulated P&L on day 20" in metrics(app)

    slider(app, "Market mood").set_value(30)
    app.run()
    assert charts(app)[0] != after_time[0]
    assert_clean(app)


def test_monte_carlo_bands_do_not_change_with_scenario(app):
    def bands(spec):  # traces 1..5 are the percentile bands / median
        return [t["y"] for t in spec["data"][1:6]]

    base = bands(charts(app)[1])
    slider(app, "Market mood").set_value(25)
    slider(app, "Target stock price").set_value(170.0)
    app.run()
    assert bands(charts(app)[1]) == base


@pytest.mark.parametrize(
    "preset,price,days,iv",
    [("Earnings Drop", 166.5, 0, -15), ("Slow Grind", 196.1, 15, 0), ("Volatility Spike", 175.75, 0, 25), ("Reset", 185.0, 0, 0)],
)
def test_stress_presets(app, preset, price, days, iv):
    slider(app, "Fast-forward").set_value(7)
    app.run()
    button(app, preset).click()
    app.run()
    assert_clean(app)
    assert slider(app, "Target stock price").value == pytest.approx(price)
    assert slider(app, "Fast-forward").value == days
    assert slider(app, "Market mood").value == iv


def test_ticker_switch_and_manual_inputs(app):
    app.text_input(key="ticker").set_value("tsla")
    app.run()
    assert_clean(app)
    assert app.text_input(key="ticker").value == "TSLA"
    assert app.number_input(key="spot").value == pytest.approx(250.0)
    assert slider(app, "Target stock price").value == pytest.approx(250.0)

    app.number_input(key="spot").set_value(3.5)
    app.number_input(key="vol_pct").set_value(150.0)
    app.run()
    assert_clean(app)
    assert slider(app, "Target stock price").value == pytest.approx(3.5)


def test_invalid_ticker_keeps_previous_data(app):
    app.text_input(key="ticker").set_value("??!")
    app.run()
    assert not app.exception
    assert any("doesn't look like a ticker" in w.value for w in app.warning)
    assert app.number_input(key="spot").value == pytest.approx(185.0)
