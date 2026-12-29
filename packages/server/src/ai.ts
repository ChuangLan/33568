import {
  canBeat,
  Card,
  Combo,
  evaluateCombo,
  extractFormedBombs,
  findHints,
  findPlayableIntercepts,
  getEffectiveRankPower,
  getMinSingleCard,
  groupHandWithSpecials,
  isJoker,
  Rank,
  TeamId,
} from '@poker33568/shared';

export interface AiPlayerInfo {
  id: string;
  seat: number;
  team: TeamId;
  handCount: number;
}

export interface AiTurnContext {
  me: AiPlayerInfo;
  hand: Card[];
  players: AiPlayerInfo[];
  isTeamMode: boolean;
  huiRank: Rank | null;
  enable33568: boolean;
  lastPlay: {
    playerId: string;
    combo: Combo;
  } | null;
  inInterceptChain: boolean;
}

export interface HandEvaluation {
  turns: number;
  controlScore: number;
  weakSingles: number;
  bombCount: number;
  totalScore: number;
}

/**
 * Decomposes a hand into structured combos (33568 -> 414 -> bombs -> double straights -> straights -> triples/pairs/singles)
 * and scores its overall quality (lower turns & fewer weak singles + higher control = better).
 */
export function evaluateHandStructure(
  hand: Card[],
  huiRank: Rank | null,
  enable33568: boolean
): HandEvaluation {
  if (hand.length === 0) {
    return { turns: 0, controlScore: 100, weakSingles: 0, bombCount: 0, totalScore: 1000 };
  }

  const { groups, rest } = groupHandWithSpecials(hand, huiRank, enable33568);
  let turns = groups.length;
  let controlScore = 0;
  let bombCount = 0;
  let weakSingles = 0;

  for (const g of groups) {
    if (g.kind === '33568') {
      controlScore += 18;
      bombCount += 1;
    } else if (g.kind === '414') {
      controlScore += 14;
      bombCount += 1;
    } else if (g.kind === 'DOUBLE_STRAIGHT') {
      controlScore += 4;
    } else if (g.kind === 'STRAIGHT') {
      controlScore += 2;
    }
  }

  // Group remaining cards by rank
  const byRank = new Map<Rank, Card[]>();
  const jokers: Card[] = [];
  for (const c of rest) {
    if (isJoker(c.rank)) {
      jokers.push(c);
    } else {
      const list = byRank.get(c.rank) ?? [];
      list.push(c);
      byRank.set(c.rank, list);
    }
  }

  // Jokers
  if (jokers.length >= 2) {
    turns += 1;
    bombCount += 1;
    controlScore += 8 + jokers.length * 2;
  } else if (jokers.length === 1) {
    turns += 1;
    controlScore += jokers[0].rank === 17 ? 6 : 4;
  }

  // Regular ranks
  for (const [rank, cards] of byRank.entries()) {
    const power = getEffectiveRankPower(rank, huiRank);
    turns += 1;
    if (cards.length >= 4) {
      bombCount += 1;
      controlScore += 6 + (cards.length - 4) * 3 + (power >= 15 ? 2 : 0);
    } else if (cards.length === 3) {
      // 三条炸 can beat singles, pairs, and single straights
      bombCount += 0.5;
      controlScore += 3.5 + (power >= 14 ? 2 : 0);
    } else if (cards.length === 2) {
      if (power >= 15) controlScore += 3;
      else if (power >= 13) controlScore += 1;
    } else {
      // Single card
      if (power >= 15.5) controlScore += 4; // 会儿
      else if (power >= 15) controlScore += 2.5; // 2
      else if (power >= 14) controlScore += 1; // A
      else if (power <= 10) weakSingles += 1;
    }
  }

  // Higher totalScore is better
  const totalScore = controlScore * 2.2 - turns * 10 - weakSingles * 2.5;
  return { turns, controlScore, weakSingles, bombCount, totalScore };
}

function removeCards(hand: Card[], played: Card[]): Card[] {
  const used = new Set(played.map((c) => c.id));
  return hand.filter((c) => !used.has(c.id));
}

function getNextActivePlayer(ctx: AiTurnContext): AiPlayerInfo | null {
  const n = ctx.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (ctx.me.seat + step) % n;
    const p = ctx.players[idx];
    if (p && p.handCount > 0) return p;
  }
  return null;
}

