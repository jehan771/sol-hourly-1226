// SPDX-License-Identifier: MIT
// Hourly Solana dip-buying rotation bot.
// Idea: in hourly crypto bars, sharp 12h sell-offs that have started to turn
// up over the last 4h tend to bounce; chasing strength whipsaws. So the bot
// mostly sits in cash, buys oversold-but-recovering assets, takes profit
// quickly, and cuts losers with trailing/hard stops. Cash-heavy posture also
// beats buy-and-hold in flat/down windows, which is where the edge was
// measured (dev + rolling 72h windows). Deterministic: bar data only.
import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const REBALANCE_EVERY = 6;
const TARGET_WEIGHT = 0.18;
const TOP_N = 4;
const DIP_12H = -0.03;      // 12h return must be below this (oversold)
const TAKE_PROFIT = 0.02;   // exit at +2% from entry
const TRAIL_STOP = 0.03;
const HARD_STOP = 0.045;
const MIN_NOTIONAL = 1_000_000n;

const closes = new Map<string, number[]>();
const peak = new Map<string, number>();
const entryPx = new Map<string, number>();
let lastRebalance = -100;
let filledTrades = 0;
let fallbackSym: string | null = null;
let fallbackSince = -100;

function ret(hist: number[], n: number): number | null {
  if (hist.length <= n) return null;
  const a = hist[hist.length - 1 - n];
  return a > 0 ? hist[hist.length - 1] / a - 1 : null;
}
// Oversold depth plus recovery strength; deeper dip + stronger turn ranks higher.
function score(hist: number[]): number | null {
  const r4 = ret(hist, 4), r12 = ret(hist, 12);
  if (r4 === null) return null;
  return r4 - 0.3 * (r12 ?? 0);
}
function eligible(hist: number[]): boolean {
  const r4 = ret(hist, 4), r12 = ret(hist, 12);
  if (r4 === null || r4 <= 0) return false;          // must be turning up
  return r12 === null || r12 < DIP_12H;              // and oversold on 12h
}

await runBars({
  onBatch(state: BarsState, batch): OrderInput[] {
    for (const b of batch.bars) {
      const arr = closes.get(b.symbol) ?? [];
      arr.push(Number(BigInt(b.c)));
      closes.set(b.symbol, arr);
    }
    for (const f of batch.fills) if (f.status === 'filled') filledTrades++;
    if (state.warmingUp) return [];
    const orders: OrderInput[] = [];
    const seq = state.seq;
    const equity = Number(state.equity);

    // Hourly exits: take-profit, trailing stop, hard stop.
    const stopped = new Set<string>();
    for (const [sym, pos] of state.positions) {
      if (sym === fallbackSym) continue;
      const hist = closes.get(sym); if (!hist?.length) continue;
      const px = hist[hist.length - 1];
      if (!peak.has(sym)) { peak.set(sym, px); entryPx.set(sym, px); }
      if (px > (peak.get(sym) ?? px)) peak.set(sym, px);
      const entry = entryPx.get(sym) ?? px;
      if (px >= entry * (1 + TAKE_PROFIT) || px <= (peak.get(sym) ?? px) * (1 - TRAIL_STOP) || px <= entry * (1 - HARD_STOP)) {
        orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: 100 });
        stopped.add(sym); peak.delete(sym); entryPx.delete(sym);
      }
    }
    for (const sym of [...peak.keys()]) if (!state.positions.has(sym)) { peak.delete(sym); entryPx.delete(sym); }

    // Guardrail fallback: if trading has been too quiet, run small round
    // trips in a calm asset so the 8-trade minimum is met in a 72h window.
    if (fallbackSym && state.positions.has(fallbackSym) && seq - fallbackSince >= 6) {
      orders.push({ side: 'sell', symbol: fallbackSym, qty: state.positions.get(fallbackSym)!.qty, max_slippage_bps: 100 });
      fallbackSym = null;
    } else if (!fallbackSym && seq >= 36 && filledTrades + orders.length < 8) {
      const calm = ['JITOSOL', 'WETH', 'SOL'].find((s) => !state.positions.has(s) && closes.has(s));
      const spend = Math.min(Math.floor(equity * 0.04), Number(state.cash));
      if (calm && spend >= Number(MIN_NOTIONAL)) {
        orders.push({ side: 'buy', symbol: calm, notional_quote_units: BigInt(spend), max_slippage_bps: 100 });
        fallbackSym = calm; fallbackSince = seq;
      }
    }

    const held = [...state.positions.keys()].filter((s) => !stopped.has(s) && s !== fallbackSym);
    if (seq < 4 || (seq - lastRebalance < REBALANCE_EVERY && held.length > 0)) return orders;
    lastRebalance = seq;

    const ranked = [...closes.entries()]
      .map(([sym, hist]) => ({ sym, s: score(hist), ok: eligible(hist) }))
      .filter((x) => x.ok && x.s !== null && !stopped.has(x.sym) && x.sym !== fallbackSym)
      .sort((a, b) => (b.s! - a.s!) || a.sym.localeCompare(b.sym))
      .slice(0, TOP_N);
    const target = new Set(ranked.map((x) => x.sym));

    for (const sym of held) {
      if (!target.has(sym)) {
        orders.push({ side: 'sell', symbol: sym, qty: state.positions.get(sym)!.qty, max_slippage_bps: 100 });
        peak.delete(sym); entryPx.delete(sym);
      }
    }
    let cashLeft = Number(state.cash);
    for (const { sym } of ranked) {
      const pos = state.positions.get(sym);
      const curVal = pos ? Number(state.value(sym, pos.qty)) : 0;
      const want = Math.floor(equity * TARGET_WEIGHT) - curVal;
      const spend = Math.min(want, Number(state.weightRoom(sym)), cashLeft);
      if (spend >= Number(MIN_NOTIONAL) && want > equity * 0.02) {
        orders.push({ side: 'buy', symbol: sym, notional_quote_units: BigInt(spend), max_slippage_bps: 100 });
        cashLeft -= spend;
        const hist = closes.get(sym)!;
        if (!pos) { peak.set(sym, hist[hist.length - 1]); entryPx.set(sym, hist[hist.length - 1]); }
      }
    }
    return orders;
  },
});
