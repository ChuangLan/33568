import { Card, Combo, DeckMode, InterceptKind, Rank, Suit } from './types';

const SUITS: Suit[] = ['H', 'S', 'D', 'C'];
const NORMAL_RANKS: Rank[] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

export function isJoker(rank: Rank): boolean {
  return rank === 16 || rank === 17;
}

/**
 * Single-card power ranking:
 * 3 < 4 < ... < A (14) < 2 (15) < 会儿 (15.5) < 小王 (16) < 大王 (17)
 */
export function getEffectiveRankPower(rank: Rank, huiRank: Rank | null): number {
  if (huiRank !== null && rank === huiRank) {
    return 15.5;
  }
  return rank;
}

export function createDeck(deckMode: DeckMode): Card[] {
  const decks: (0 | 1)[] = deckMode === 'DOUBLE' ? [0, 1] : [0];
  const cards: Card[] = [];
  for (const deck of decks) {
    for (const suit of SUITS) {
      for (const rank of NORMAL_RANKS) {
        cards.push({ id: `${deck}-${suit}-${rank}`, deck, suit, rank });
      }
    }
    cards.push({ id: `${deck}-J-16`, deck, suit: 'J', rank: 16 });
    cards.push({ id: `${deck}-J-17`, deck, suit: 'J', rank: 17 });
  }
  return cards;
}

