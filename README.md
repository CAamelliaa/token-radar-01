# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/CAamelliaa/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/CAamelliaa/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A static dashboard built from a sealed DefiLlama snapshot (fetched 2026-11-14). It ranks every protocol that records no token by an implied value worked out from the snapshot's own figures, and gives each one a concrete farm plan.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=t42418nq&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

## The model (radar-2)

Eligibility is the snapshot's own watchlist rule, applied to the whole snapshot instead of
only the protocols above the $50M floor: pre-token (no market cap, no CoinGecko id, no
symbol), not a wrapped / staked / bridged product (category not Bridge, Canonical Bridge,
Liquid Staking, Liquid Restaking, Restaked BTC or CEX; name with no whole word wrapped,
staked or staking and no exchange prefix), and no versioned name. No protocol name is ever
special-cased. This snapshot yields 198 ranked rows: the 40 watchlist protocols plus 158
below the floor.

Implied value:

```
multiple   = median(mcap_usd / tvl_usd) over live-token protocols in the category
             (3+ comparables), else the all-category median (0.2049); clamped [0.05, 1.25]
growth     = clamp(change_7d, -50, 100)%;  growth multiplier = 1 + growth/100 * 0.5
maturity   = 0.7 + 0.3 * min(age_days, 1095) / 1095   (unknown age: 365 days)
implied    = max(1, round(tvl_usd * multiple * growth multiplier * maturity multiplier))
```

Live-token protocols are never mixed into the ranked board; the top 24 by market cap are
shown apart at the market's own values, and they are the comparables the multiples are
calibrated on.

## Farm plans

Six steps per protocol, derived from its own record: capital sized by TVL ($50–$250),
the core action and the weekly action chosen by category (lending, DEX, yield, derivatives,
curators, RWA, stablecoins, insurance, prediction, governance, …), hold time by age
(30–60 days), gas by first chain. Every step states its cost and its time.

## Build

Node 22.18+ (standard library only). The run is deterministic: the same snapshot bytes
always produce the same output bytes. `main.ts` writes `board.json`, `data.js`,
`dashboard/`, `screenshots/` and `dossier.json` (via `vendor/makefun-board.ts`).

## Layout

- `main.ts` — entrypoint: snapshot in, board + dashboard + dossier out.
- `lib/model.ts` — the model, the farm plans, the board checks.
- `vendor/makefun-board.ts` — make.fun's dossier library, copied verbatim from the kit.
- `dashboard/` — the static page: `index.html`, `app.css`, `app.js` (no network).
- `screenshots/` — board, detail view, filtered view (1440×900).

Implied value is this entry's own claim, from the snapshot's figures alone. It does not
predict whether or when a token is issued, or what it would trade at. "Records no token"
means the snapshot records none; it is not proof the protocol has none.
