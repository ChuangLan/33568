import { canBeat, evaluateCombo, getEffectiveRankPower, isInterceptableCombo, isJoker } from './combo';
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
 * Generates candidate legal plays to beat `target` (or lead if target is null),
 * ordered roughly from cheapest to strongest.
 */
export function findHints(
  hand: Card[],
  target: Combo | null,
  huiRank: Rank | null,
  enable33568 = true
): Card[][] {
  if (hand.length === 0) return [];
  const byRank = groupByRank(hand);
  const sortedRanks = [...byRank.keys()].sort(
    (a, b) => getEffectiveRankPower(a, huiRank) - getEffectiveRankPower(b, huiRank)
  );

  // Leading: suggest smallest single, pair, triple, straight, double straight
  if (!target) {
    const leads: Card[][] = [];
    for (const r of sortedRanks) {
      const group = byRank.get(r)!;
      if (group.length === 1) leads.push([group[0]]);
      else if (group.length === 2 && !isJoker(r)) leads.push(group.slice(0, 2));
      else if (group.length === 3 && !isJoker(r)) leads.push(group.slice(0, 3));
    }
    if (leads.length === 0) {
      const min = getMinSingleCard(hand, huiRank);
      if (min) leads.push([min]);
    }
    return leads;
  }

  const results: Card[][] = [];

  // 1. Same-tier normal beats
  if (target.tier === 4) {
    if (target.type === 'SINGLE' || target.type === 'PAIR' || target.type === 'TRIPLE') {
      const need = target.type === 'SINGLE' ? 1 : target.type === 'PAIR' ? 2 : 3;
      for (const r of sortedRanks) {
        if (need > 1 && isJoker(r)) continue;
        const group = byRank.get(r)!;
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
          const g = byRank.get(r as Rank);
          if (!g || g.length < 1) {
            ok = false;
            break;
          }
          cards.push(g[0]);
        }
        if (ok) results.push(cards);
      }
      // Also any double straight beats a single straight (3..A)
      for (let start = 3; start <= 12; start++) {
        const cards: Card[] = [];
        for (let r = start; r <= 14; r++) {
          const g = byRank.get(r as Rank);
          if (!g || g.length < 2) break;
          cards.push(g[0], g[1]);
          if (cards.length >= 6) {
            results.push([...cards]);
            break; // shortest double straight from this start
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
          const g = byRank.get(r as Rank);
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

  // 2. Regular bombs & Joker bombs
  const bombs: { combo: Combo; cards: Card[] }[] = [];
  for (const r of sortedRanks) {
    if (isJoker(r)) continue;
    const g = byRank.get(r)!;
    for (let cnt = 4; cnt <= g.length; cnt++) {
      const cards = g.slice(0, cnt);
      const combo = evaluateCombo(cards, huiRank, enable33568);
      if (combo && canBeat(combo, target)) {
        bombs.push({ combo, cards });
      }
    }
  }
  const jokers = hand.filter((c) => isJoker(c.rank));
  if (jokers.length >= 2) {
    const smalls = jokers.filter((c) => c.rank === 16);
    const bigs = jokers.filter((c) => c.rank === 17);
    const jokerCombos: Card[][] = [];
    if (smalls.length >= 2) jokerCombos.push(smalls.slice(0, 2));
    if (smalls.length >= 1 && bigs.length >= 1) jokerCombos.push([smalls[0], bigs[0]]);
    if (bigs.length >= 2) jokerCombos.push(bigs.slice(0, 2));
    if (smalls.length >= 2 && bigs.length >= 1) jokerCombos.push([smalls[0], smalls[1], bigs[0]]);
    if (smalls.length >= 1 && bigs.length >= 2) jokerCombos.push([smalls[0], bigs[0], bigs[1]]);
    if (smalls.length >= 2 && bigs.length >= 2) jokerCombos.push([...smalls.slice(0, 2), ...bigs.slice(0, 2)]);
    for (const jc of jokerCombos) {
      const combo = evaluateCombo(jc, huiRank, enable33568);
      if (combo && canBeat(combo, target)) {
        bombs.push({ combo, cards: jc });
      }
    }
  }
  bombs.sort((a, b) => a.combo.length - b.combo.length || a.combo.primaryRank - b.combo.primaryRank);
  for (const b of bombs) results.push(b.cards);

  // 3. 四幺四 (4, 4, A)
  const fours = byRank.get(4) ?? [];
  const aces = byRank.get(14) ?? [];
  if (fours.length >= 2 && aces.length >= 1) {
    const c414 = [fours[0], fours[1], aces[0]];
    const combo = evaluateCombo(c414, huiRank, enable33568);
    if (combo && canBeat(combo, target)) {
      results.push(c414);
    }
  }

  // 4. 三三五六八 (3, 3, 5, 6, 8)
  if (enable33568) {
    const r3 = byRank.get(3) ?? [];
    const r5 = byRank.get(5) ?? [];
    const r6 = byRank.get(6) ?? [];
    const r8 = byRank.get(8) ?? [];
    if (r3.length >= 2 && r5.length >= 1 && r6.length >= 1 && r8.length >= 1) {
      const c33568 = [r3[0], r3[1], r5[0], r6[0], r8[0]];
      const combo = evaluateCombo(c33568, huiRank, enable33568);
      if (combo && canBeat(combo, target)) {
        results.push(c33568);
      }
    }
  }

  return results;
}