function getMinOpponentHandCount(ctx: AiTurnContext): number {
  let min = 99;
  for (const p of ctx.players) {
    if (p.id === ctx.me.id || p.handCount === 0) continue;
    if (ctx.isTeamMode && p.team === ctx.me.team) continue;
    if (p.handCount < min) min = p.handCount;
  }
  return min;
}

function getMinTeammateHandCount(ctx: AiTurnContext): number {
  if (!ctx.isTeamMode) return 99;
  let min = 99;
  for (const p of ctx.players) {
    if (p.id === ctx.me.id || p.handCount === 0) continue;
    if (p.team === ctx.me.team && p.handCount < min) min = p.handCount;
  }
  return min;
}

/**
 * Generates rich candidate lead plays from decomposed hand structure
 * (straights, double straights, triples, pairs, singles, bombs, 414, 33568).
 */
function buildLeadCandidates(hand: Card[], huiRank: Rank | null, enable33568: boolean): Combo[] {
  const candidates: Combo[] = [];
  const seenKey = new Set<string>();

  const pushIfValid = (cards: Card[]) => {
    const combo = evaluateCombo(cards, huiRank, enable33568);
    if (!combo) return;
    const key = cards.map((c) => c.id).sort().join(',');
    if (seenKey.has(key)) return;
    seenKey.add(key);
    candidates.push(combo);
  };

  // 1. Whole hand as 1 combo (instant win!)
  pushIfValid(hand);

  // 2. Protect already-formed bombs (33568, 414, triple/quad+ bombs, joker bombs): NEVER split them on lead!
  const { formedBombs, freeCards } = extractFormedBombs(hand, huiRank, enable33568);
  for (const b of formedBombs) {
    pushIfValid(b);
  }

  // 3. Decomposed straights & double straights from freeCards only
  const { groups, rest } = groupHandWithSpecials(freeCards, huiRank, enable33568);
  for (const g of groups) {
    pushIfValid(g.cards);
  }

  // 4. Remaining non-bomb rank groups (exact pair or single)
  const byRank = new Map<Rank, Card[]>();
  const jokers: Card[] = [];
  for (const c of rest) {
    if (isJoker(c.rank)) jokers.push(c);
    else {
      const list = byRank.get(c.rank) ?? [];
      list.push(c);
      byRank.set(c.rank, list);
    }
  }

  for (const cards of byRank.values()) {
    pushIfValid(cards);
    if (cards.length > 1) pushIfValid([cards[0]]);
  }
  for (const j of jokers) pushIfValid([j]);

  // Fallback if somehow empty
  if (candidates.length === 0) {
    const min = getMinSingleCard(hand, huiRank);
    if (min) pushIfValid([min]);
  }

  return candidates;
}

/**
 * Smart AI decision for normal play (lead or follow).
 * Returns card IDs to play, or `null` to PASS.
 */
