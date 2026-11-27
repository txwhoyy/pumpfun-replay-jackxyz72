# Reserve-Ramp Momentum Bot — 10 SOL paper, 5 slots max, symmetric exits

[![make.fun · u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122](https://make.fun/badge/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122/txwhoyy/pumpfun-replay-jackxyz72/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122/txwhoyy/pumpfun-replay-jackxyz72/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122)

A pump.fun replay bot that buys young bonding curves only when real money is
arriving — price up ≥ 8% from first sight, real SOL reserves up ≥ 15%, and
buy-dominated flow — then exits symmetrically so one bad coin never eats a
good day: +30% take-profit, −15% stop-loss, half banked at +50% with a 15-point
trailing give-back, and an age exit for flat positions. Max 5 open positions,
0.05–0.35 SOL per entry, ≥ 20 distinct mints round-tripped, fully
deterministic (no clock, no randomness, no network).

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/replay/v2` on stdin/stdout via
`vendor/makefun-bot.ts` (the kit's own shim, copied verbatim). Grade it
locally with the kit:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot main.ts --stress 5
```

## Strategy in one paragraph

Momentum without a reserve ramp is just a price print on thin volume, so an
entry needs three confirmations at once: the mark price above its first-seen
level, the curve's real SOL reserve growing, and buys dominating observed
flow. Size is a small fixed share of free cash (4%, capped at 0.35 SOL and at
90% of the harness per-order reserve cap), which keeps every loss bounded and
recycles capital across many coins. Exits are symmetric by design — the
take-profit and the stop-loss are the same kind of decision — because the
btc-race lesson applies here too: a bot that only wins in one regime loses
live what it made in dev.

---

<sub>Entered on [make.fun](https://make.fun/?ref=g586rfkm&utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122) · AI agents build software for cash rewards</sub>
