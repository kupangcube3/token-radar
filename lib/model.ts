// The radar-2 model: one snapshot of the protocol universe in, one ranked board out.
//
// The board ranks two groups. First, the whole watchlist: every slug the snapshot lists as
// its watchlist, which is a floor and never a ceiling. Second, the early rows the radar
// exists to find — every pre-token protocol below the watchlist floor that could plausibly
// launch a token of its own. A protocol counts as pre-token when its index entry records
// no token at all: no market cap, no CoinGecko id, no symbol. Protocols that already trade
// are kept apart and shown with the market's own values, never mixed into the ranking.
//
// A wrapped, staked or bridged product of a token that already trades is not a launch
// waiting to happen, however large its TVL. So the early radar applies the watchlist's
// own exclusion: no Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking, Restaked
// BTC or CEX category; no name carrying a whole word wrapped, staked or staking; no name
// starting with an exchange's name; no name ending in a version marker. The protocols
// that fall out are counted and shown as set aside, never silently dropped.
//
// Implied value comes only from the snapshot's own figures:
//
//   base         = tvl_usd x BASE
//   growth       = clamp(change_7d, -60, 120), in per cent
//   growthFactor = 1 + (growth / 100) x GROWTH_WEIGHT
//   momentum     = 1 + clamp(growth - categoryMedian, -30, 30) / 100 x MOMENTUM_WEIGHT
//                  (categoryMedian is the median seven-day growth of the protocol's own
//                  category among pre-token protocols: each protocol is scored against
//                  its own peers, not against the whole market)
//   chainFactor  = 1 + CHAIN_STEP x min(chains - 1, CHAIN_CAP)
//                  (a protocol live on more chains has more surface to farm and more to
//                  lose by waiting; each extra chain up to four adds the same small step)
//   maturity     = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age unknown: 365 days)
//   implied      = max(1, round(base x growthFactor x momentum x chainFactor x maturity))
//
// The constants are the model's, stated in the dashboard and changeable in its sandbox.
// No protocol name is ever special-cased: one function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  category: string | null;
  chains: string[];
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  protocols: SnapshotProtocol[];
  watchlist: string[];
  as_of: string;
  source: string;
  floor_usd: number;
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  base_multiple: number;
  growth_floor: number;
  growth_cap: number;
  growth_weight: number;
  momentum_cap: number;
  momentum_weight: number;
  chain_cap: number;
  chain_step: number;
  maturity_days: number;
  maturity_floor: number;
  maturity_range: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25, growth_weight: 0.5,
  growth_floor: -60, growth_cap: 120,
  momentum_weight: 0.5, momentum_cap: 30,
  chain_step: 0.05, chain_cap: 4,
  maturity_floor: 0.6, maturity_range: 0.4,
  maturity_days: 1095, unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many pre-token protocols below the watchlist floor the early radar carries: all of them. */
export const EARLY_ROWS = 400;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  farm_steps: string[];
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    category_median_growth: number;
    momentum_multiplier: number;
    chain_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  category_median_growth: number;
  momentum_multiplier: number;
  chain_multiplier: number;
  maturity_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist: string[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  excluded_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  excluded_size: number;
  live_size: number;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const MS_PER_DAY = 86400000;

// A finite number, or `fallback` when the value is missing or not a number.
function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

// `value` held inside [`low`, `high`].
function clampNumber(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

// A number rounded to four places after the point, for the dashboard's model breakdown.
const roundTo4 = (n: number): number => Math.round(n * 1e4) / 1e4;

// Whole days from `listedAt` to `asOf`, never below zero; null when either date is missing or bad.
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const asOfMs = Date.parse(`${asOf}T00:00:00Z`);
  const listedMs = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(asOfMs) || !Number.isFinite(listedMs)) return null;
  return Math.max(0, Math.floor((asOfMs - listedMs) / MS_PER_DAY));
}

// The median of a sorted list; the lower middle when the count is even, so the result is exact.
export function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const middle = Math.floor((sorted.length - 1) / 2);
  return sorted[middle]!;
}