export function chooseSmartPlay(ctx: AiTurnContext): string[] | null {
  const { hand, huiRank, enable33568, lastPlay, isTeamMode, me } = ctx;
  if (hand.length === 0) return null;

  const isLeading = !lastPlay || lastPlay.playerId === me.id;
  const nextPlayer = getNextActivePlayer(ctx);
  const minOppCards = getMinOpponentHandCount(ctx);
  const minMateCards = getMinTeammateHandCount(ctx);
  const oppDangerous = minOppCards <= 2;

  // --- CASE 1: LEADING ---
  if (isLeading) {
    // Instant 1-turn finish!
    const whole = evaluateCombo(hand, huiRank, enable33568);
    if (whole) return hand.map((c) => c.id);

    const candidates = buildLeadCandidates(hand, huiRank, enable33568);
    const currentEval = evaluateHandStructure(hand, huiRank, enable33568);

    // 2-turn finish check: if we have a bomb/414/33568/big-joker AND remaining hand is 1 legal combo, play the unstoppable card first!
    if (currentEval.turns <= 2) {
      for (const c of candidates) {
        const rem = removeCards(hand, c.cards);
        const remCombo = evaluateCombo(rem, huiRank, enable33568);
        if (remCombo && (c.tier <= 3 || (c.type === 'SINGLE' && c.primaryRank >= 16))) {
          return c.cards.map((x) => x.id);
        }
      }
    }

    const nextIsOppWithOne =
      nextPlayer !== null && (!isTeamMode || nextPlayer.team !== me.team) && nextPlayer.handCount === 1;
    const nextIsMateLow =
      isTeamMode && nextPlayer !== null && nextPlayer.team === me.team && nextPlayer.handCount <= 2;

    let bestCombo = candidates[0];
    let bestScore = -Infinity;

    for (const c of candidates) {
      const rem = removeCards(hand, c.cards);
      const remEval = evaluateHandStructure(rem, huiRank, enable33568);
      let score = remEval.totalScore;

      // Strongly prefer shedding multi-card normal combos (straights, double straights, triples) early
      if (c.type === 'DOUBLE_STRAIGHT') score += 9;
      else if (c.type === 'STRAIGHT') score += 8;
      else if (c.type === 'TRIPLE') score += 5;
      else if (c.type === 'PAIR') score += 2.5;

      // Penalize wasting bombs / 414 / 33568 on lead when still holding many cards
      if (c.tier === 1) score -= 32;
      else if (c.tier === 2) score -= 26;
      else if (c.tier === 3) score -= 20;

      // Prefer shedding weaker ranks first when leading normal cards
      if (c.tier === 4 && (c.type === 'SINGLE' || c.type === 'PAIR' || c.type === 'TRIPLE')) {
        score -= c.primaryRank * 0.65;
      }

      // Team cooperation: feed low-card teammate!
      if (nextIsMateLow) {
        if (nextPlayer!.handCount === 1 && c.type === 'SINGLE' && c.primaryRank <= 10) score += 16;
        if (nextPlayer!.handCount === 2 && c.type === 'PAIR' && c.primaryRank <= 11) score += 16;
      }

      // Block opponent who has 1 card left: avoid leading small singles!
      if (nextIsOppWithOne && c.type === 'SINGLE') {
        if (c.primaryRank <= 13) score -= 22;
        else score += 4; // high single pressure
      }

      if (score > bestScore) {
        bestScore = score;
        bestCombo = c;
      }
    }

    return bestCombo.cards.map((c) => c.id);
  }

  // --- CASE 2: FOLLOWING ---
  const target = lastPlay.combo;
  const lastActor = ctx.players.find((p) => p.id === lastPlay.playerId);
  const lastIsTeammate = isTeamMode && lastActor !== undefined && lastActor.team === me.team;

  const hints = findHints(hand, target, huiRank, enable33568);
  if (hints.length === 0) return null;

  // Instant finish check: always take an immediate win!
  for (const h of hints) {
    if (h.length === hand.length) {
      return h.map((c) => c.id);
    }
  }

  // Team cooperation: usually PASS when teammate holds control!
  if (lastIsTeammate) {
    // If teammate is about to win or already played a strong/high combo, let them keep lead!
    const matePlayedStrong =
      target.tier <= 3 ||
      target.type === 'STRAIGHT' ||
      target.type === 'DOUBLE_STRAIGHT' ||
      target.primaryRank >= 13;
    const mateAlmostOut = (lastActor?.handCount ?? 99) <= 2;

    if (mateAlmostOut || matePlayedStrong) {
      return null;
    }
    // Even if teammate played a small card, only take over if opponent is dangerous OR we can finish very fast
    const myEval = evaluateHandStructure(hand, huiRank, enable33568);
    if (!oppDangerous && myEval.turns > 2) {
      return null;
    }
  }

  const baseEval = evaluateHandStructure(hand, huiRank, enable33568);
  let bestChoice: Card[] | null = null;
  let bestScore = -Infinity;

  // Threshold to justify playing vs passing
  // Lower threshold when opponent is dangerous (must block!), higher when safe
  const passBaseline = oppDangerous ? baseEval.totalScore - 22 : baseEval.totalScore - 4;

  for (const h of hints) {
    const combo = evaluateCombo(h, huiRank, enable33568);
    if (!combo || !canBeat(combo, target)) continue;

    const rem = removeCards(hand, h);
    const remEval = evaluateHandStructure(rem, huiRank, enable33568);

    let score = remEval.totalScore;

    // Bonus for reducing total hand turns
    if (remEval.turns < baseEval.turns) score += 8;
    // Penalty for breaking good structures (increasing turns!)
    if (remEval.turns > baseEval.turns) score -= 12;

    // Cost of spending high cards or bombs
    if (combo.tier === 1) {
      score -= oppDangerous || remEval.turns <= 1 ? 6 : 30;
    } else if (combo.tier === 2) {
      score -= oppDangerous || remEval.turns <= 1 ? 4 : 24;
    } else if (combo.tier === 3) {
      score -= oppDangerous || remEval.turns <= 1 ? 2 : 17;
    } else if (combo.type === 'SINGLE' || combo.type === 'PAIR' || combo.type === 'TRIPLE') {
      // Prefer cheaper beating rank (unless blocking a 1-card opponent)
      score -= combo.primaryRank * (oppDangerous ? 0.25 : 0.7);
    }

    // Extra urgency to block dangerous opponents
    if (oppDangerous && !lastIsTeammate) {
      score += 14;
    }
    // If teammate is at 1 card and we beat an opponent, we can feed teammate next!
    if (minMateCards === 1 && !lastIsTeammate) {
      score += 8;
    }

    if (score > bestScore) {
      bestScore = score;
      bestChoice = h;
    }
  }

  if (bestChoice && bestScore >= passBaseline) {
    return bestChoice.map((c) => c.id);
  }
  return null;
}

