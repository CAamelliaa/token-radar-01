// Token Radar model, radar-2: one sealed snapshot in, one ranked board out.
//
// The board ranks every protocol the snapshot records as pre-token that the watchlist rule itself
// would keep: the watchlist is a floor, never a ceiling, so the board adds the eligible protocols
// below the floor too. A protocol is eligible when it records no token (no market cap, no CoinGecko
// id, no symbol), its category is not a wrapped / staked / bridged product's (Bridge, Canonical
// Bridge, Liquid Staking, Liquid Restaking, Restaked BTC, CEX), its name ends in no version marker,
// carries no whole word wrapped, staked or staking, and begins with no exchange's name. That is the
// house's own watchlist rule, applied to the whole snapshot; no protocol name is ever special-cased.
//
// Implied value follows only from the snapshot's own figures. The market's own pricing is read out
// of the snapshot: for each category, the median market-cap-to-TVL ratio of the live-token protocols
// in that category (three or more comparables, else the all-category median). A protocol's implied
// value is its TVL times that category multiple, times a growth multiplier from its seven-day TVL
// change, times a maturity multiplier from how long it has run with no token:
//
//   multiple   = median(mcap_usd / tvl_usd) over live-token protocols in the category
//                (n >= 3), else the all-category median; clamped to [0.05, 1.25]
//   growth     = clamp(change_7d, -50, 100) per cent; growthMult = 1 + (growth / 100) x 0.5
//   maturity   = 0.7 + 0.3 x min(age_days, 1095) / 1095   (age unknown: 365 days)
//   implied    = max(1, round(tvl_usd x multiple x growthMult x maturity))
//
// The dashboard states the formula and, for every row, the category multiple it used, so a reader
// can re-derive any rank from the snapshot alone. Live-token protocols are never mixed into the
// ranked board: they are shown apart, at the market's own values.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  multiple_floor: number;
  multiple_cap: number;
  min_category_comps: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1095,
  unknown_age_days: 365,
  multiple_floor: 0.05,
  multiple_cap: 1.25,
  min_category_comps: 3,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2';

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
  rank: number;
  slug: string;
  name: string;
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
  model: {
    category_multiple: number;
    category_comps: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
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
  category_multiple: number;
  category_comps: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  watchlist: boolean;
  farm_steps: string[];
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
  global_multiple: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories whose products are a wrapped, staked or bridged form of a token that already trades. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Exchange names a protocol name must not begin with. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whole-word wrapped / staked / staking in a protocol name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and not a wrapped, staked or bridged
 * product of a protocol whose token already trades. This is the snapshot's own watchlist rule,
 * applied to every protocol instead of only those above the floor.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  for (const e of EXCHANGES) if (p.name.startsWith(e)) return false;
  return true;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] as number : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/**
 * The category multiples, read out of the snapshot's own live-token protocols: for each category,
 * the median market-cap-to-TVL ratio of its live-token protocols, when it has at least
 * `min_category_comps` of them; every other category falls back to the all-category median.
 */
export function categoryMultiples(protocols: SnapshotProtocol[], model: ModelConstants): { byCategory: Map<string, { multiple: number; comps: number }>; global: number } {
  const ratiosByCategory = new Map<string, number[]>();
  const allRatios: number[] = [];
  for (const p of protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    allRatios.push(ratio);
    const list = ratiosByCategory.get(p.category ?? '') ?? [];
    list.push(ratio);
    ratiosByCategory.set(p.category ?? '', list);
  }
  const global = allRatios.length > 0 ? median(allRatios) : 0.2;
  const byCategory = new Map<string, { multiple: number; comps: number }>();
  for (const [category, ratios] of ratiosByCategory) {
    if (ratios.length < model.min_category_comps) continue;
    const raw = median(ratios);
    byCategory.set(category, {
      multiple: Math.min(model.multiple_cap, Math.max(model.multiple_floor, raw)),
      comps: ratios.length,
    });
  }
  return { byCategory, global: Math.min(model.multiple_cap, Math.max(model.multiple_floor, global)) };
}

