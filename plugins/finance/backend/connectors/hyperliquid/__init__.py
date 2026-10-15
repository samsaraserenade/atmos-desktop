"""Hyperliquid accounts, from a public wallet address: spot balances, native
Earn supply, and open perp positions, HIP-3 dexes' included (Hyperliquid's
Info API is read-only and needs no key)."""

from __future__ import annotations

import time
from typing import Any

from ..shared import CollectorError, addresses, collected, holding, http

CONNECTOR = {
    "type": "hyperliquid",
    "name": "Hyperliquid",
    "label": "Hyperliquid",
    "legacy_id": "hyperliquid-wallet",
    "fields": [
        {"key": "addresses", "kind": "addresses", "required": True, "prompt": "Hyperliquid addresses"},
    ],
    "dimensions": {"dapp": "Hyperliquid", "protocolType": "Perpetuals", "exchange": "Hyperliquid", "chain": "Hyperliquid L1"},
    # Balances Finance includes or leaves out as a whole (a holding's meta.group):
    # the unified Perp account (collateral and positions), and Earn supply.
    "groups": [{"id": "perp", "label": "Perp"}, {"id": "earn", "label": "Earn"}],
}

API = "https://api.hyperliquid.xyz/info"
STABLE_SYMBOLS = {"USDC", "USDT", "USDHL"}

# spotMeta (the token/pair universe) barely ever changes, so it's fetched
# once per process rather than once per poll -- same reasoning as the
# Solana connector's SYMBOL_CACHE. Only once it has been read: a failed
# read is asked again at the next poll. Read again when a held token isn't
# in it (listed since), at most every SPOT_META_REFRESH_S.
_SPOT_META_CACHE: dict[str, Any] | None = None
_SPOT_META_READ_AT = 0.0
SPOT_META_REFRESH_S = 600


def _info(body: dict[str, Any]) -> Any:
    return http.post(API, body)


def _spot_meta(refresh: bool = False) -> dict[str, Any] | None:
    """The token/pair universe, or None when it couldn't be read. With
    `refresh`, read again unless that was done in the last
    SPOT_META_REFRESH_S; a failed read keeps the one before."""
    global _SPOT_META_CACHE, _SPOT_META_READ_AT
    due = refresh and time.monotonic() - _SPOT_META_READ_AT >= SPOT_META_REFRESH_S
    if _SPOT_META_CACHE is None or due:
        try:
            meta = _info({"type": "spotMeta"})
        except CollectorError:
            return _SPOT_META_CACHE
        if isinstance(meta, dict):
            _SPOT_META_CACHE = meta
            _SPOT_META_READ_AT = time.monotonic()
    return _SPOT_META_CACHE


def _token_names(spot_meta: dict[str, Any]) -> dict[int, str]:
    names: dict[int, str] = {}
    for token in spot_meta.get("tokens") or []:
        try:
            names[int(token.get("index"))] = str(token.get("name") or "").strip()
        except (TypeError, ValueError):
            continue
    return names


def _spot_price(symbol: str, all_mids: dict[str, Any], spot_meta: dict[str, Any]) -> float:
    """allMids keys spot pairs inconsistently -- a few well-known ones by a
    friendly "TOKEN/USDC" name, most by "@{universe index}". Try both;
    if neither resolves, 0 is returned and the caller treats the holding
    as unpriced (still reported with its real quantity, just $0 value)
    rather than guessing at a number."""
    if symbol.upper() in STABLE_SYMBOLS:
        return 1.0
    if not all_mids:
        return 0.0

    direct = all_mids.get(f"{symbol}/USDC")
    if direct is not None:
        try:
            price = float(direct)
            if price > 0:
                return price
        except (TypeError, ValueError):
            pass

    tokens = spot_meta.get("tokens") or []
    universe = spot_meta.get("universe") or []
    token_index = next((t.get("index") for t in tokens if t.get("name") == symbol), None)
    if token_index is not None:
        for pair in universe:
            pair_tokens = pair.get("tokens") or []
            if pair_tokens and pair_tokens[0] == token_index:
                raw = all_mids.get(f"@{pair.get('index')}")
                if raw is not None:
                    try:
                        price = float(raw)
                        if price > 0:
                            return price
                    except (TypeError, ValueError):
                        pass
    return 0.0