/**
 * Smart AI decision for active 点/岔 intercept during INTERCEPT_WINDOW or INTERCEPT_CHAIN.
 * Returns card IDs to intercept with, or `null` to skip.
 */
export function chooseSmartIntercept(ctx: AiTurnContext): string[] | null {
  const { hand, lastPlay, me, isTeamMode, huiRank, enable33568, inInterceptChain } = ctx;
  if (!lastPlay || lastPlay.playerId === me.id || hand.length === 0) return null;

  const options = findPlayableIntercepts(hand, lastPlay.combo, inInterceptChain);
  if (options.length === 0) return null;

  const chosen = options[0];

  // Always intercept if it finishes our hand immediately!
  if (chosen.length === hand.length) {
    return chosen.map((c) => c.id);
  }

  // Never split already-formed bombs (414, 33568, triple/quad+ bombs, joker bombs) for an intercept
  const { protectedIds } = extractFormedBombs(hand, huiRank, enable33568);
  if (chosen.some((c) => protectedIds.has(c.id))) {
    return null;
  }

  const lastActor = ctx.players.find((p) => p.id === lastPlay.playerId);
  const lastIsTeammate = isTeamMode && lastActor !== undefined && lastActor.team === me.team;

  // Never steal lead from a teammate who is about to finish or just played a high card
  if (lastIsTeammate && ((lastActor?.handCount ?? 99) <= 3 || lastPlay.combo.primaryRank >= 13)) {
    return null;
  }

  // Evaluate whether intercepting improves our hand (don't break 33568 / 414 / bomb just for a random intercept!)
  const before = evaluateHandStructure(hand, huiRank, enable33568);
  const after = evaluateHandStructure(removeCards(hand, chosen), huiRank, enable33568);

  if (after.bombCount < before.bombCount) {
    // Only break a bomb/414/33568 to intercept if an opponent is about to win!
    if (getMinOpponentHandCount(ctx) > 2) return null;
  }

  // Intercepting an opponent gives us immediate free lead (huge tempo value!)
  if (!lastIsTeammate && after.totalScore >= before.totalScore - 4) {
    return chosen.map((c) => c.id);
  }

  return null;
}

/**
 * Smart return-tribute selection: avoids breaking 33568, 414, bombs, or straights;
 * prefers returning the weakest isolated singleton.
 */
export function chooseSmartReturnTribute(
  hand: Card[],
  huiRank: Rank | null,
  enable33568: boolean
): Card | null {
  if (hand.length === 0) return null;
  let bestCard = hand[0];
  let bestScore = -Infinity;

  for (const c of hand) {
    const rem = hand.filter((x) => x.id !== c.id);
    const remEval = evaluateHandStructure(rem, huiRank, enable33568);
    // Prefer keeping high hand quality AND giving away a lower-power card
    const power = getEffectiveRankPower(c.rank, huiRank);
    const score = remEval.totalScore - power * 1.4;
    if (score > bestScore) {
      bestScore = score;
      bestCard = c;
    }
  }
  return bestCard;
}
