import {
  canBeat,
  evaluateCombo,
  getEffectiveRankPower,
  groupHandWithSpecials,
  isInterceptableCombo,
  isJoker,
} from './combo';
import { Card, Combo, DeckMode, Rank } from './types';

function groupByRank(hand: Card[]): Map<Rank, Card[]> {
  const map = new Map<Rank, Card[]>();
  for (const c of hand) {
    const list = map.get(c.rank) ?? [];
    list.push(c);
    map.set(c.rank, list);
  }
  return map;
}

export function getMaxSingleCards(hand: Card[], huiRank: Rank | null): Card[] {
  if (hand.length === 0) return [];
  let maxPower = -Infinity;
  for (const c of hand) {
    const p = getEffectiveRankPower(c.rank, huiRank);
    if (p > maxPower) maxPower = p;
  }
  return hand.filter((c) => getEffectiveRankPower(c.rank, huiRank) === maxPower);
}

export function getMinSingleCard(hand: Card[], huiRank: Rank | null): Card | null {
  if (hand.length === 0) return null;
  let best = hand[0];
  let minPower = getEffectiveRankPower(best.rank, huiRank);
  for (let i = 1; i < hand.length; i++) {
    const p = getEffectiveRankPower(hand[i].rank, huiRank);
    if (p < minPower) {
      minPower = p;
      best = hand[i];
    }
  }
  return best;
}

/**
 * Checks anti-tribute condition:
 * - Single deck: 1 small joker + 1 big joker
 * - Double deck: 2 small jokers + 2 big jokers
 */
export function checkAntiTribute(hand: Card[], deckMode: DeckMode): Card[] | null {
  const smalls = hand.filter((c) => c.rank === 16);
  const bigs = hand.filter((c) => c.rank === 17);
  const required = deckMode === 'DOUBLE' ? 2 : 1;
  if (smalls.length >= required && bigs.length >= required) {
    return [...smalls.slice(0, required), ...bigs.slice(0, required)];
  }
  return null;
}

/**
 * Returns valid 点/岔 card combinations from `hand` against `targetCombo`.
 * Ordinary pairs (inInterceptChain = false) CANNOT be 点.
 */
export function findPlayableIntercepts(
  hand: Card[],
  targetCombo: Combo,
  inInterceptChain = false
): Card[][] {
  if (!isInterceptableCombo(targetCombo, inInterceptChain)) return [];
  const targetRank = targetCombo.cards[0].rank;
  const matching = hand.filter((c) => c.rank === targetRank);

  if (targetCombo.type === 'SINGLE' && matching.length >= 2) {
    return [matching.slice(0, 2)];
  }
  if (inInterceptChain && targetCombo.type === 'PAIR' && matching.length >= 1) {
    return [[matching[0]]];
  }
  return [];
}

/**
 * Identifies all already-formed bomb/super-bomb combos in `hand`:
 * - 33568 (if enabled)
 * - 414
 * - Joker bombs (2+ jokers)
 * - Triple bombs (3 same rank) & Quad+ bombs (4..8 same rank)
 * Returns the intact bomb combos and the set of card IDs protected from being split.
 */
export function extractFormedBombs(
  hand: Card[],
  huiRank: Rank | null,
  enable33568 = true
): { formedBombs: Card[][]; protectedIds: Set<string>; freeCards: Card[] } {
  const protectedIds = new Set<string>();
  const formedBombs: Card[][] = [];

  // 1. Protect 33568 and 414 first
  const { groups } = groupHandWithSpecials(hand, huiRank, enable33568);
  for (const g of groups) {
    if (g.kind === '33568' || g.kind === '414') {
      formedBombs.push(g.cards);
      for (const c of g.cards) protectedIds.add(c.id);
    }
  }

  const remaining = hand.filter((c) => !protectedIds.has(c.id));

  // 2. Protect Joker bombs (2+ jokers)
  const jokers = remaining.filter((c) => isJoker(c.rank));
  if (jokers.length >= 2) {
    formedBombs.push(jokers);
    for (const j of jokers) protectedIds.add(j.id);
  }

  // 3. Protect Triple bombs (3 same rank) and Quad+ bombs (4..8 same rank)
  const byRank = groupByRank(remaining.filter((c) => !isJoker(c.rank)));
  for (const cards of byRank.values()) {
    if (cards.length >= 3) {
      formedBombs.push(cards);
      for (const c of cards) protectedIds.add(c.id);
    }
  }

  const freeCards = hand.filter((c) => !protectedIds.has(c.id));
  return { formedBombs, protectedIds, freeCards };
}