/** The multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  multiples: { byCategory: Map<string, { multiple: number; comps: number }>; global: number },
): { implied: number; multiple: number; comps: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const entry = protocol.category !== null ? multiples.byCategory.get(protocol.category) : undefined;
  const multiple = entry !== undefined ? entry.multiple : multiples.global;
  const comps = entry !== undefined ? entry.comps : 0;
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * multiple * growthMult * maturityMult));
  return { implied, multiple, comps, growthPct, growthMult, maturityMult, age };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const multiples = categoryMultiples(snapshot.protocols, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug on it, in full.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable protocol, at any size. No cap: the snapshot holds 198
  // rankable protocols in all, and a radar that drops one has nothing to gain by it.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, multiples);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      category_multiple: round4(s.multiple),
      category_comps: s.comps,
      growth_pct: round4(s.growthPct),
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? (p.chains[0] as string) : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Rough gas for one transaction on the protocol's first chain, in dollars. */
function gasFor(chain: string): number {
  return chain === 'Ethereum' ? 8 : 2;
}

interface ActionTemplate {
  match: string[];
  deposit: string;
  weekly: string;
}

/** One deposit action and one weekly action per kind of protocol. {name}, {capital} and {chain} fill in. */
const ACTIONS: ActionTemplate[] = [
  {
    match: ['lend', 'cdp', 'collateral'],
    deposit: 'Supply ${capital} of USDC to {name} on {chain} as a lender, and borrow no more than a third of it so the position stays healthy.',
    weekly: 'Top up the supply or repay a small part of the borrow once a week so the wallet shows repeat activity.',
  },
  {
    match: ['dex', 'leveraged farm'],
    deposit: 'Provide ${capital} of liquidity to {name} on {chain} in its deepest pool, in a range or ratio close to the current price.',
    weekly: 'Swap a small amount through the pool or rebalance the position once a week.',
  },
  {
    match: ['yield aggregator', 'yield'],
    deposit: 'Deposit ${capital} of USDC into {name} on {chain} and hold the vault receipt token instead of selling it.',
    weekly: 'Harvest or compound the vault rewards once a week, or add a small top-up deposit.',
  },
  {
    match: ['derivative', 'perpetual', 'options'],
    deposit: 'Deposit ${capital} of USDC as margin on {name} on {chain} and open one small hedged position, not a leveraged bet.',
    weekly: 'Open and close one small position a week, keeping total exposure well under the deposited margin.',
  },
  {
    match: ['prediction'],
    deposit: 'Fund {name} on {chain} with ${capital} and take one position in a market that settles within the month.',
    weekly: 'Place one small market position a week rather than one large bet.',
  },
  {
    match: ['curator', 'allocator'],
    deposit: 'Deposit ${capital} into a {name} vault on {chain} and hold the vault shares for the whole qualifying window.',
    weekly: 'Check the vault allocation once a week and add a small top-up when a new allocation opens.',
  },
  {
    match: ['rwa'],
    deposit: 'Mint or buy ${capital} of the yield-bearing asset {name} issues on {chain} and hold it in the farming wallet.',
    weekly: 'Claim the asset yield once a week and keep the receipts in the same wallet.',
  },
  {
    match: ['stablecoin', 'algo-stable'],
    deposit: 'Mint or deposit ${capital} of the stable asset through {name} on {chain} and keep it staked in the protocol.',
    weekly: 'Claim staking rewards once a week and restake them instead of withdrawing.',
  },
  {
    match: ['insurance'],
    deposit: 'Buy ${capital} of cover from {name} on {chain} for a protocol you already use, and keep the policy active.',
    weekly: 'Check the policy and the covered protocol once a week; renew before it lapses.',
  },
  {
    match: ['restak', 'staking'],
    deposit: 'Stake ${capital} of the chain staking asset through {name} on {chain} and keep the receipt token in the farming wallet.',
    weekly: 'Claim staking rewards once a week and restake them into the same position.',
  },
  {
    match: ['basis trad'],
    deposit: 'Deposit ${capital} into {name} on {chain} and hold the delta-neutral position it issues.',
    weekly: 'Check the funding rate and rebalance once a week so the position stays delta-neutral.',
  },
  {
    match: ['launchpad'],
    deposit: 'Stake ${capital} through {name} on {chain} to qualify for its launches, and join one sale with a small allocation.',
    weekly: 'Vote or stake in one launch a week, and claim any allocation promptly.',
  },
  {
    match: ['bridge'],
    deposit: 'Bridge ${capital} of USDC to {chain} through {name} and put the bridged funds to work in its app.',
    weekly: 'Bridge a small amount once a week instead of moving everything in one transaction.',
  },
  {
    match: ['index'],
    deposit: 'Buy ${capital} of the {name} index on {chain} and hold it in the farming wallet.',
    weekly: 'Rebalance the index holding once a week when its weights change.',
  },
  {
    match: ['payment'],
    deposit: 'Route ${capital} of real spending through {name} on {chain}, such as a card top-up or a transfer you would make anyway.',
    weekly: 'Make one genuine payment a week through the protocol instead of a wash transaction.',
  },
  {
    match: ['governance'],
    deposit: 'Deposit ${capital} into {name} on {chain} and lock or delegate it so the wallet counts as an active participant.',
    weekly: 'Vote on one proposal a week, or delegate and confirm the delegation is still live.',
  },
];

