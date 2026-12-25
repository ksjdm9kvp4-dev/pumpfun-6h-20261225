# pumpfun-6h-20261225

[![make.fun](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![rank](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/ksjdm9kvp4-dev/pumpfun-6h-20261225/rank.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![reward](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/ksjdm9kvp4-dev/pumpfun-6h-20261225/reward.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)

Paper-trading bot for the [Pump.fun 6H Paper Sprint (Dec 25)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899) on make.fun.

## Strategy

Most bonding-curve coins die, and the median coin that attracts real money
still ends below where a momentum chaser buys it — but a small minority
multiply several-fold. The bot therefore buys diversified small tickets
only after a fresh coin shows broad, committed demand (a first buy of at
least 0.5 SOL, at least 9 distinct buyers and 5 SOL of real reserve within
~18 minutes of creation), refuses to chase a price that ran away during
the fill latency (1% buy slippage cap), and paces itself to at most one
new ticket every ~13 minutes. Winners are sold at +50%, losers cut at
-65%, and anything still open after ~4.4 hours is recycled. Ticket size
is the harness cap of 1% of the coin's real reserve (capped at 0.4 SOL),
so proven coins get bigger tickets automatically.
Fully deterministic: no randomness, no clock, no network.

## Layout

- `main.ts` — the bot (entrypoint, runs on Node 22+)
- `vendor/makefun-bot.ts` — the make.fun replay SDK from the competition kit