/**
 * Finds all maximal single straights (5+ consecutive ranks, 3..K, 会儿 allowed by natural rank)
 * from the given rank map.
 */
function findMaximalStraights(byRank: Map<Rank, Card[]>): Card[][] {
  const straights: Card[][] = [];
  let r = 3;
  while (r <= 13) {
    const run: Card[] = [];
    while (r <= 13) {
      const g = byRank.get(r as Rank);
      if (g && g.length >= 1) {
        run.push(g[0]);
        r += 1;
      } else {
        break;
      }
    }
    if (run.length >= 5) {
      straights.push(run);
    }
    r += 1;
  }
  return straights;
}

/**
 * Finds all double straights (3+ consecutive pairs, 3..A, 会儿 allowed by natural rank)
 * from the given rank map. Returns maximal runs first; if `includeSubRuns` is true, also includes
 * shorter 3+ pair runs starting at each position.
 */
function findDoubleStraights(byRank: Map<Rank, Card[]>, includeSubRuns = false): Card[][] {
  const results: Card[][] = [];
  const seen = new Set<string>();

  const pushUnique = (cards: Card[]) => {
    const key = cards.map((c) => c.rank).join(',');
    if (!seen.has(key)) {
      seen.add(key);
      results.push(cards);
    }
  };

  // Maximal runs first (best for leading and shedding)
  let r = 3;
  while (r <= 14) {
    const run: Card[] = [];
    while (r <= 14) {
      const g = byRank.get(r as Rank);
      if (g && g.length >= 2) {
        run.push(g[0], g[1]);
        r += 1;
      } else {
        break;
      }
    }
    if (run.length >= 6) {
      pushUnique(run);
    }
    r += 1;
  }

  if (includeSubRuns) {
    for (let start = 3; start <= 12; start++) {
      const cards: Card[] = [];
      for (let cur = start; cur <= 14; cur++) {
        const g = byRank.get(cur as Rank);
        if (!g || g.length < 2) break;
        cards.push(g[0], g[1]);
        if (cards.length >= 6) {
          pushUnique([...cards]);
        }
      }
    }
  }

  return results;
}

/**
 * Generates candidate legal plays to beat `target` (or lead if target is null),
 * ordered roughly from cheapest/most natural to strongest.
 * - Includes single straights (单龙, 3..K) and double straights (双龙, 3..A) in BOTH lead and follow modes.
 * - NEVER suggests splitting already-formed bombs (33568, 414, triple/quad+ bombs, joker bombs).
 */