/** The generic action, for a category no template names. */
const GENERIC_ACTION: ActionTemplate = {
  match: [],
  deposit: 'Deposit ${capital} of USDC into {name} on {chain} and keep the position open for the whole qualifying window.',
  weekly: 'Make one qualifying on-chain action a week, such as a deposit, a swap or a vote.',
};

/** The action template for a protocol's category, or the generic one. */
function actionFor(p: SnapshotProtocol): ActionTemplate {
  const c = (p.category ?? '').toLowerCase();
  for (const a of ACTIONS) {
    for (const m of a.match) if (c.includes(m)) return a;
  }
  return GENERIC_ACTION;
}

/** Fill {name}, {capital} and {chain} into a template. */
function fill(template: string, p: SnapshotProtocol, capital: number, chain: string): string {
  return template.split('{name}').join(p.name).split('{capital}').join(String(capital)).split('{chain}').join(chain);
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const action = actionFor(p);
  const setupGas = gas >= 8 ? 'about $8 of gas' : 'about $2 of gas';
  return [
    {
      text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline on paper, never in a screenshot or a chat.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: fill(action.deposit, p, capital, chain),
      cost: `$${capital} of capital and ${setupGas}`,
      time: '15 minutes to set up',
    },
    {
      text: fill(action.weekly, p, capital, chain),
      cost: `about $${gas} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot, and do not withdraw early for a small gain.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page from the link it publishes itself, and claim only there.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Write the wallet, the dates and every transaction hash in a farm log, then unwind in stages once the claim window has passed.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow, watchlist: Set<string>): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    category_comps: row.model.category_comps,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    watchlist: watchlist.has(row.slug),
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const multiples = categoryMultiples(snapshot.protocols, model);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_multiple: round4(multiples.global),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, watchlist)),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/**
 * A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. The
 * snapshot's source line names an endpoint, so the scheme is stripped here: the page must name no
 * network address, and the host and fetch time are all the page needs to cite it.
 */
export function dataScript(radar: RadarData): string {
  const clean: RadarData = { ...radar, source: radar.source.replace(/^DefiLlama https:\/\//, 'DefiLlama ') };
  return `window.RADAR=${JSON.stringify(clean)};\n`;
}