# HIP-3: besides the first perp dex (""), builders deploy their own (xyz,
# flx, ...), whose markets are named "<dex>:<coin>" (xyz:NATGAS) and whose
# positions clearinghouseState only returns when asked for that dex by name.
# The list changes about as rarely as spotMeta: read once, again every
# SPOT_META_REFRESH_S. Each dex's collateral token (a spot token index) is
# read once.
_PERP_DEXS_CACHE: list[str] | None = None
_PERP_DEXS_READ_AT = 0.0
_DEX_COLLATERAL: dict[str, int] = {}


def _perp_dexs() -> list[str] | None:
    """Every perp dex's name, the first one as "". None when it couldn't be
    read and never was."""
    global _PERP_DEXS_CACHE, _PERP_DEXS_READ_AT
    if _PERP_DEXS_CACHE is None or time.monotonic() - _PERP_DEXS_READ_AT >= SPOT_META_REFRESH_S:
        try:
            listed = _info({"type": "perpDexs"})
        except CollectorError:
            return _PERP_DEXS_CACHE
        if isinstance(listed, list):
            _PERP_DEXS_CACHE = [""] + [str(dex["name"]) for dex in listed if isinstance(dex, dict) and dex.get("name")]
            _PERP_DEXS_READ_AT = time.monotonic()
    return _PERP_DEXS_CACHE or [""]


def _dex_collateral(dex: str) -> int:
    """The spot token index a dex margins in: USDC (0) for the first one,
    the deployer's choice (USDC, USDE, USDH, ...) for a HIP-3 one."""
    if not dex:
        return 0
    if dex not in _DEX_COLLATERAL:
        meta = _info({"type": "meta", "dex": dex})
        _DEX_COLLATERAL[dex] = int((meta or {}).get("collateralToken") or 0)
    return _DEX_COLLATERAL[dex]


def _dex_body(body: dict[str, Any], dex: str) -> dict[str, Any]:
    return {**body, "dex": dex} if dex else body


def _funding_rates(dex: str = "") -> dict[str, float]:
    """Current per-coin funding rate on one dex, keyed by coin name. metaAndAssetCtxs
    returns [meta, assetCtxs] as two parallel arrays -- assetCtxs[i]
    corresponds to meta['universe'][i], not to any id in assetCtxs itself,
    so the two have to be zipped together positionally."""
    try:
        meta, contexts = _info(_dex_body({"type": "metaAndAssetCtxs"}, dex))
    except (CollectorError, ValueError, TypeError):
        return {}
    universe = meta.get("universe") or []
    rates: dict[str, float] = {}
    for entry, ctx in zip(universe, contexts or []):
        name = entry.get("name")
        funding = ctx.get("funding") if isinstance(ctx, dict) else None
        if name and funding is not None:
            try:
                rates[name] = float(funding)
            except (TypeError, ValueError):
                pass
    return rates


# Fills read so far, per address, of the coins it has a position in: tid ->
# fill. userFills answers with the newest USER_FILLS_LIMIT only, so a busy
# account's position can have opened before them; the fills an earlier poll
# read still count, and once per process the older ones are read by time
# (Hyperliquid keeps the newest 10000).
_FILLS: dict[str, dict[Any, dict[str, Any]]] = {}
_FILLS_BACKFILLED: set[str] = set()
USER_FILLS_LIMIT = 2000
FILLS_BACKFILL_PAGES = 5


def _fee_since_open(fills: list[dict[str, Any]], size: float) -> tuple[float, bool]:
    """Fees of one coin's fills (newest first) back to the fill that opened
    the position now held, and whether that fill was among them: one that
    started flat, or on the other side (a flip)."""
    total = 0.0
    for fill in fills:
        try:
            total += float(fill.get("fee") or 0)
            start = float(fill.get("startPosition") or 0)
        except (TypeError, ValueError):
            continue
        if abs(start) < 1e-9 or (start > 0) != (size > 0):
            return total, True
    return total, False


