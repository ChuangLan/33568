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
      return { type: 'TRIPLE', tier: 4, cards, primaryRank: power, length: 3 };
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

  // 7. Double Straight (3+ consecutive pairs, 3..K only; 会儿 allowed by natural rank)
  if (n >= 6 && n % 2 === 0 && sortedRanks[0] >= 3 && sortedRanks[n - 1] <= 13) {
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
 * Only non-joker SINGLE or non-joker PAIR can be intercepted.
 */
export function isInterceptableCombo(combo: Combo): boolean {
  if (combo.type === 'SINGLE') {
    return !isJoker(combo.cards[0].rank);
  }
  if (combo.type === 'PAIR') {
    return !isJoker(combo.cards[0].rank);
  }
  return false;
}

/**
 * Checks whether `cards` is a valid 点 (DIAN) or 岔 (CHA) against `targetCombo`.
 */
export function checkIntercept(cards: Card[], targetCombo: Combo): InterceptKind | null {
  if (!isInterceptableCombo(targetCombo)) return null;
  const targetRank = targetCombo.cards[0].rank;

  if (targetCombo.type === 'SINGLE') {
    if (cards.length === 2 && cards[0].rank === targetRank && cards[1].rank === targetRank) {
      return 'CHA';
    }
    return null;
  }

  if (targetCombo.type === 'PAIR') {
    if (cards.length === 1 && cards[0].rank === targetRank) {
      return 'DIAN';
    }
    return null;
  }

  return null;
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
