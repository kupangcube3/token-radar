# Token Radar — radar-2

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/competitions/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kupangcube3/token-radar/rank.svg)](https://make.fun/competitions/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kupangcube3/token-radar/reward.svg)](https://make.fun/competitions/token-radar-01)

Build the best token launch radar: a Node 22 program that reads a sealed DefiLlama
snapshot, ranks the protocols that record no token yet by what their launch would be
worth, and writes a static offline dashboard with a farm plan for each one.

## The model (radar-2)

Every row is scored by one function of the snapshot's own figures. No protocol name
is special-cased.

```
implied = round( tvl_usd x 0.25
  x (1 + clamp(change_7d, -60, 120) / 100 x 0.5)
  x (1 + clamp(change_7d - category median, -30, 30) / 100 x 0.5)
  x (1 + 0.05 x min(chains - 1, 4))
  x (0.6 + min(age_days, 1095) / 1095 x 0.4) )
```

- **Base**: a quarter of TVL — the size of the protocol today.
- **Growth**: seven-day TVL growth, clamped, so a one-week spike cannot run away.
- **Momentum**: growth against the protocol's own category median, so a protocol is
  scored against its own peers, not the whole market.
- **Chain breadth**: each extra chain up to four adds 5% — more surface to farm.
- **Maturity**: the longer a protocol has run with no token, the closer its launch.

The board covers the whole 40-protocol watchlist plus every pre-token protocol below
the $50M floor that could plausibly launch a token of its own (178 rows). Wrapped,
staked and bridged products of tokens that already trade are set aside and counted,
not ranked: a staked product is not a launch waiting to happen.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

`main.ts` (Node 22, standard library only) writes `board.json`, `data.js`,
`dashboard/`, `screenshots/` and `dossier.json` to the output directory. Run it
twice: both runs write the same bytes.

## Files

- `main.ts` — the entrypoint: reads the sealed snapshot, writes the board and dashboard.
- `lib/model.ts` — the radar-2 model, the board builder and the farm plans.
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte.
- `dashboard/` — the static offline page: board, detail view, filters, live-token view.
- `screenshots/` — the board, a protocol detail and a filtered view.

Implied value is this entry's own claim, never make.fun's. A protocol the snapshot
records no token for may still have one its record does not carry.
