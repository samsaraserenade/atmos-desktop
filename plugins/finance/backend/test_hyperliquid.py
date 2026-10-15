"""Hyperliquid: an outage of its price or token lists counts as an error,
so the collector keeps the last snapshot instead of taking the holdings
as worthless (R8)."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import collectors
import server
from connectors import hyperliquid as hl
from connectors.shared import CollectorError


def info_with(prices_up=True, meta_up=True):
    def info(payload):
        kind = payload["type"]
        if kind == "spotMeta":
            if not meta_up:
                raise CollectorError("spotMeta unavailable")
            return {"tokens": [{"index": 1, "name": "HYPE"}], "universe": [{"index": 7, "tokens": [1, 0]}]}
        if kind == "allMids":
            if not prices_up:
                raise CollectorError("allMids unavailable")
            return {"@7": "50"}
        if kind == "spotClearinghouseState":
            return {"balances": [{"coin": "HYPE", "total": "2"}]}
        if kind == "borrowLendUserState":
            return {"tokenToState": []}
        if kind == "clearinghouseState":
            return {"assetPositions": []}
        return {}
    return info


class HyperliquidOutageTests(unittest.TestCase):
    CONFIG = {"sources": {"hyperliquid-wallet": {"addresses": ["0xhl"]}}}

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = str(Path(self.temp.name) / "hl.sqlite3")
        server.migrate(self.db)
        hl._SPOT_META_CACHE = None
        hl._SPOT_META_READ_AT = 0.0

    def tearDown(self):
        hl._SPOT_META_CACHE = None
        hl._SPOT_META_READ_AT = 0.0
        self.temp.cleanup()

    def collect(self, **state):
        with patch.object(hl, "_info", side_effect=info_with(**state)), patch.object(hl, "_funding_rates", return_value={}):
            return collectors.collect_once(self.CONFIG, self.db)

    def test_a_price_outage_keeps_the_last_snapshot(self):
        self.assertEqual(self.collect()["sources"][0]["value"], 100)
        frame = self.collect(prices_up=False)
        source = frame["sources"][0]
        self.assertEqual(source["value"], 100, "not $0: the last snapshot stands")
        self.assertGreater(source["error_count"], 0)
        self.assertEqual(server.latest(self.db)["holdings"][0]["value"], 100)

    def test_a_failed_token_list_is_asked_for_again(self):
        frame = self.collect(meta_up=False)
        self.assertGreater(frame["sources"][0]["error_count"], 0, "counted, not taken for an empty list")
        self.assertEqual(self.collect()["sources"][0]["value"], 100, "the next poll reads it again and prices HYPE")

    def collect_with(self, info):
        with patch.object(hl, "_info", side_effect=info), patch.object(hl, "_funding_rates", return_value={}):
            return collectors.collect_once(self.CONFIG, self.db)

    def test_an_empty_price_list_is_an_outage_too(self):
        # Review of R8: allMids answering {} read as no prices, no error.
        normal = info_with()
        self.assertEqual(self.collect_with(normal)["sources"][0]["value"], 100)
        frame = self.collect_with(lambda payload: {} if payload["type"] == "allMids" else normal(payload))
        self.assertEqual(frame["sources"][0]["value"], 100, "the last snapshot stands")
        self.assertGreater(frame["sources"][0]["error_count"], 0)

    def test_an_outage_needs_something_to_price(self):
        # Review of R8: only USDC held, so nothing needed a price; the new
        # balance is taken, not the last one kept.
        def usdc_only(amount):
            def info(payload):
                if payload["type"] == "spotClearinghouseState":
                    return {"balances": [{"coin": "USDC", "total": str(amount)}]}
                return info_with(prices_up=False, meta_up=False)(payload)
            return info
        self.collect_with(usdc_only(1000))
        frame = self.collect_with(usdc_only(1500))
        self.assertEqual(frame["sources"][0]["value"], 1500)
        self.assertEqual(frame["sources"][0]["error_count"], 0)

    def test_a_token_listed_since_the_list_was_read_is_priced(self):
        # Review of R8: the token list was read once per process, so a token
        # listed later read as $0 for good.
        normal = info_with()
        self.collect_with(normal)
        hl._SPOT_META_READ_AT -= hl.SPOT_META_REFRESH_S
        def listed_since(payload):
            kind = payload["type"]
            if kind == "spotMeta":
                return {"tokens": [{"index": 1, "name": "HYPE"}, {"index": 2, "name": "NEWT"}],
                        "universe": [{"index": 7, "tokens": [1, 0]}, {"index": 8, "tokens": [2, 0]}]}
            if kind == "allMids":
                return {"@7": "50", "@8": "3"}
            if kind == "spotClearinghouseState":
                return {"balances": [{"coin": "HYPE", "total": "2"}, {"coin": "NEWT", "total": "10"}]}
            return normal(payload)
        self.assertEqual(self.collect_with(listed_since)["sources"][0]["value"], 130)

    def test_a_token_without_a_market_does_not_freeze_the_account(self):
        # Both lists read: a token that has no price is worth nothing here,
        # not an outage (which would keep the last snapshot for good).
        normal = info_with()
        def unpriced(payload):
            if payload["type"] == "spotClearinghouseState":
                return {"balances": [{"coin": "HYPE", "total": "2"}, {"coin": "JUNK", "total": "5"}]}
            return normal(payload)
        frame = self.collect_with(unpriced)
        self.assertEqual(frame["sources"][0]["error_count"], 0)
        self.assertEqual(frame["sources"][0]["value"], 100)


class HyperliquidHip3Tests(unittest.TestCase):
    """HIP-3: a builder-deployed dex's positions (xyz:NATGAS) are read too,
    with funding and fees since the position opened."""

    def setUp(self):
        hl._PERP_DEXS_CACHE = None
        hl._PERP_DEXS_READ_AT = 0.0
        hl._DEX_COLLATERAL.clear()
        hl._FILLS.clear()
        hl._FILLS_BACKFILLED.clear()

    tearDown = setUp

    @staticmethod
    def natgas(fills):
        def info(payload):
            kind, dex = payload["type"], payload.get("dex", "")
            if kind == "perpDexs":
                return [None, {"name": "xyz"}]
            if kind == "meta":
                return {"collateralToken": 0}
            if kind == "metaAndAssetCtxs":
                universe = [{"name": "xyz:NATGAS"}] if dex == "xyz" else [{"name": "BTC"}]
                return [{"universe": universe}, [{"funding": "0.0005"}]]
            if kind == "spotClearinghouseState":
                return {"balances": [{"coin": "USDC", "total": "6000", "hold": "1100"}]}
            if kind == "borrowLendUserState":
                return {"tokenToState": []}
            if kind == "clearinghouseState":
                if dex != "xyz":
                    return {"assetPositions": []}
                return {"assetPositions": [{"position": {
                    "coin": "xyz:NATGAS", "szi": "3000", "entryPx": "3.38", "positionValue": "11400",
                    "marginUsed": "1140", "unrealizedPnl": "-40", "liquidationPx": "3.2",
                    "leverage": {"type": "isolated", "value": 10},
                    "cumFunding": {"allTime": "9", "sinceOpen": "4.5", "sinceChange": "0"}}}]}
            if kind == "userFills":
                return fills()
            if kind == "userFillsByTime":
                return []
            return {}
        return info

    def collect(self, info):
        spot_meta = {"tokens": [{"index": 0, "name": "USDC"}], "universe": []}
        with patch.object(hl, "_info", side_effect=info), patch.object(hl, "_spot_meta", return_value=spot_meta):
            return hl.collect({"addresses": ["0xhl"]})

    def test_a_hip3_position_is_read_and_its_equity_netted_from_usdc(self):
        fills = lambda: [
            {"coin": "xyz:NATGAS", "tid": 3, "time": 30, "fee": "1", "startPosition": "2000"},
            {"coin": "xyz:NATGAS", "tid": 2, "time": 20, "fee": "2", "startPosition": "0"},
            # The position before, closed: not this one's.
            {"coin": "xyz:NATGAS", "tid": 1, "time": 10, "fee": "50", "startPosition": "-500"},
            {"coin": "BTC", "tid": 0, "time": 25, "fee": "7", "startPosition": "0"},
        ]
        result = self.collect(self.natgas(fills))
        self.assertEqual(result["errors"], 0)
        holdings = {item["symbol"]: item for item in result["holdings"]}
        self.assertEqual(set(holdings), {"USDC", "xyz:NATGAS Perp"})
        self.assertAlmostEqual(holdings["xyz:NATGAS Perp"]["value"], 1100)
        self.assertAlmostEqual(holdings["USDC"]["value"], 4900, msg="the position's equity counted once")
        meta = holdings["xyz:NATGAS Perp"]["meta"]
        self.assertEqual((meta["dex"], meta["side"], meta["fundingRate"]), ("xyz", "long", 0.0005))
        self.assertEqual(meta["fundingTotal"], -4.5, "paid since open")
        self.assertEqual(meta["feesTotal"], 3, "fees since the fill that opened it")

    def test_fees_of_a_position_older_than_the_newest_fills_are_read_by_time(self):
        recent = [{"coin": "xyz:NATGAS", "tid": 5000 + i, "time": 5000 + i, "fee": "1", "startPosition": "100"}
                  for i in range(hl.USER_FILLS_LIMIT)]
        older = [{"coin": "xyz:NATGAS", "tid": 10, "time": 10, "fee": "5", "startPosition": "0"},
                 {"coin": "xyz:NATGAS", "tid": 11, "time": 11, "fee": "5", "startPosition": "50"}]
        info = self.natgas(lambda: recent)
        asked = []
        def with_history(payload):
            if payload["type"] == "userFillsByTime":
                asked.append(payload["startTime"])
                return older if payload["startTime"] == 0 else []
            return info(payload)
        meta = {item["symbol"]: item["meta"] for item in self.collect(with_history)["holdings"]}["xyz:NATGAS Perp"]
        self.assertEqual(meta["feesTotal"], hl.USER_FILLS_LIMIT + 10)
        self.assertEqual(asked, [0])
        # The fills read stay: the next poll needs no history.
        meta = {item["symbol"]: item["meta"] for item in self.collect(with_history)["holdings"]}["xyz:NATGAS Perp"]
        self.assertEqual(meta["feesTotal"], hl.USER_FILLS_LIMIT + 10)
        self.assertEqual(asked, [0])

    def test_an_unread_dex_list_is_an_error(self):
        info = self.natgas(lambda: [])
        def no_dexes(payload):
            if payload["type"] == "perpDexs":
                raise CollectorError("perpDexs unavailable")
            return info(payload)
        result = self.collect(no_dexes)
        self.assertGreater(result["errors"], 0, "the last snapshot stands rather than one without HIP-3")


if __name__ == "__main__":
    unittest.main()
