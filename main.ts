// BTC 24h race bot — chunk-trend, round btc-race-24h-20261201-1800.
//
// Race: 1,440 one-minute cbBTC/USDC bars, $1,000 paper, long only.
// An order decided on bar t fills at the open of bar t+1, and a full
// round trip costs about 26 bps in fees, slippage and impact. A trade
// has to ride a move bigger than that; trading noise bleeds a few
// basis points per round trip.
//
// The plan, in three parts:
//   1. Regime gate — a slow EMA pair (60 vs 70 on 1-minute closes)
//      decides whether holding is allowed at all. While the fast line
//      sits below the slow one, the bot walks out of any position in
//      $105 slices, one slice per bar, and stays flat.
//   2. Build — while the gate is up, the bot stacks into the position
//      $100 at a time, one slice per bar, until it holds about $1,000.
//   3. Churn — once full, a fast EMA pair (5 vs 13) keeps the bot
//      working through chop: a cross up tops the position back up by
//      $100, a cross down trims $105, never below a $100 floor. A
//      holding under $200 is dumped whole instead of being nibbled.
//
// Two guardrails from measuring the real harness:
//   * The first 30 bars are watched, never traded. EMAs seeded on the
//     very first close wobble for a while, and trading that wobble
//     cost about $2.90 on the previous 24h dev window.
//   * Sells are $105, not $100: the harness truncates a $100 sell's
//     quantity to a hair under the $100 minimum notional and rejects
//     it, so the extra $5 is what makes the sell land at all.
//
// No clock, no environment, no randomness anywhere. The bot is a pure
// function of the bars it has seen, so the two official runs print
// identical action logs.
//
// Where the numbers come from: the previous round's settings (regime
// 40/90, churn 3/8) were re-graded on this round's fresh 24h dev
// window (+$20.98, 145 trades) and then swept again here — regime
// spans 20–60 x 50–120, settle bars 15–45, buy chunks $100–$150,
// exit chunks $105–$158, churn pairs 2/5, 3/8, 5/13. The winner,
// regime 60/70 with churn 5/13, scores +$22.30 on this window and
// +$13.42 on the previous round's independent 24h window (total
// +$35.71, best of all candidates on the combined two windows; the
// reused 40/90 settings total +$34.53). No variant beat the kit
// momentum baseline's +$29.67 on this dev window — that score rests
// on a single 1-trade dip catch, and chasing it would be overfitting
// to one bar. This bot is kept because it earns on both windows with
// 95–145 trades, not because it peaked on one.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// All money in integer quote units: 1 USDC = 1,000,000 units.
const CFG = {
  target: 1_000_000_000n, // $1,000 — the full position we build toward
  buyStep: 100_000_000n, // $100 — one buy slice per bar
  sellStep: 105_000_000n, // $105 — one sell slice per bar (see note above)
  churnFloor: 100_000_000n, // $100 — churn trims never sell below this
  dust: 200_000_000n, // $200 — below this, sell the remainder whole
  settleBars: 30, // bars to watch before the first trade is allowed
  maxSlippageBps: 10_000, // wide open, matching the kit baselines
} as const;

// Market scales, learned from the hello message.
const scales = { price: 5, qty: 8, quote: 6 };

// One exponential moving average, seeded on the first close it sees.
function makeEma(span: number) {
  const alpha = 2 / (span + 1);
  let level: number | null = null;
  return (price: number): number => {
    if (level === null) {
      level = price;
      return level;
    }
    level += alpha * (price - level);
    return level;
  };
}

// Fast pair drives the churn at full size; slow pair is the regime gate.
const churnFast = makeEma(5);
const churnSlow = makeEma(13);
const gateFast = makeEma(60);
const gateSlow = makeEma(70);
let prevChurnGap: number | null = null;

// How many units of the market `notional` quote units buy at `priceRaw`.
// Truncated, never rounded up, so a buy never overspends.
function qtyFor(notional: bigint, priceRaw: bigint): bigint {
  const num = 10n ** BigInt(scales.qty + scales.price);
  const den = 10n ** BigInt(scales.quote);
  return (notional * num) / (priceRaw * den);
}

function buy(notional: bigint): OrderInput {
  return { side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: CFG.maxSlippageBps };
}

function sell(qty: bigint): OrderInput {
  return { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: CFG.maxSlippageBps };
}

// Sell one exit slice, or the whole holding when the remainder is small
// or the slice does not fit inside it. Gate exits and churn trims share
// exactly this rule, so both paths behave the same way.
function exitOneSlice(heldQty: bigint, heldValue: bigint, priceRaw: bigint): OrderInput {
  if (heldValue < CFG.dust) return sell(heldQty);
  const slice = qtyFor(CFG.sellStep, priceRaw);
  if (slice <= 0n || slice >= heldQty) return sell(heldQty);
  return sell(slice);
}

await runBars({
  onHello(state: BarsState) {
    const first = state.hello.symbols[0];
    if (first !== undefined) {
      scales.price = first.price_scale;
      scales.qty = first.qty_scale;
    }
    scales.quote = state.hello.capital.quote_scale;
  },
  onBatch(state: BarsState, batch): OrderInput[] {
    // A batch with no bar for our market carries no new price. Deciding
    // on the previous close would feed the same price into the averages
    // twice, so such a batch is ignored completely — not even the
    // averages move.
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const priceRaw = BigInt(bar.c);
    const price = Number(priceRaw) / 10 ** scales.price;

    // Feed every average on every priced bar, including warm-up and
    // settling bars: the averages must be live by the time trading
    // starts, and the cross state must be tracked from the beginning.
    const fast = churnFast(price);
    const slow = churnSlow(price);
    const gateUp = gateFast(price) > gateSlow(price);
    const gap = fast - slow;
    const crossedUp = prevChurnGap !== null && prevChurnGap <= 0 && gap > 0;
    const crossedDown = prevChurnGap !== null && prevChurnGap >= 0 && gap < 0;
    prevChurnGap = gap;

    // Warm-up batches and the settling stretch seed the averages only.
    if (state.warmingUp) return [];
    if (state.seq < CFG.settleBars) return [];

    const holding = state.positions.get(SYMBOL);
    const heldQty = holding === undefined ? 0n : holding.qty;
    const heldValue = heldQty > 0n ? state.value(SYMBOL, heldQty, priceRaw) : 0n;
    const cash = state.cash;
    const headroom = state.weightRoom(SYMBOL);

    // Gate down: walk out in slices; flat here just waits it out.
    if (!gateUp) {
      if (heldQty === 0n) return [];
      return [exitOneSlice(heldQty, heldValue, priceRaw)];
    }

    // Gate up, still building: one $100 slice per bar toward the target.
    if (heldValue < CFG.target - 1n) {
      if (cash < CFG.buyStep || headroom < CFG.buyStep) return [];
      return [buy(CFG.buyStep)];
    }

    // Gate up, already full: churn on the fast cross. A cross up tops
    // the position back up; a cross down trims it, never below the floor.
    const ceiling = CFG.target + CFG.buyStep;
    if (crossedUp && heldValue < ceiling - 1n) {
      if (cash < CFG.buyStep || headroom < CFG.buyStep) return [];
      return [buy(CFG.buyStep)];
    }
    if (crossedDown && heldValue > CFG.churnFloor + 1n) {
      return [exitOneSlice(heldQty, heldValue, priceRaw)];
    }
    return [];
  },
});