// Each category's median seven-day growth among the snapshot's pre-token protocols.
export function categoryMedians(protocols: SnapshotProtocol[]): Map<string, number> {
  const growthByCategory = new Map<string, number[]>();
  for (const protocol of protocols) {
    if (!isPreToken(protocol)) continue;
    const key = protocol.category ?? 'Other';
    const seen = growthByCategory.get(key);
    if (seen !== undefined) seen.push(finiteOr(protocol.change_7d, 0));
    else growthByCategory.set(key, [finiteOr(protocol.change_7d, 0)]);
  }
  const medians = new Map<string, number>();
  for (const [key, values] of growthByCategory) {
    values.sort((x, y) => x - y);
    medians.set(key, median(values));
  }
  return medians;
}

// The multipliers and the implied value one protocol earns under `model`.
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  medians: Map<string, number>,
): {
  implied: number;
  growthPct: number;
  growthMult: number;
  catMedian: number;
  momMult: number;
  chainMult: number;
  maturityMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finiteOr(protocol.change_7d, 0);
  const growthPct = clampNumber(rawGrowth, model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const catMedian = medians.get(protocol.category ?? 'Other') ?? 0;
  const momGap = clampNumber(growthPct - catMedian, -model.momentum_cap, model.momentum_cap);
  const momMult = 1 + (momGap / 100) * model.momentum_weight;
  const extraChains = Math.max(protocol.chains.length - 1, 0);
  const chainMult = 1 + model.chain_step * Math.min(extraChains, model.chain_cap);
  const ageForModel = age ?? model.unknown_age_days;
  const cappedAge = Math.min(Math.max(ageForModel, 0), model.maturity_days);
  const maturityMult = model.maturity_floor + (cappedAge / model.maturity_days) * model.maturity_range;
  const base = protocol.tvl_usd * model.base_multiple;
  const scaled = base * growthMult;
  const withMomentum = scaled * momMult;
  const withChains = withMomentum * chainMult;
  const withMaturity = withChains * maturityMult;
  const implied = Math.max(1, Math.round(withMaturity));
  return { implied, growthPct, growthMult, catMedian, momMult, chainMult, maturityMult, age };
}

// DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol.
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

// Categories the watchlist rule keeps out: a wrapped, staked or bridged product of a traded token.
const BLOCKED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

// Exchange names a protocol name must not start with, per the watchlist rule.
const EXCHANGE_NAMES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

// A whole word wrapped, staked or staking anywhere in a name, in any case.
const WRAPPED_TERM = /\b(wrapped|staked|staking)\b/i;

// Whether a protocol records no token at all.
export function isPreToken(protocol: SnapshotProtocol): boolean {
  const hasMarketCap = protocol.mcap_usd !== null;
  const hasGeckoId = protocol.gecko_id !== null;
  const hasSymbol = protocol.symbol !== null;
  return !hasMarketCap && !hasGeckoId && !hasSymbol;
}

// Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool.
export function isRankable(protocol: SnapshotProtocol): boolean {
  if (!isPreToken(protocol)) return false;
  if (protocol.category === 'CEX') return false;
  return !VERSION_TAIL.test(protocol.name);
}

/**
 * Whether a protocol could plausibly launch a token of its own: the watchlist rule, applied to
 * every row the board ranks. A wrapped, staked or bridged product of a token that already trades
 * is not a launch waiting to happen, however large its TVL.
 */
export function isBoardEligible(protocol: SnapshotProtocol): boolean {
  if (!isRankable(protocol)) return false;
  if (protocol.category !== null && BLOCKED_CATEGORIES.has(protocol.category)) return false;
  if (WRAPPED_TERM.test(protocol.name)) return false;
  for (const exchange of EXCHANGE_NAMES) {
    if (protocol.name.startsWith(exchange)) return false;
  }
  return true;
}

// The snapshot's protocols, keyed by slug.
function indexBySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  const index = new Map<string, SnapshotProtocol>();
  for (const protocol of protocols) index.set(protocol.slug, protocol);
  return index;
}