def _fees_since_open(address: str, sizes: dict[str, float]) -> dict[str, float]:
    """Trading fees paid (builder fees included) on each open position since
    it was opened, keyed by coin. Best-effort: a coin with no fill read has
    no figure, and one whose opening fill is older than Hyperliquid keeps is
    the fees of the fills it still has."""
    known = _FILLS.setdefault(address, {})

    def merge(fills: Any) -> None:
        for fill in fills if isinstance(fills, list) else []:
            if isinstance(fill, dict) and fill.get("coin") in sizes:
                known[fill.get("tid") or (fill.get("hash"), fill.get("time"), fill.get("oid"))] = fill

    def totals() -> tuple[dict[str, float], bool]:
        by_coin: dict[str, list[dict[str, Any]]] = {}
        for fill in known.values():
            by_coin.setdefault(fill["coin"], []).append(fill)
        result: dict[str, float] = {}
        missing = False
        for coin, fills in by_coin.items():
            fills.sort(key=lambda fill: int(fill.get("time") or 0), reverse=True)
            result[coin], found = _fee_since_open(fills, sizes[coin])
            missing = missing or not found
        return result, missing or not set(sizes) <= set(result)

    try:
        recent = _info({"type": "userFills", "user": address})
    except (CollectorError, ValueError, TypeError):
        recent = None
    # Only the coins still open: a closed position's fills don't count again.
    for tid in [tid for tid, fill in known.items() if fill.get("coin") not in sizes]:
        del known[tid]
    merge(recent)
    result, missing = totals()
    if missing and isinstance(recent, list) and len(recent) >= USER_FILLS_LIMIT and address not in _FILLS_BACKFILLED:
        _FILLS_BACKFILLED.add(address)
        start = 0
        for _ in range(FILLS_BACKFILL_PAGES):
            try:
                page = _info({"type": "userFillsByTime", "user": address, "startTime": start})
            except (CollectorError, ValueError, TypeError):
                break
            if not isinstance(page, list) or not page:
                break
            merge(page)
            start = max(int(fill.get("time") or 0) for fill in page) + 1
            if len(page) < USER_FILLS_LIMIT:
                break
        result, _ = totals()
    return result