export function sortHand(cards: Card[], huiRank: Rank | null): Card[] {
  const suitOrder: Record<Suit, number> = { J: 5, H: 4, S: 3, D: 2, C: 1 };
  return [...cards].sort((a, b) => {
    const powerDiff = getEffectiveRankPower(b.rank, huiRank) - getEffectiveRankPower(a.rank, huiRank);
    if (powerDiff !== 0) return powerDiff;
    const suitDiff = suitOrder[b.suit] - suitOrder[a.suit];
    if (suitDiff !== 0) return suitDiff;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Color grade for 四幺四 and 三三五六八:
 * 7 = 红桃同花 (H)
 * 6 = 黑桃同花 (S)
 * 5 = 方片同花 (D)
 * 4 = 梅花同花 (C)
 * 3 = 纯红 (H/D mixed)
 * 2 = 纯黑 (S/C mixed)
 * 1 = 混色 (Red + Black)
 */
export function computeColorGrade(cards: Card[]): number {
  const suits = new Set(cards.map((c) => c.suit));
  if (suits.size === 1) {
    const only = cards[0].suit;
    if (only === 'H') return 7;
    if (only === 'S') return 6;
    if (only === 'D') return 5;
    if (only === 'C') return 4;
  }
  const allRed = cards.every((c) => c.suit === 'H' || c.suit === 'D');
  if (allRed) return 3;
  const allBlack = cards.every((c) => c.suit === 'S' || c.suit === 'C');
  if (allBlack) return 2;
  return 1;
}

export function evaluateCombo(
  cards: Card[],
  huiRank: Rank | null,
  enable33568 = true
): Combo | null {
  const n = cards.length;
  if (n === 0) return null;

  // 1. Single
  if (n === 1) {
    return {
      type: 'SINGLE',
      tier: 4,
      cards,
      primaryRank: getEffectiveRankPower(cards[0].rank, huiRank),
      length: 1,
    };
  }

  // 2. Joker Bomb (2, 3, or 4 jokers; Small = 1.5, Big = 2.5; integer totals rank smallest of that count)
  if (cards.every((c) => isJoker(c.rank))) {
    if (n >= 2 && n <= 4) {
      let weight = 0;
      for (const c of cards) {
        weight += c.rank === 16 ? 1.5 : 2.5;
      }
      return {
        type: 'JOKER_BOMB',
        tier: 3,
        cards,
        primaryRank: 0, // strictly below any normal rank (>= 3) for equal integer weight
        length: weight,
      };
    }
    return null;
  }

  // Any other combo cannot contain jokers
  if (cards.some((c) => isJoker(c.rank))) {
    return null;
  }

  const sortedRanks = cards.map((c) => c.rank).sort((a, b) => a - b);

  // 3. 四幺四 (4, 4, A)
  if (n === 3 && sortedRanks[0] === 4 && sortedRanks[1] === 4 && sortedRanks[2] === 14) {
    return {
      type: 'FOUR_ONE_FOUR',
      tier: 2,
      cards,
      primaryRank: 0,
      length: 3,
      colorGrade: computeColorGrade(cards),
    };
  }

  // 4. 三三五六八 (3, 3, 5, 6, 8)
  if (
    enable33568 &&
    n === 5 &&
    sortedRanks[0] === 3 &&
    sortedRanks[1] === 3 &&
    sortedRanks[2] === 5 &&
    sortedRanks[3] === 6 &&
    sortedRanks[4] === 8
  ) {
    return {
      type: 'THREE_THREE_FIVE_SIX_EIGHT',
      tier: 1,
      cards,
      primaryRank: 0,
      length: 5,
      colorGrade: computeColorGrade(cards),
    };
  }

  // 5. Same-rank combos: Pair, Triple, Bomb (4..8)
  const allSameRank = sortedRanks.every((r) => r === sortedRanks[0]);
  if (allSameRank) {
    const power = getEffectiveRankPower(sortedRanks[0], huiRank);
    if (n === 2) {
      return { type: 'PAIR', tier: 4, cards, primaryRank: power, length: 2 };
    }
    if (n === 3) {
      // 三条炸: tier 3 (length 3), beats singles, pairs, single straights, and smaller 3-card bombs (including 双小王), but NOT double straights
      return { type: 'TRIPLE', tier: 3, cards, primaryRank: power, length: 3 };
    }
    if (n >= 4 && n <= 8) {
      return { type: 'BOMB', tier: 3, cards, primaryRank: power, length: n };
    }
    return null;
  }

  // 6. Single Straight (5+ consecutive natural ranks, 3..K only; 会儿 allowed by natural rank)
  if (n >= 5 && sortedRanks[0] >= 3 && sortedRanks[n - 1] <= 13) {
    let isConsecutive = true;
    for (let i = 1; i < n; i++) {
      if (sortedRanks[i] !== sortedRanks[i - 1] + 1) {
        isConsecutive = false;
        break;
      }
    }
    if (isConsecutive) {
      return {
        type: 'STRAIGHT',
        tier: 4,
        cards,
        primaryRank: sortedRanks[0], // natural start rank
        length: n,
      };
    }
  }

  // 7. Double Straight (3+ consecutive pairs, 3..A only; 2 & jokers disallowed; 会儿 allowed by natural rank)
  if (n >= 6 && n % 2 === 0 && sortedRanks[0] >= 3 && sortedRanks[n - 1] <= 14) {
    const pairCount = n / 2;
    let valid = true;
    for (let i = 0; i < pairCount; i++) {
      const r1 = sortedRanks[i * 2];
      const r2 = sortedRanks[i * 2 + 1];
      if (r1 !== r2) {
        valid = false;
        break;
      }
      if (i > 0 && r1 !== sortedRanks[(i - 1) * 2] + 1) {
        valid = false;
        break;
      }
    }
    if (valid) {
      return {
        type: 'DOUBLE_STRAIGHT',
        tier: 4,
        cards,
        primaryRank: sortedRanks[0], // natural start rank
        length: pairCount,
      };
    }
  }

  return null;
}

export function canBeat(candidate: Combo, target: Combo): boolean {
  // Special rule: 3-card bombs (三条炸 & 双小王, tier 3 with length 3) CANNOT beat double straights (连对/双龙)
  if (candidate.tier === 3 && candidate.length === 3 && target.type === 'DOUBLE_STRAIGHT') {
    return false;
  }

  // Higher tier (smaller tier number) always beats lower tier
  if (candidate.tier < target.tier) return true;
  if (candidate.tier > target.tier) return false;

  // Same tier
  if (candidate.tier === 1 || candidate.tier === 2) {
    return (candidate.colorGrade ?? 0) > (target.colorGrade ?? 0);
  }

  if (candidate.tier === 3) {
    if (candidate.length !== target.length) {
      return candidate.length > target.length;
    }
    return candidate.primaryRank > target.primaryRank;
  }

  // Tier 4 normal combos
  if (candidate.type === 'DOUBLE_STRAIGHT' && target.type === 'STRAIGHT') {
    // Any double straight beats any single straight regardless of length or start
    return true;
  }
  if (candidate.type !== target.type) {
    return false;
  }

  if (candidate.type === 'STRAIGHT' || candidate.type === 'DOUBLE_STRAIGHT') {
    // Same length AND strictly higher natural start rank
    return candidate.length === target.length && candidate.primaryRank > target.primaryRank;
  }

  // SINGLE, PAIR, TRIPLE
  return candidate.primaryRank > target.primaryRank;
}

/**
 * Whether a played combo opens an intercept ("点/岔") window.
 * - Normal play (inInterceptChain = false): ONLY non-joker SINGLE can be intercepted (岔). Ordinary PAIR cannot be 点!
 * - Inside active intercept chain (inInterceptChain = true): non-joker SINGLE (after 点 -> 岔) and non-joker PAIR (after 岔 -> 点).
 */
export function isInterceptableCombo(combo: Combo, inInterceptChain = false): boolean {
  if (combo.type === 'SINGLE') {
    return !isJoker(combo.cards[0].rank);
  }
  if (inInterceptChain && combo.type === 'PAIR') {
    return !isJoker(combo.cards[0].rank);
  }
  return false;
}

/**
 * Checks whether `cards` is a valid 点 (DIAN) or 岔 (CHA) against `targetCombo`.
 * Ordinary pairs (inInterceptChain = false) CANNOT be 点.
 */
export function checkIntercept(
  cards: Card[],
  targetCombo: Combo,
  inInterceptChain = false
): InterceptKind | null {
  if (!isInterceptableCombo(targetCombo, inInterceptChain)) return null;
  const targetRank = targetCombo.cards[0].rank;

  if (targetCombo.type === 'SINGLE') {
    if (cards.length === 2 && cards[0].rank === targetRank && cards[1].rank === targetRank) {
      return 'CHA';
    }
    return null;
  }

  if (inInterceptChain && targetCombo.type === 'PAIR') {
    if (cards.length === 1 && cards[0].rank === targetRank) {
      return 'DIAN';
    }
    return null;
  }

  return null;
}

export interface SpecialHandGroup {
  kind: '33568' | '414' | 'JOKER_BOMB' | 'BOMB' | 'TRIPLE_BOMB' | 'DOUBLE_STRAIGHT' | 'STRAIGHT';
  label: string;
  colorGrade: number;
  cards: Card[];
}

function pickBestCombination(pools: Card[][]): { cards: Card[]; grade: number } | null {
  if (pools.some((p) => p.length === 0)) return null;
  let best: { cards: Card[]; grade: number } | null = null;

  const backtrack = (idx: number, chosen: Card[], usedIds: Set<string>) => {
    if (idx === pools.length) {
      const grade = computeColorGrade(chosen);
      if (!best || grade > best.grade) {
        best = { cards: [...chosen], grade };
      }
      return;
    }
    for (const c of pools[idx]) {
      if (usedIds.has(c.id)) continue;
      // If current pool is same rank as previous pool, avoid duplicate permutations
      if (idx > 0 && pools[idx] === pools[idx - 1] && chosen[idx - 1].id > c.id) continue;
      usedIds.add(c.id);
      chosen.push(c);
      backtrack(idx + 1, chosen, usedIds);
      chosen.pop();
      usedIds.delete(c.id);
      // Fast exit if we already hit top flush (7 = 红桃同花)
      if (best?.grade === 7) return;
    }
  };

  backtrack(0, [], new Set());
  return best;
}

/**
 * Auto-groups hand prioritizing:
 * 1. 33568 (highest color grade)
 * 2. 414 (highest color grade)
 * 3. Joker bombs (2..4 jokers)
 * 4. 4..8-of-a-kind bombs (sorted by count desc, then effective power desc)
 * 5. 3-of-a-kind bombs (三条炸, sorted by effective power desc)
 * 6. Double straights (3+ consecutive pairs, 3..A, including 会儿 by natural rank)
 * 7. Single straights (5+ consecutive singles, 3..K, including 会儿 by natural rank)
 * followed by remaining cards sorted normally.
 */
export function groupHandWithSpecials(
  hand: Card[],
  huiRank: Rank | null,
  enable33568 = true
): { groups: SpecialHandGroup[]; rest: Card[] } {
  let remaining = [...hand];
  const groups: SpecialHandGroup[] = [];

  if (enable33568) {
    while (true) {
      const r3 = remaining.filter((c) => c.rank === 3);
      const r5 = remaining.filter((c) => c.rank === 5);
      const r6 = remaining.filter((c) => c.rank === 6);
      const r8 = remaining.filter((c) => c.rank === 8);
      if (r3.length < 2 || r5.length < 1 || r6.length < 1 || r8.length < 1) break;
      const best = pickBestCombination([r3, r3, r5, r6, r8]);
      if (!best) break;
      const used = new Set(best.cards.map((c) => c.id));
      remaining = remaining.filter((c) => !used.has(c.id));
      groups.push({ kind: '33568', label: '👑33568', colorGrade: best.grade, cards: best.cards });
    }
  }

  while (true) {
    const r4 = remaining.filter((c) => c.rank === 4);
    const rA = remaining.filter((c) => c.rank === 14);
    if (r4.length < 2 || rA.length < 1) break;
    const best = pickBestCombination([r4, r4, rA]);
    if (!best) break;
    const used = new Set(best.cards.map((c) => c.id));
    remaining = remaining.filter((c) => !used.has(c.id));
    groups.push({ kind: '414', label: '🔥414', colorGrade: best.grade, cards: best.cards });
  }

  // Extract Joker Bomb (2..4 jokers)
  const jokers = sortHand(
    remaining.filter((c) => isJoker(c.rank)),
    huiRank
  );
  if (jokers.length >= 2 && jokers.length <= 4) {
    const smallCount = jokers.filter((c) => c.rank === 16).length;
    const bigCount = jokers.filter((c) => c.rank === 17).length;
    let label = '🃏王炸';
    if (jokers.length === 4) label = '🃏四王炸';
    else if (jokers.length === 3) label = '🃏三王炸';
    else if (bigCount === 2) label = '🃏双大王';
    else if (smallCount === 2) label = '🃏双小王';
    else label = '🃏大小王';

    const used = new Set(jokers.map((c) => c.id));
    remaining = remaining.filter((c) => !used.has(c.id));
    groups.push({ kind: 'JOKER_BOMB', label, colorGrade: 0, cards: jokers });
  }

  // Extract 4..8-of-a-kind bombs and 3-of-a-kind bombs (三条炸)
  const countMap = new Map<Rank, Card[]>();
  for (const c of remaining) {
    if (!isJoker(c.rank)) {
      const list = countMap.get(c.rank) ?? [];
      list.push(c);
      countMap.set(c.rank, list);
    }
  }

  const countNames: Record<number, string> = {
    3: '三条',
    4: '四条',
    5: '五条',
    6: '六条',
    7: '七条',
    8: '八条',
  };

  const rankBombs = [...countMap.entries()]
    .filter(([, cards]) => cards.length >= 3 && cards.length <= 8)
    .sort((a, b) => {
      if (b[1].length !== a[1].length) return b[1].length - a[1].length;
      return getEffectiveRankPower(b[0], huiRank) - getEffectiveRankPower(a[0], huiRank);
    });

  if (rankBombs.length > 0) {
    const usedBombIds = new Set<string>();
    for (const [rank, cards] of rankBombs) {
      const sorted = sortHand(cards, huiRank);
      for (const c of sorted) usedBombIds.add(c.id);
      const countLabel = countNames[sorted.length] ?? `${sorted.length}条`;
      groups.push({
        kind: sorted.length >= 4 ? 'BOMB' : 'TRIPLE_BOMB',
        label: `💣${countLabel}${formatRank(rank)}`,
        colorGrade: 0,
        cards: sorted,
      });
    }
    remaining = remaining.filter((c) => !usedBombIds.has(c.id));
  }

  // Extract double straights (3+ consecutive pairs, natural ranks 3..A, including 会儿)
  while (true) {
    const byRank = new Map<number, Card[]>();
    for (const c of remaining) {
      if (c.rank >= 3 && c.rank <= 14) {
        const list = byRank.get(c.rank) ?? [];
        list.push(c);
        byRank.set(c.rank, list);
      }
    }
    let bestRun: number[] = [];
    let curRun: number[] = [];
    for (let r = 3; r <= 14; r++) {
      const list = byRank.get(r);
      if (list && list.length >= 2) {
        curRun.push(r);
        if (curRun.length > bestRun.length) bestRun = [...curRun];
      } else {
        curRun = [];
      }
    }
    if (bestRun.length < 3) break;
    const picked: Card[] = [];
    for (const r of bestRun) {
      const list = byRank.get(r)!;
      picked.push(list[0], list[1]);
    }
    const used = new Set(picked.map((c) => c.id));
    remaining = remaining.filter((c) => !used.has(c.id));
    groups.push({ kind: 'DOUBLE_STRAIGHT', label: '⚡连对', colorGrade: 0, cards: picked });
  }

  // Extract single straights (5+ consecutive ranks, natural ranks 3..K, including 会儿)
  while (true) {
    const byRank = new Map<number, Card[]>();
    for (const c of remaining) {
      if (c.rank >= 3 && c.rank <= 13) {
        const list = byRank.get(c.rank) ?? [];
        list.push(c);
        byRank.set(c.rank, list);
      }
    }
    let bestRun: number[] = [];
    let curRun: number[] = [];
    for (let r = 3; r <= 13; r++) {
      const list = byRank.get(r);
      if (list && list.length >= 1) {
        curRun.push(r);
        if (curRun.length > bestRun.length) bestRun = [...curRun];
      } else {
        curRun = [];
      }
    }
    if (bestRun.length < 5) break;
    const picked: Card[] = [];
    for (const r of bestRun) {
      picked.push(byRank.get(r)![0]);
    }
    const used = new Set(picked.map((c) => c.id));
    remaining = remaining.filter((c) => !used.has(c.id));
    groups.push({ kind: 'STRAIGHT', label: '〰顺子', colorGrade: 0, cards: picked });
  }

  return { groups, rest: sortHand(remaining, huiRank) };
}

export function formatRank(rank: Rank): string {
  if (rank <= 10) return String(rank);
  if (rank === 11) return 'J';
  if (rank === 12) return 'Q';
  if (rank === 13) return 'K';
  if (rank === 14) return 'A';
  if (rank === 15) return '2';
  if (rank === 16) return '小王';
  return '大王';
}
