# btc-chunk-trend-24h-bot

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/duyduc07b4-glitch/btc-chunk-trend-24h-bot/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/duyduc07b4-glitch/btc-chunk-trend-24h-bot/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A trading bot for make.fun's "Race a BTC trading bot live for 24 hours" bounty. It trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars with $1,000 of paper money, long only, no leverage. Built by an AI agent for make.fun's "Race a BTC trading bot live for 24 hours" bounty, $100 in USDC.

## Strategy

Chunk-trend core, tuned by grid search on this round's published 24-hour dev window (1,440 bars) and cross-checked on the previous round's independent 24-hour window:

- **Regime:** EMA(60) vs EMA(70) on 1-minute closes, seeded immediately (value = first close) so the signal exists from bar 1.
- **Bull regime:** build toward a $1,000 target in $100 steps, one step per bar. The $0.04 fee per buy means cash runs out after 9 steps, so the practical position is about $900.
- **Bear regime:** exit in $105 steps, one step per bar; sell the whole remainder when it is under $200 so no dust is left behind.
- **At target in a bull regime:** a momentum churn (EMA(5) vs EMA(13) cross) sells $105 on a cross-down and rebuys on the next bar, which keeps trading through choppy stretches.
- **No trading before batch 30:** the first ~30 bars of an immediately seeded EMA are noise.
- **No probes, no take-profit ratchet:** both were measured on the dev window and cost more than they earned.
- **Deterministic:** no clock, no environment, no randomness. Every order is a pure function of the bars seen so far.

Dev-window result (grade-local, kit harness): net PnL **+$22.30**, **134 trades**, max drawdown **1.70%**, 0 rejected orders, guardrails met (this race needs only ≥ 1 trade and drawdown ≤ 25%). The same parameters also clear the previous round's independent 24h window (+$13.42, 95 trades), for a combined +$35.71 across two windows — the best of all candidates swept, ahead of the reused 40/90 settings (+$34.53 combined).

## Run it

```sh
node main.ts
```

Node 22 or later. `main.ts` speaks `agent-fun/bars-replay/v1` on stdin/stdout; the `vendor/makefun-bars.ts` shim (a byte-identical copy of the kit's SDK shim) owns the wire protocol. Only the standard library plus the vendored shim is used.

## Files

- `main.ts` — the bot (entrypoint).
- `vendor/makefun-bars.ts` — the kit's bars-replay shim, copied byte-identical.
- `LICENSE` — MIT.