export function findHints(
  hand: Card[],
  target: Combo | null,
  huiRank: Rank | null,
  enable33568 = true
): Card[][] {
  if (hand.length === 0) return [];

  const { formedBombs, freeCards } = extractFormedBombs(hand, huiRank, enable33568);
  const freeByRank = groupByRank(freeCards);
  const sortedFreeRanks = [...freeByRank.keys()].sort(
    (a, b) => getEffectiveRankPower(a, huiRank) - getEffectiveRankPower(b, huiRank)
  );

  // Leading: suggest double straights, single straights, free pairs/singles, then intact formed bombs
  if (!target) {
    const leads: Card[][] = [];
    const seen = new Set<string>();
    const addLead = (cards: Card[]) => {
      const key = cards.map((c) => c.id).sort().join(',');
      if (!seen.has(key)) {
        seen.add(key);
        leads.push(cards);
      }
    };

    // 1. Whole hand if it's already a single legal combo (instant win!)
    if (evaluateCombo(hand, huiRank, enable33568)) {
      addLead(hand);
    }

    // 2. Double straights (双龙, 3..A, including 会儿 by natural rank) from freeCards
    for (const ds of findDoubleStraights(freeByRank, false)) {
      addLead(ds);
    }

    // 3. Single straights (单龙, 3..K, including 会儿 by natural rank) from freeCards
    for (const st of findMaximalStraights(freeByRank)) {
      addLead(st);
    }

    // 4. Free singles & pairs (smallest to largest)
    for (const r of sortedFreeRanks) {
      const group = freeByRank.get(r)!;
      if (group.length === 1) addLead([group[0]]);
      else if (group.length === 2 && !isJoker(r)) addLead(group.slice(0, 2));
    }

    // 5. Intact formed bombs (cheapest first: triple -> quad+ -> joker -> 414 -> 33568)
    const evaluatedBombs = formedBombs
      .map((cards) => ({ cards, combo: evaluateCombo(cards, huiRank, enable33568) }))
      .filter((x): x is { cards: Card[]; combo: Combo } => x.combo !== null)
      .sort(
        (a, b) =>
          b.combo.tier - a.combo.tier ||
          a.combo.length - b.combo.length ||
          a.combo.primaryRank - b.combo.primaryRank
      );

    for (const b of evaluatedBombs) {
      addLead(b.cards);
    }

    if (leads.length === 0) {
      const min = getMinSingleCard(hand, huiRank);
      if (min) addLead([min]);
    }
    return leads;
  }

  const results: Card[][] = [];

  // 1. Same-tier normal beats — ONLY from freeCards (never split formed bombs!)
  if (target.tier === 4) {
    if (target.type === 'SINGLE' || target.type === 'PAIR') {
      const need = target.type === 'SINGLE' ? 1 : 2;
      for (const r of sortedFreeRanks) {
        if (need > 1 && isJoker(r)) continue;
        const group = freeByRank.get(r)!;
        if (group.length >= need) {
          const cards = group.slice(0, need);
          const combo = evaluateCombo(cards, huiRank, enable33568);
          if (combo && canBeat(combo, target)) {
            results.push(cards);
          }
        }
      }
    }

    if (target.type === 'STRAIGHT') {
      // Same-length strictly higher single straights (3..K)
      const len = target.length;
      for (let start = target.primaryRank + 1; start + len - 1 <= 13; start++) {
        const cards: Card[] = [];
        let ok = true;
        for (let r = start; r < start + len; r++) {
          const g = freeByRank.get(r as Rank);
          if (!g || g.length < 1) {
            ok = false;
            break;
          }
          cards.push(g[0]);
        }
        if (ok) results.push(cards);
      }
      // Any double straight (3+ pairs, 3..A) beats any single straight!
      for (const ds of findDoubleStraights(freeByRank, true)) {
        results.push(ds);
      }
    }

    if (target.type === 'DOUBLE_STRAIGHT') {
      // Same-length strictly higher double straights (3..A)
      const pairCount = target.length;
      for (let start = target.primaryRank + 1; start + pairCount - 1 <= 14; start++) {
        const cards: Card[] = [];
        let ok = true;
        for (let r = start; r < start + pairCount; r++) {
          const g = freeByRank.get(r as Rank);
          if (!g || g.length < 2) {
            ok = false;
            break;
          }
          cards.push(g[0], g[1]);
        }
        if (ok) results.push(cards);
      }
    }
  }

  // 2. Intact formed bombs that beat `target` (sorted cheapest -> strongest)
  const beatingBombs = formedBombs
    .map((cards) => ({ cards, combo: evaluateCombo(cards, huiRank, enable33568) }))
    .filter((x): x is { cards: Card[]; combo: Combo } => x.combo !== null && canBeat(x.combo, target))
    .sort(
      (a, b) =>
        b.combo.tier - a.combo.tier ||
        a.combo.length - b.combo.length ||
        a.combo.primaryRank - b.combo.primaryRank
    );

  for (const b of beatingBombs) {
    results.push(b.cards);
  }

  return results;
}