def collect(config: dict[str, Any]) -> dict[str, Any]:
    """Hyperliquid wallet watcher: spot token balances, native Earn supply,
    and open perp positions, all keyed by a plain public wallet address -- no
    API key, Hyperliquid's Info API is read-only and keyless.

    Perp positions are the one place this collector does something the
    other connectors don't: a leveraged position has no
    "amount of BTC you own" the way a spot balance does, so instead of
    quantity=contracts/price=mark-price (which would make server.py's
    flow-vs-market split think value moves 1:1 with the mark price, when
    under leverage it moves faster, and a margin add/remove would look
    like nothing happened at all) it reports:

        quantity = |position size|                 (contracts)
        price    = equity / quantity                (equity, not mark price)

    where equity = marginUsed + unrealizedPnl -- what closing the position
    right now would hand back. holding() only ever cares that quantity and
    price are self-consistent (their product has to equal the value), not
    that price is literally a market price, so this makes resizing a
    position read as a deposit/withdrawal and the position's PnL swinging
    at an unchanged size read as market movement -- the same distinction
    daily-attribution.js draws for every other holding, applied here to
    something that doesn't have real spot units to begin with.

    Note: if more than one watched address holds the same coin's perp
    position, their quantities are summed and the later address's price
    (equity-per-contract) wins, same simplification the BSC/Solana
    connectors already make for a token held at multiple addresses.
    That's exact for spot (same market price either way) but only
    approximate here, since two positions in the same coin can carry
    different leverage/PnL -- acceptable for the common case of watching
    a single trading wallet, worth revisiting if that stops being true.
    """
    watched = addresses(config)
    if not watched:
        raise CollectorError("addresses not configured")
    wallet_address = watched[0] if len(watched) == 1 else None

    failed: list[str] = []
    try:
        all_mids = _info({"type": "allMids"})
    except CollectorError:
        all_mids = None
    perp_dexs = _perp_dexs()
    if perp_dexs is None:
        # Without the dex list only the first dex's positions are read.
        failed.append("perp dex list")
        perp_dexs = [""]
    funding_rates: dict[str, dict[str, float]] = {}

    quantities: dict[str, float] = {}
    prices: dict[str, float] = {}
    kinds: dict[str, str] = {}
    metas: dict[str, dict[str, Any]] = {}
    earn_values: dict[str, float] = {}
    earn_bases: dict[str, float] = {}
    earn_market_prices: dict[str, float] = {}
    # Priced once every address is read (below): spot symbols held, and
    # Earn supply as token index -> [current, basis].
    spot_held: set[str] = set()
    earn_supply: dict[int, list[float]] = {}

    for address in watched:
        try:
            spot = _info({"type": "spotClearinghouseState", "user": address})
            for bal in spot.get("balances") or []:
                amount = float(bal.get("total") or 0)
                if amount <= 0:
                    continue
                symbol = str(bal.get("coin") or "").strip()
                if not symbol:
                    continue
                spot_held.add(symbol)
                quantities[symbol] = quantities.get(symbol, 0.0) + amount
                kinds[symbol] = "cash" if symbol.upper() in STABLE_SYMBOLS else "invested"
                # Held on Hyperliquid's exchange, not in the Perp account.
                metas.setdefault(symbol, {"instrument": "spot", "protocolType": "Exchange"})
                if wallet_address:
                    metas[symbol]["walletAddress"] = wallet_address
        except (CollectorError, ValueError, TypeError):
            failed.append("spot balances")

        try:
            # Hyperliquid's Earn page is backed by the native borrow/lend
            # supply state. `basis` is the supplied principal and `value` is
            # the current token amount after interest, so retaining both lets
            # portfolio attribution treat accrued yield as return instead of
            # as a new deposit. Earn belongs with the unified Perp account in
            # Atmos, not with freely held Spot tokens.
            earn = _info({"type": "borrowLendUserState", "user": address})
            for pair in earn.get("tokenToState") or []:
                if not isinstance(pair, (list, tuple)) or len(pair) != 2:
                    continue
                token_index = int(pair[0])
                supply = (pair[1] or {}).get("supply") or {}
                current = max(0.0, float(supply.get("value") or 0))
                if current <= 0:
                    continue
                basis = max(0.0, float(supply.get("basis") or 0))
                totals = earn_supply.setdefault(token_index, [0.0, 0.0])
                totals[0] += current
                totals[1] += basis
        except (CollectorError, ValueError, TypeError, AttributeError):
            failed.append("Earn")

        # Every perp dex's positions, the first one's and HIP-3's (see
        # _perp_dexs), with each dex's collateral token.
        perps: list[tuple[str, dict[str, Any]]] = []
        for dex in perp_dexs:
            try:
                perp = _info(_dex_body({"type": "clearinghouseState", "user": address}, dex))
                if any(abs(float((ap.get("position") or {}).get("szi") or 0)) >= 1e-9
                       for ap in (perp.get("assetPositions") or [])):
                    perps.append((dex, perp))
            except (CollectorError, ValueError, TypeError, AttributeError):
                failed.append("perp positions")

        try:
            # Confirmed directly against a live account (both the
            # Hyperliquid UI's own "Total Equity" and the raw API): this
            # wallet's spot USDC balance (added in the spotClearinghouseState
            # loop above) is not just idle cash sitting next to the perps
            # account -- Hyperliquid's unified cross-margin marks it
            # against open positions in real time, so it already carries
            # every open position's locked margin *and* floating
            # unrealized PnL. It's already the account's full net worth on
            # its own. The same holds for a HIP-3 dex's positions, in that
            # dex's collateral token (USDC for xyz): its spot balance's
            # `hold` is the dex's account value.
            #
            # Two earlier attempts at this got that backwards: first adding
            # `withdrawable`, then netting against clearinghouseState's own
            # `marginSummary.accountValue` -- both treated the perps side as
            # a second pool of money to reconcile against spot, when the
            # actual bug is simpler: spot USDC already covers the positions'
            # equity once, and then each position gets reported *again* as
            # its own holding a few lines down (for the Futures cards).
            # That's the double-count. The fix has nothing to do with any
            # field on this `perp` object -- it's applied to the collateral
            # total after the position loop below, by subtracting the
            # positions' own combined equity back out of it.
            sizes = {
                str(position.get("coin") or ""): float(position.get("szi") or 0)
                for _, perp in perps
                for position in (ap.get("position") or {} for ap in perp.get("assetPositions") or [])
                if abs(float(position.get("szi") or 0)) >= 1e-9
            }
            # Fee history is its own API call -- skipped entirely when
            # nothing is open.
            fees = _fees_since_open(address, sizes) if sizes else {}

            # Collateral symbol -> the equity its positions hold in it.
            positions_equity: dict[str, float] = {}
            for dex, perp in perps:
                collateral_index = _dex_collateral(dex)
                collateral = _token_names(_spot_meta() or {}).get(collateral_index) or ("USDC" if collateral_index == 0 else None)
                if collateral is None:
                    # Unnamed, its equity can't be netted out: counted twice.
                    raise CollectorError(f"collateral token {collateral_index} of perp dex {dex} unknown")
                if dex not in funding_rates:
                    funding_rates[dex] = _funding_rates(dex)
                for entry in perp.get("assetPositions") or []:
                    position = entry.get("position") or {}
                    size = float(position.get("szi") or 0)
                    if abs(size) < 1e-9:
                        continue
                    coin = str(position.get("coin") or "?")
                    entry_px = float(position.get("entryPx") or 0)
                    position_value = float(position.get("positionValue") or 0)
                    margin_used = float(position.get("marginUsed") or 0)
                    unrealized = float(position.get("unrealizedPnl") or 0)
                    liquidation_px = position.get("liquidationPx")
                    leverage = (position.get("leverage") or {}).get("value")
                    # Positive is funding paid, as Hyperliquid's own sums go.
                    funding_paid = (position.get("cumFunding") or {}).get("sinceOpen")
                    quantity = abs(size)
                    mark_px = position_value / quantity if quantity > 0 else None
                    equity = max(0.0, margin_used + unrealized)
                    positions_equity[collateral] = positions_equity.get(collateral, 0.0) + equity

                    symbol = f"{coin} Perp"
                    quantities[symbol] = quantities.get(symbol, 0.0) + quantity
                    prices[symbol] = equity / quantity if quantity > 0 else 0.0
                    kinds[symbol] = "invested"
                    metas[symbol] = {
                        "instrument": "perp", "group": "perp",
                        **({"walletAddress": wallet_address} if wallet_address else {}),
                        **({"dex": dex} if dex else {}),
                        "side": "long" if size >= 0 else "short",
                        "leverage": leverage,
                        "entryPrice": entry_px or None,
                        "markPrice": mark_px,
                        "liquidationPrice": float(liquidation_px) if liquidation_px not in (None, "") else None,
                        # Notional exposure (size x mark price) -- what the
                        # position is actually worth/moving on, as opposed to
                        # marginUsed (what's locked up as collateral for it) or
                        # the holding's own "value" (marginUsed + unrealizedPnl,
                        # the equity you'd walk away with -- see the file-level
                        # docstring for why that one specifically has to stay
                        # equity-based). The Futures panel shows this instead of
                        # marginUsed since it's the number that actually answers
                        # "how much BTC exposure am I carrying".
                        "positionValue": position_value or None,
                        "marginUsed": margin_used,
                        "unrealizedPnl": unrealized,
                        "fundingRate": funding_rates[dex].get(coin),
                        # Since the position was opened: funding received
                        # (positive) or paid, and trading fees paid.
                        "fundingTotal": -float(funding_paid) if funding_paid not in (None, "") else None,
                        "feesTotal": fees.get(coin),
                    }

            # Positions' combined equity is already carried inside the spot
            # collateral balance (see comment above) -- net it back out so it
            # isn't also counted via each position's own holding below.
            for collateral, equity in positions_equity.items():
                if equity <= 0 or (collateral not in quantities and collateral != "USDC"):
                    continue
                quantities[collateral] = max(0.0, quantities.get(collateral, 0.0) - equity)
                if collateral == "USDC":
                    prices.setdefault("USDC", 1.0)
                    kinds["USDC"] = "cash"
                # Marked so the frontend can route this out of the shared
                # cross-source "USDC" row in Spot (see totals.js's
                # getPortfolioComposition) -- this figure is specifically
                # what's left of THIS unified Hyperliquid account once its
                # open positions' equity is set aside, not free cash that
                # belongs lumped in with plain USDC held on Binance/Solana/
                # etc. It's still fully counted in the grand total (that
                # comes from the source's own `value`, not from this map)
                # and still shown, just via the Futures accordion's own
                # header total instead (see totals.js's
                # getFuturesSourceTotal). Idle collateral keeps this label too.
                metas[collateral] = {"instrument": "perp-cash", "group": "perp", **({"walletAddress": wallet_address} if wallet_address else {})}
        except (CollectorError, ValueError, TypeError, AttributeError):
            failed.append("perp account")

    # Spot and Earn prices. Only those need Hyperliquid's price and token
    # lists: without them a held token reads as $0, so an outage counts as an
    # error only then (the collector keeps the last snapshot). Both lists
    # read, a token with no price has no market: $0, not an error, or the
    # account would keep its last snapshot for good.
    if spot_held or earn_supply:
        spot_meta = _spot_meta()
        if spot_meta is not None:
            names = _token_names(spot_meta)
            listed = set(names.values())
            if any(symbol.upper() not in STABLE_SYMBOLS and symbol not in listed for symbol in spot_held) \
                    or any(index not in names for index in earn_supply):
                spot_meta = _spot_meta(refresh=True)
        mids = all_mids if isinstance(all_mids, dict) else {}
        lists_down = spot_meta is None or not mids
        spot_meta = spot_meta or {}
        token_names = _token_names(spot_meta)
        unresolved = False
        for symbol in spot_held:
            prices[symbol] = _spot_price(symbol, mids, spot_meta)
            unresolved = unresolved or prices[symbol] <= 0
        for token_index, (current, basis) in earn_supply.items():
            symbol = token_names.get(token_index)
            unresolved = unresolved or not symbol
            symbol = symbol or f"Token {token_index}"
            earn_symbol = f"{symbol} Earn"
            earn_values[earn_symbol] = earn_values.get(earn_symbol, 0.0) + current
            earn_bases[earn_symbol] = earn_bases.get(earn_symbol, 0.0) + basis
            earn_market_prices[earn_symbol] = _spot_price(symbol, mids, spot_meta)
            unresolved = unresolved or earn_market_prices[earn_symbol] <= 0
        if unresolved and lists_down:
            failed.append("prices")

    # Unified-account collateral remains Perp even when every position is closed.
    if "USDC" in quantities:
        metas["USDC"] = {"instrument": "perp-cash", "group": "perp", **({"walletAddress": wallet_address} if wallet_address else {})}
    holdings = [
        holding(symbol, quantity, prices.get(symbol, 0.0), kinds.get(symbol, "invested"),
                 meta=metas.get(symbol))
        for symbol, quantity in quantities.items()
    ]
    for symbol, current in earn_values.items():
        basis = earn_bases.get(symbol, 0.0)
        quantity = basis if basis > 0 else current
        market_price = earn_market_prices.get(symbol, 0.0)
        price = market_price * current / quantity if quantity > 0 else 0.0
        token_symbol = symbol.removesuffix(" Earn")
        holdings.append(holding(
            symbol, quantity, price,
            "cash" if token_symbol.upper() in STABLE_SYMBOLS else "invested",
            meta={"instrument": "perp-cash", "account": "earn", "group": "earn", **({"walletAddress": wallet_address} if wallet_address else {})},
        ))
    return collected(holdings, failed)
