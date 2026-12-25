// Pump.fun 6H Paper Sprint (Dec 25) entry.
//
// Strategy, in one paragraph: most bonding-curve coins die, and the median
// coin that attracts real money still ends lower than where a momentum
// chaser buys it. The distribution is a lottery, though: a small minority
// double or better before they fade. So this bot buys a diversified book
// of small "lottery tickets" only after a fresh coin has shown broad,
// committed demand (a first buy of at least 0.5 SOL, at least 9 distinct
// buyers and 5 SOL of real reserve, all within its first ~18 minutes),
// refuses to chase a price that has already run away during the fill
// latency (tight buy slippage), and paces itself: at most one new ticket
// every ~13 minutes, because in a market where most coins die the surest
// way to lose is to buy all of them. Winners are sold at +50%, losers
// are cut only at -65% (a shallower stop just pays fees to noise), and
// anything still open after ~4.4 hours is recycled. Position size is
// the harness cap (1% of the coin's real reserve), so proven
// coins automatically get bigger tickets than unproven ones. Everything
// is deterministic: no randomness, no clock, no network; the same event
// stream always yields the same orders.

import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000n;

// Entry gates.
const MIN_REAL_RESERVE = 5n * LAMPORTS; // coin has attracted real money
const MIN_DISTINCT_BUYERS = 9; // broad demand, not one wallet painting it
const MIN_FIRST_BUY = LAMPORTS / 2n; // the opening buy was committed, not dust
const MAX_AGE_SLOTS = 2_700; // gates must cross within ~18 minutes of creation
const ENTRY_COOLDOWN_SLOTS = 2_000; // at most one new ticket per ~13 minutes
const MIN_TICKET = 12_000_000n; // 0.012 SOL, above the 0.01 round-trip bar
const MAX_TICKET = 400_000_000n; // 0.4 SOL hard cap per ticket
const BUY_SLIPPAGE_BPS = 100; // do not chase: fill within 1% or not at all
// The gates crossing is a moment, not a state: a coin that showed broad
// demand an hour ago and is still sitting there has already told its
// story. Each coin gets exactly one entry decision, in the batch where
// its gates first cross; if the book is full or the fill slips away,
// the coin is passed over for good instead of bought stale later.

// Exit rules, as multiples of the average entry price.
const TAKE_PROFIT_X = 1.5; // +50%
const STOP_LOSS_X = 0.35; // -65%: only a confirmed death is sold early
const MAX_HOLD_SLOTS = 40_000; // ~4.4 hours, then recycle the slot
const SELL_SLIPPAGE_BPS = 5_000; // exits must fill even in a fast dump

interface Coin {
  buyers: Set<string>;
  createdSlot: number; // CreateEvent slot, -1 if never seen created
  firstBuy: bigint; // size of the first buy seen, 0n while none
  signaled: boolean; // the entry gates already crossed once: decision made
  entrySlot: number; // slot the buy was decided on, -1 while flat
  exitSent: boolean; // a sell for the open position is already in flight
}

const coins = new Map<string, Coin>();
let lastEntrySlot = -1_000_000; // decision slot of the last filled buy

function coin(mint: string): Coin {
  let c = coins.get(mint);
  if (c === undefined) {
    c = { buyers: new Set(), createdSlot: -1, firstBuy: 0n, signaled: false, entrySlot: -1, exitSent: false };
    coins.set(mint, c);
  }
  return c;
}

// Spot price of a curve in lamports per token unit, as a float. Reserves
// are bigints; the ratio is what matters and float precision is plenty
// for a 1.5x / 0.35x decision.
function spotPrice(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  return Number(virtualQuote) / Number(virtualToken);
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    const orders: OrderInput[] = [];

    // Learn from this batch: who is buying what, and how our orders went.
    for (const e of batch.events) {
      const c = coin(e.mint);
      if (e.event === 'CreateEvent') c.createdSlot = e.slot;
      if (e.event === 'TradeEvent' && e.is_buy) {
        c.buyers.add(e.user);
        if (c.firstBuy === 0n) c.firstBuy = BigInt(e.sol_amount);
      }
    }
    for (const f of batch.fills) {
      const c = coin(f.mint);
      if (f.side === 'buy' && f.status === 'filled') {
        c.entrySlot = f.decided_slot;
        c.exitSent = false;
        lastEntrySlot = f.decided_slot;
      }
      if (f.side === 'sell' && f.status !== 'filled') c.exitSent = false;
    }

    // Exits first: a freed slot can be reused by an entry below.
    for (const [mint, holding] of state.positions) {
      const c = coin(mint);
      if (c.exitSent) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const entryPrice = Number(holding.cost_lamports) / Number(holding.token_amount);
      const price = spotPrice(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (entryPrice <= 0 || price <= 0) continue;
      const multiple = price / entryPrice;
      const heldSlots = c.entrySlot >= 0 ? batch.slot - c.entrySlot : 0;
      if (multiple >= TAKE_PROFIT_X || multiple <= STOP_LOSS_X || heldSlots >= MAX_HOLD_SLOTS) {
        orders.push({
          side: 'sell',
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: SELL_SLIPPAGE_BPS,
        });
        c.exitSent = true;
      }
    }

    // Entries: scan this batch's trades for coins whose gates cross now.
    // A crossing coin is marked signaled whether or not we can take it,
    // so a full book or a slipped fill never turns into a stale buy later.
    let committed = state.committedPositionCount();
    let enteredThisBatch = false;
    const maxPositions = state.hello.caps.max_open_positions;
    const seenThisBatch = new Set<string>();
    for (const e of batch.events) {
      if (e.event !== 'TradeEvent' || seenThisBatch.has(e.mint)) continue;
      seenThisBatch.add(e.mint);

      const c = coin(e.mint);
      if (c.signaled || state.positions.has(e.mint)) continue;
      if (c.createdSlot < 0 || batch.slot - c.createdSlot > MAX_AGE_SLOTS) continue;
      if (c.firstBuy < MIN_FIRST_BUY) continue;
      if (c.buyers.size < MIN_DISTINCT_BUYERS) continue;

      const curve = state.curves.get(e.mint);
      if (curve === undefined || curve.complete) continue;
      if (curve.real_quote_reserves < MIN_REAL_RESERVE) continue;

      c.signaled = true; // the one decision moment for this coin
      if (committed >= maxPositions) continue;
      if (enteredThisBatch) continue;
      if (batch.slot - lastEntrySlot < ENTRY_COOLDOWN_SLOTS) continue;
      let buyPending = false;
      for (const p of state.pending.values()) if (p.order.side === 'buy') buyPending = true;
      if (buyPending) continue;
      if (orders.length >= state.hello.caps.max_orders_per_batch) continue;

      let ticket = state.maxBuyLamports(e.mint);
      if (ticket > MAX_TICKET) ticket = MAX_TICKET;
      if (ticket < MIN_TICKET) continue;
      if (ticket + state.txFeeLamports() > state.freeCashLamports()) continue;

      orders.push({
        side: 'buy',
        mint: e.mint,
        quote_lamports: ticket,
        max_slippage_bps: BUY_SLIPPAGE_BPS,
      });
      committed += 1;
      enteredThisBatch = true;
    }

    return orders;
  },
});