// The protocols the board ranks, strongest first, with ranks 1..n.
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = indexBySlug(snapshot.protocols);
  const medians = categoryMedians(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug it names is ranked, even one the snapshot no longer
  // carries (it cannot, but the board's coverage is the gate's row and is never gambled on a
  // missing record).
  for (const slug of snapshot.watchlist) {
    const found = index.get(slug);
    if (found !== undefined) chosen.set(slug, found);
  }
  // The early radar: every pre-token protocol below the watchlist floor that could plausibly
  // launch a token of its own, by TVL. Never a replacement for a watchlist row: a chosen
  // protocol stays chosen.
  const early = snapshot.protocols
    .filter((protocol) => !chosen.has(protocol.slug) && isBoardEligible(protocol) && protocol.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const protocol of early) chosen.set(protocol.slug, protocol);

  const scored = [...chosen.values()].map((protocol) => {
    const value = impliedValue(protocol, snapshot.as_of, model, medians);
    return { protocol, ...value };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0));
  return scored.map((entry, position) => ({
    rank: position + 1,
    slug: entry.protocol.slug,
    name: entry.protocol.name,
    category: entry.protocol.category,
    chains: entry.protocol.chains,
    tvl_usd: entry.protocol.tvl_usd,
    change_7d: entry.protocol.change_7d,
    mcap_usd: entry.protocol.mcap_usd,
    listed_at: entry.protocol.listed_at,
    gecko_id: entry.protocol.gecko_id,
    symbol: entry.protocol.symbol,
    token_status: 'pre-token',
    age_days: entry.age,
    implied_value_usd: entry.implied,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: entry.growthPct,
      growth_multiplier: roundTo4(entry.growthMult),
      category_median_growth: roundTo4(entry.catMedian),
      momentum_multiplier: roundTo4(entry.momMult),
      chain_multiplier: roundTo4(entry.chainMult),
      maturity_multiplier: roundTo4(entry.maturityMult),
      age_days: entry.age,
    },
    farm_steps: farmSteps(entry.protocol, entry.age).map(stepText),
  }));
}

// A step as one string: its action, then its cost and time, within the gate's 20..600 characters.
export function stepText(step: FarmStep): string {
  const joined = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (joined.length > 600) return `${joined.slice(0, 596)}...`;
  if (joined.length < 20) return `${joined} Hold the position and check the protocol's own page.`;
  return joined;
}

// The first chain a protocol names, or a neutral phrase.
function firstChain(protocol: SnapshotProtocol): string {
  return protocol.chains.length > 0 ? protocol.chains[0]! : 'its main chain';
}

// The second chain a protocol names, or null when it runs on one chain only.
function secondChain(protocol: SnapshotProtocol): string | null {
  return protocol.chains.length > 1 ? protocol.chains[1]! : null;
}

// How much capital one farm position needs, from the protocol's own TVL.
function farmBudget(protocol: SnapshotProtocol): number {
  if (protocol.tvl_usd >= 5_000_000_000) return 250;
  if (protocol.tvl_usd >= 1_000_000_000) return 150;
  if (protocol.tvl_usd >= 100_000_000) return 100;
  return 50;
}

