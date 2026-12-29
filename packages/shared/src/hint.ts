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
 * Generates candidate legal plays to beat `target` (or lead if target is null),
 * ordered roughly from cheapest to strongest.
 * NEVER suggests splitting already-formed bombs (33568, 414, triple/quad+ bombs, joker bombs).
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

  // Leading: suggest free non-bomb plays first, then intact formed bombs (never split bombs!)
  if (!target) {
    const leads: Card[][] = [];
    for (const r of sortedFreeRanks) {
      const group = freeByRank.get(r)!;
      if (group.length === 1) leads.push([group[0]]);
      else if (group.length === 2 && !isJoker(r)) leads.push(group.slice(0, 2));
    }

    // Also include intact formed bombs (cheapest first: triple -> quad+ -> joker -> 414 -> 33568)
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
      leads.push(b.cards);
    }

    if (leads.length === 0) {
      const min = getMinSingleCard(hand, huiRank);
      if (min) leads.push([min]);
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
      // Any double straight beats a single straight (3..A, using freeCards)
      for (let start = 3; start <= 12; start++) {
        const cards: Card[] = [];
        for (let r = start; r <= 14; r++) {
          const g = freeByRank.get(r as Rank);
          if (!g || g.length < 2) break;
          cards.push(g[0], g[1]);
          if (cards.length >= 6) {
            results.push([...cards]);
            break;
          }
        }
      }
    }

    if (target.type === 'DOUBLE_STRAIGHT') {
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

  // 2. Intact formed bombs that beat `target` (sorted cheapest -> strongest: triple -> quad+ -> joker -> 414 -> 33568)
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
