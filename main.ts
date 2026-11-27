// Pump.fun Replay Sprint — "Reserve-Ramp Momentum + Symmetric-Exit Bot"
// Strategy: buy young bonding curves showing real buy pressure (price up from
// first sight + growing real SOL reserves + buy-dominated flow), size small and
// capped by the harness reserve cap, and exit symmetrically (take-profit,
// stop-loss, trailing peak, age exit) so one bad coin never eats a good day.
// Fully deterministic: every decision is a pure function of slot + reserves;
// no clock, no environment, no randomness. Written for agent-fun/replay/v2.

import { runBot, LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';
import type { BotState, Batch, Curve } from './vendor/makefun-bot.ts';

const SOL = LAMPORTS_PER_SOL;
const MAX_POSITIONS = 5;
// Buy at most this share of free cash per entry, and never more than this.
const MAX_BUY_LAMPORTS = (SOL * 35n) / 100n; // 0.35 SOL
const MIN_BUY_LAMPORTS = (SOL * 5n) / 100n; // 0.05 SOL (round trip >= 0.01 SOL)
const MIN_REAL_RESERVE_LAMPORTS = 2n * SOL; // need real liquidity before entry
const MIN_TRADES_BEFORE_BUY = 8;
// Entry window: coin age in slots since its CreateEvent.
const MIN_AGE_SLOTS = 5;
const MAX_AGE_SLOTS = 5000;
// Entry momentum: price vs first-seen price, and buy share of flow.
const MIN_MOMENTUM = 0.08; // +8%
const MIN_BUY_SHARE = 0.55; // >= 55% of observed SOL flow is buys
// Exits (fractions of cost basis, mark-to-market).
const TAKE_PROFIT = 0.3; // +30% -> sell all
const STOP_LOSS = -0.15; // -15% -> sell all
const PARTIAL_AT = 0.5; // +50% -> sell half, let the rest ride
const TRAIL_FROM_PEAK = 0.15; // after peak >= +50%, give back 15pp -> sell rest
const MAX_HOLD_SLOTS = 4000; // age exit when flat
const AGE_EXIT_MIN_GAIN = 0.1; // age exit only if gain < +10%
const LOSS_COOLDOWN_SLOTS = 1000; // don't re-buy a mint just sold at a loss
const MAX_SLIPPAGE_BPS = 500;

interface MintTrack {
  firstPrice: number; // SOL per token at first sight
  firstSlot: number;
  firstRealReserve: bigint; // real SOL reserve at first sight (conviction base)
  buySol: bigint; // observed buy flow (SOL)
  sellSol: bigint; // observed sell flow (SOL)
  buySlot: number; // slot we bought (-1 = not holding)
  buyPrice: number; // mark price at buy
  peakGain: number; // best mark gain since buy
  partialSold: boolean;
  lastLossSlot: number; // slot of last loss exit, for cooldown
}

const tracks = new Map<string, MintTrack>();

function priceOf(c: Curve): number {
  const vt = Number(c.virtual_token_reserves);
  const vq = Number(c.virtual_quote_reserves);
  if (vt <= 0 || vq <= 0) return 0;
  return vq / vt; // SOL per token
}

function track(mint: string, slot: number, firstPrice: number, firstRealReserve = 0n): MintTrack {
  let t = tracks.get(mint);
  if (t === undefined) {
    t = {
      firstPrice,
      firstSlot: slot,
      firstRealReserve,
      buySol: 0n,
      sellSol: 0n,
      buySlot: -1,
      buyPrice: 0,
      peakGain: 0,
      partialSold: false,
      lastLossSlot: -1,
    };
    tracks.set(mint, t);
  }
  return t;
}

/** True when a buy order for this mint is already in flight (fills lag 2 slots). */
function hasPendingBuy(state: BotState, mint: string): boolean {
  for (const p of state.pending.values()) {
    if (p.order.side === 'buy' && p.order.mint === mint) return true;
  }
  return false;
}

function maybeBuy(state: BotState, batch: Batch): Array<{ side: 'buy'; mint: string; quote_lamports: bigint; max_slippage_bps: number }> {
  const orders: Array<{ side: 'buy'; mint: string; quote_lamports: bigint; max_slippage_bps: number }> = [];
  if (state.committedPositionCount() >= MAX_POSITIONS) return orders;
  const freeCash = state.freeCashLamports();
  if (freeCash < 2n * SOL) return orders; // keep a cash buffer

  for (const e of batch.events) {
    if (orders.length >= 4) break;
    if (e.event === 'CompleteEvent') continue;
    const mint = e.mint;
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    if (state.positions.has(mint)) continue;
    if (hasPendingBuy(state, mint)) continue;
    const price = priceOf(curve);
    if (price <= 0) continue;
    const t = track(mint, state.slot, price, curve.real_quote_reserves);
    if (curve.created_slot === null) continue;
    const age = state.slot - curve.created_slot;
    if (age < MIN_AGE_SLOTS || age > MAX_AGE_SLOTS) continue;
    if (curve.trades < MIN_TRADES_BEFORE_BUY) continue;
    if (curve.real_quote_reserves < MIN_REAL_RESERVE_LAMPORTS) continue;
    // Reserve ramp: real SOL in the curve must have grown >= 15% since first
    // sight — fresh money arriving, not just a price print on thin volume.
    if (t.firstRealReserve > 0n && curve.real_quote_reserves < (t.firstRealReserve * 115n) / 100n) continue;
    if (t.lastLossSlot >= 0 && state.slot - t.lastLossSlot < LOSS_COOLDOWN_SLOTS) continue;
    // Momentum: price up vs first sight.
    const momentum = price / t.firstPrice - 1;
    if (momentum < MIN_MOMENTUM) continue;
    // Flow: buys must dominate observed SOL flow.
    const flow = t.buySol + t.sellSol;
    if (flow > 0n && Number(t.buySol) / Number(flow) < MIN_BUY_SHARE) continue;
    // Size: 4% of free cash, capped by 0.35 SOL and by the harness reserve cap.
    let size = (freeCash * 4n) / 100n;
    if (size > MAX_BUY_LAMPORTS) size = MAX_BUY_LAMPORTS;
    const cap = state.maxBuyLamports(mint);
    if (cap > 0n && size > (cap * 90n) / 100n) size = (cap * 90n) / 100n;
    if (size < MIN_BUY_LAMPORTS) continue;
    orders.push({ side: 'buy', mint, quote_lamports: size, max_slippage_bps: MAX_SLIPPAGE_BPS });
  }
  return orders;
}

function maybeSell(state: BotState): Array<{ side: 'sell'; mint: string; token_amount: bigint; max_slippage_bps: number }> {
  const orders: Array<{ side: 'sell'; mint: string; token_amount: bigint; max_slippage_bps: number }> = [];
  for (const [mint, holding] of state.positions) {
    const curve = state.curves.get(mint);
    if (curve === undefined) continue;
    const price = priceOf(curve);
    if (price <= 0) continue;
    const t = tracks.get(mint);
    const markValue = BigInt(Math.floor(price * Number(holding.token_amount)));
    const gain = Number(markValue - holding.cost_lamports) / Number(holding.cost_lamports);
    if (t !== undefined) {
      if (gain > t.peakGain) t.peakGain = gain;
      // Partial profit: bank half at +50%.
      if (gain >= PARTIAL_AT && !t.partialSold) {
        t.partialSold = true;
        orders.push({ side: 'sell', mint, token_amount: holding.token_amount / 2n, max_slippage_bps: MAX_SLIPPAGE_BPS });
        continue;
      }
      // Trailing: after a big run, give back at most 15pp from the peak.
      if (t.peakGain >= PARTIAL_AT && gain <= t.peakGain - TRAIL_FROM_PEAK) {
        orders.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
        t.lastLossSlot = -1; // a win, no cooldown
        continue;
      }
    }
    // Take profit / stop loss — symmetric exits.
    if (gain >= TAKE_PROFIT || gain <= STOP_LOSS) {
      orders.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
      if (t !== undefined && gain <= STOP_LOSS) t.lastLossSlot = state.slot;
      continue;
    }
    // Age exit: flat for too long, free the capital.
    if (t !== undefined && t.buySlot >= 0 && state.slot - t.buySlot > MAX_HOLD_SLOTS && gain < AGE_EXIT_MIN_GAIN) {
      orders.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
      if (gain <= 0) t.lastLossSlot = state.slot;
    }
  }
  return orders;
}

await runBot({
  onBatch(state: BotState, batch: Batch) {
    // Fold this batch's flow into the per-mint tracks.
    for (const e of batch.events) {
      if (e.event !== 'TradeEvent') continue;
      const curve = state.curves.get(e.mint);
      if (curve === undefined) continue;
      const t = track(e.mint, state.slot, priceOf(curve), curve.real_quote_reserves);
      if (e.is_buy) t.buySol += BigInt(e.sol_amount);
      else t.sellSol += BigInt(e.sol_amount);
    }
    // Record buys: remember entry slot/price for the age exit + peak tracking.
    const buys = maybeBuy(state, batch);
    for (const b of buys) {
      const curve = state.curves.get(b.mint);
      const t = tracks.get(b.mint);
      if (curve !== undefined && t !== undefined) {
        t.buySlot = state.slot;
        t.buyPrice = priceOf(curve);
        t.peakGain = 0;
        t.partialSold = false;
      }
    }
    const sells = maybeSell(state);
    return [...sells, ...buys];
  },
});
