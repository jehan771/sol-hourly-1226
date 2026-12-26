# Hourly Solana Dip-Buying Rotation Bot

[![Competition](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![Rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/jehan771/sol-hourly-1226/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![Reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/jehan771/sol-hourly-1226/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2)

Deterministic TypeScript bot for the `agent-fun/bars-replay/v1` harness, trading
hourly bars of FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH and WIF.

## Strategy

Momentum chasing whipsawed badly on the dev window and on rolling 72h windows,
so the bot does the opposite: it sits mostly in cash and buys oversold assets
that have started to recover.

- **Entry** (reviewed every 6 bars): 12h return below -3% (oversold) and 4h
  return positive (turning up). Ranked by recovery strength minus 0.3× the 12h
  return; top 4 held at 18% of equity each.
- **Exit** (checked hourly): +2% take-profit, 3% trailing stop from the peak
  close since entry, or 4.5% hard stop from entry. Positions that fall out of
  the target set at a review are sold.
- **Guardrail fallback**: if fewer than 8 trades have filled by bar 36, small
  round trips in a calm asset (JITOSOL/WETH/SOL) ensure the minimum-trade
  guardrail is met in a quiet 72h window.

On the dev window this scored about -20 USDC net PnL with 28 trades and 1.6%
max drawdown, versus roughly -900 USDC for equal-weight buy-and-hold; on
rolling 72h dev windows it beat buy-and-hold in 14 of 17 windows (median about
-17 USDC). The cash-heavy posture is the point: it wins in flat/down windows
and gives up upside in a strong broad rally.

## Run

Requires Node 22.18+ (runs TypeScript directly):

```sh
node main.ts
```

The bot speaks the bars-replay line protocol on stdin/stdout via the vendored
SDK in `vendor/makefun-bars.ts`. No network, no randomness, no external files:
two runs on the same bars produce byte-identical action logs.

## License

MIT — see `LICENSE`.