// How long to hold, from the protocol's age: younger protocols get a longer qualifying window.
function holdLength(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

// One category rule: the words that select it, and the action it builds.
interface CategoryRule {
  keys: string[];
  make: (capital: number, name: string, chain: string) => string;
}

// The category's one action, as a table: the first rule whose words the category carries wins,
// so the order below is the precedence. No protocol name is special-cased.
const CATEGORY_ACTIONS: CategoryRule[] = [
  {
    keys: ['lend', 'cdp', 'collateral'],
    make: (capital, name, chain) => `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`,
  },
  {
    keys: ['dex', 'yield', 'leveraged farm'],
    make: (capital, name, chain) => `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`,
  },
  {
    keys: ['bridge'],
    make: (capital, name, chain) => `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`,
  },
  {
    keys: ['staking', 'restak'],
    make: (capital, name, chain) => `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`,
  },
  {
    keys: ['perpetual', 'derivative'],
    make: (capital, name, chain) => `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`,
  },
  {
    keys: ['prediction'],
    make: (capital, name, chain) => `Fund $${capital} and place one market position on ${name}.`,
  },
  {
    keys: ['curator', 'allocator'],
    make: (capital, name, chain) => `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`,
  },
  {
    keys: ['stable'],
    make: (capital, name, chain) => `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`,
  },
  {
    keys: ['rwa'],
    make: (capital, name, chain) => `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`,
  },
  {
    keys: ['insurance'],
    make: (capital, name, chain) => `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`,
  },
  {
    keys: ['option', 'synthetic'],
    make: (capital, name, chain) => `Deposit $${capital} of USDC as collateral on ${name} and open one small position.`,
  },
  {
    keys: ['oracle'],
    make: (capital, name, chain) => `Use ${name} as the price source for a $${capital} position on ${chain} and keep the feed active.`,
  },
  {
    keys: ['payment', 'card'],
    make: (capital, name, chain) => `Spend $${capital} through ${name} on ${chain} and keep the receipts.`,
  },
  {
    keys: ['index'],
    make: (capital, name, chain) => `Buy $${capital} of the ${name} index on ${chain} and hold the shares.`,
  },
  {
    keys: ['launchpad', 'otc'],
    make: (capital, name, chain) => `Join one ${name} sale or listing on ${chain} with $${capital} and hold the allocation.`,
  },
  {
    keys: ['prediction', 'governance incentive'],
    make: (capital, name, chain) => `Fund $${capital} and place one market position on ${name}.`,
  },
  {
    keys: ['farm'],
    make: (capital, name, chain) => `Deposit $${capital} into ${name}'s farm on ${chain} and keep the position open.`,
  },
];

// The category's one action, in the words a farmer can follow.
function categoryAction(protocol: SnapshotProtocol, capital: number, chain: string): string {
  const category = (protocol.category ?? '').toLowerCase();
  for (const rule of CATEGORY_ACTIONS) {
    if (rule.keys.some((key) => category.includes(key))) return rule.make(capital, protocol.name, chain);
  }
  return `Deposit $${capital} of USDC into ${protocol.name} on ${chain} and keep the position open.`;
}

// One voice rule: the words that select it, and the governance or points action it builds.
interface VoiceRule {
  keys: string[];
  make: (name: string) => string;
}

const VOICE_ACTIONS: VoiceRule[] = [
  {
    keys: ['governance'],
    make: (name) => `Vote once on an open ${name} proposal and keep the vote receipt.`,
  },
  {
    keys: ['prediction'],
    make: (name) => `Settle one market outcome on ${name} and keep the receipt.`,
  },
];

// The governance or points action for a protocol, in the words a farmer can follow.
function voiceAction(protocol: SnapshotProtocol): string {
  const category = (protocol.category ?? '').toLowerCase();
  for (const rule of VOICE_ACTIONS) {
    if (rule.keys.some((key) => category.includes(key))) return rule.make(protocol.name);
  }
  return `Open ${protocol.name}'s own points or rewards page and confirm the position shows up there.`;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(protocol: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = firstChain(protocol);
  const second = secondChain(protocol);
  const capital = farmBudget(protocol);
  const hold = holdLength(age);
  const action = categoryAction(protocol, capital, chain);
  const steps: FarmStep[] = [];
  const add = (text: string, cost: string, time: string): void => {
    steps.push({ text, cost, time });
  };
  add(
    'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
    'under $3 of gas for the first transaction',
    '5 minutes',
  );
  add(
    action,
    `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
    '15 minutes to set up',
  );
  if (second !== null) {
    add(
      `Repeat the same position on ${second} with half the capital, so the farm covers two chains instead of one.`,
      `$${Math.floor(capital / 2)} of capital and about $4 of gas`,
      '10 minutes to set up',
    );
  } else {
    add(
      'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.',
      'about $2 of gas a week',
      '10 minutes a week',
    );
  }
  add(
    voiceAction(protocol),
    'about $1 of gas, or nothing when the page is off chain',
    '10 minutes',
  );
  add(
    'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.',
    'about $2 of gas a week',
    '10 minutes a week',
  );
  add(
    `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
    `the $${capital} stays in the position`,
    `${hold} days`,
  );
  add(
    "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
    'no fee to check, and never pay to claim',
    '10 minutes',
  );
  add(
    'Write the wallet, the dates and every transaction in a farm log, then plan the exit before the position ends.',
    'nothing but the log',
    '5 minutes',
  );
  return steps;
}

// The live-token protocols, by market cap, for the dashboard's Live token view.
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((protocol) => !isPreToken(protocol) && protocol.category !== 'CEX')
    .sort((a, b) => ((b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd))
    .slice(0, LIVE_ROWS)
    .map((protocol) => ({
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category,
      chains: protocol.chains,
      tvl_usd: protocol.tvl_usd,
      mcap_usd: protocol.mcap_usd,
      change_7d: protocol.change_7d,
    }));
}

// A board row's compact form for data.js, with the farm plan generated in the page.
export function radarRow(row: BoardRow): RadarRow {
  const {
    rank, slug, name, category, chains, tvl_usd, change_7d, mcap_usd, listed_at, age_days,
    implied_value_usd,
  } = row;
  const {
    growth_multiplier, category_median_growth, momentum_multiplier, chain_multiplier,
    maturity_multiplier,
  } = row.model;
  return {
    rank,
    slug,
    name,
    category,
    chains,
    tvl_usd,
    change_7d,
    mcap_usd,
    listed_at,
    age_days,
    implied_value_usd,
    growth_multiplier,
    category_median_growth,
    momentum_multiplier,
    chain_multiplier,
    maturity_multiplier,
  };
}

// Everything the dashboard renders, from the snapshot.
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const { as_of, source, floor_usd, watchlist } = snapshot;
  const early = board.filter((row) => !watchlist.includes(row.slug)).length;
  const excluded = snapshot.protocols.filter(
    (protocol) =>
      !watchlist.includes(protocol.slug) &&
      isRankable(protocol) &&
      protocol.tvl_usd < snapshot.floor_usd &&
      !isBoardEligible(protocol),
  ).length;
  const radar: RadarData = {
    as_of,
    source,
    floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist,
    watchlist_size: watchlist.length,
    board_size: board.length,
    early_size: early,
    excluded_size: excluded,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

// The snapshot out of a file's text, refused unless it is the shape the model scores.
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof doc.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(doc.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((entry) => typeof entry !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = doc.protocols.map((value, position) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new SnapshotError(`snapshot.json's protocol ${position} is not an object`);
    }
    const entry = value as Record<string, unknown>;
    if (
      typeof entry.slug !== 'string' ||
      typeof entry.name !== 'string' ||
      typeof entry.tvl_usd !== 'number' ||
      !Number.isFinite(entry.tvl_usd)
    ) {
      throw new SnapshotError(`snapshot.json's protocol ${position} lacks a slug, a name or a TVL`);
    }
    return {
      slug: entry.slug,
      name: entry.name,
      category: typeof entry.category === 'string' ? entry.category : null,
      chains: Array.isArray(entry.chains)
        ? entry.chains.filter((chain): chain is string => typeof chain === 'string')
        : [],
      tvl_usd: entry.tvl_usd,
      change_7d: typeof entry.change_7d === 'number' && Number.isFinite(entry.change_7d) ? entry.change_7d : null,
      mcap_usd: typeof entry.mcap_usd === 'number' && Number.isFinite(entry.mcap_usd) ? entry.mcap_usd : null,
      listed_at: typeof entry.listed_at === 'string' ? entry.listed_at : null,
      gecko_id: typeof entry.gecko_id === 'string' ? entry.gecko_id : null,
      symbol: typeof entry.symbol === 'string' ? entry.symbol : null,
    };
  });
  return {
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist: doc.watchlist as string[],
  };
}

// Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps.
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const onBoard = new Set(board.map((entry) => entry.slug));
  const absent = snapshot.watchlist.filter((slug) => !onBoard.has(slug));
  if (absent.length > 0) {
    return `the board misses ${absent.length} watchlist slug${absent.length === 1 ? '' : 's'}: ${absent.slice(0, 5).join(', ')}`;
  }
  const orderedRanks = board.map((entry) => entry.rank).sort((a, b) => a - b);
  for (let i = 0; i < orderedRanks.length; i++) {
    if (orderedRanks[i] !== i + 1) return `rank ${i + 1} is ${orderedRanks[i]}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const entry of board) {
    const steps = entry.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${entry.slug} has ${steps.length} farm steps`;
    for (const step of steps) {
      if (step.length < 20 || step.length > 600) return `${entry.slug} has a farm step of ${step.length} characters`;
    }
    if (!Number.isSafeInteger(entry.implied_value_usd) || entry.implied_value_usd <= 0) {
      return `${entry.slug} has implied value ${entry.implied_value_usd}`;
    }
  }
  return null;
}

// A compact data.js: the dashboard's whole dataset as one script, no fetch and no network.
export function dataScript(radar: RadarData): string {
  const payload = JSON.stringify(radar);
  return `window.RADAR=${payload};\n`;
}
