import { describe, expect, it } from 'vitest';
import {
  canBeat,
  checkIntercept,
  createDeck,
  evaluateCombo,
  groupHandWithSpecials,
  isInterceptableCombo,
} from '../src/combo';
import { findHints } from '../src/hint';
import { Card, Rank, Suit } from '../src/types';

let seq = 0;
function card(rank: Rank, suit: Suit = 'H', deck: 0 | 1 = 0): Card {
  seq += 1;
  return { id: `${deck}-${suit}-${rank}-${seq}`, deck, suit, rank };
}

describe('Deck creation', () => {
  it('creates 54 cards for single deck and 108 for double deck', () => {
    expect(createDeck('SINGLE')).toHaveLength(54);
    expect(createDeck('DOUBLE')).toHaveLength(108);
  });
});

describe('Hui (会儿) rank ordering and straights', () => {
  it('ranks 会儿 between 2 and Small Joker for singles, pairs, triples, bombs', () => {
    const hui: Rank = 3;
    const single2 = evaluateCombo([card(15)], hui)!;
    const singleHui3 = evaluateCombo([card(3)], hui)!;
    const smallJoker = evaluateCombo([card(16, 'J')], hui)!;

    expect(canBeat(singleHui3, single2)).toBe(true);
    expect(canBeat(smallJoker, singleHui3)).toBe(true);
    expect(canBeat(single2, singleHui3)).toBe(false);

    const bomb2 = evaluateCombo([card(15), card(15, 'S'), card(15, 'D'), card(15, 'C')], hui)!;
    const bomb3 = evaluateCombo([card(3), card(3, 'S'), card(3, 'D'), card(3, 'C')], hui)!;
    expect(canBeat(bomb3, bomb2)).toBe(true);
  });

  it('allows 会儿 inside straights and double straights using natural rank', () => {
    const hui: Rank = 3;
    const s3to7 = evaluateCombo([card(3), card(4), card(5), card(6), card(7)], hui);
    const s4to8 = evaluateCombo([card(4), card(5), card(6), card(7), card(8)], hui);
    expect(s3to7?.type).toBe('STRAIGHT');
    expect(s3to7?.primaryRank).toBe(3);
    expect(canBeat(s4to8!, s3to7!)).toBe(true);
    expect(canBeat(s3to7!, s4to8!)).toBe(false);

    const ds3to5 = evaluateCombo([card(3), card(3, 'S'), card(4), card(4, 'S'), card(5), card(5, 'S')], hui);
    expect(ds3to5?.type).toBe('DOUBLE_STRAIGHT');
    expect(ds3to5?.primaryRank).toBe(3);
  });
});

describe('Straights and Double Straights (same-length rule)', () => {
  it('requires exact same length for straight vs straight and double straight vs double straight', () => {
    const s6to10 = evaluateCombo([card(6), card(7), card(8), card(9), card(10)], null)!;
    const s7toJ = evaluateCombo([card(7), card(8), card(9), card(10), card(11)], null)!;
    const s8toQ = evaluateCombo([card(8), card(9), card(10), card(11), card(12)], null)!;
    const s8toK = evaluateCombo([card(8), card(9), card(10), card(11), card(12), card(13)], null)!;

    expect(canBeat(s7toJ, s6to10)).toBe(true);
    expect(canBeat(s8toK, s8toQ)).toBe(false); // different length!
    expect(canBeat(s8toQ, s8toK)).toBe(false);

    const ds5to7 = evaluateCombo([card(5), card(5, 'S'), card(6), card(6, 'S'), card(7), card(7, 'S')], null)!;
    const ds6to8 = evaluateCombo([card(6), card(6, 'S'), card(7), card(7, 'S'), card(8), card(8, 'S')], null)!;
    const ds6to9 = evaluateCombo(
      [card(6), card(6, 'S'), card(7), card(7, 'S'), card(8), card(8, 'S'), card(9), card(9, 'S')],
      null
    )!;

    expect(canBeat(ds6to8, ds5to7)).toBe(true);
    expect(canBeat(ds6to9, ds5to7)).toBe(false);

    // Double straight up to A (QQKKAA) is valid; KKAA22 is illegal
    const qqKKAA = evaluateCombo(
      [card(12), card(12, 'S'), card(13), card(13, 'S'), card(14), card(14, 'S')],
      null
    );
    const kkAA22 = evaluateCombo(
      [card(13), card(13, 'S'), card(14), card(14, 'S'), card(15), card(15, 'S')],
      null
    );
    expect(qqKKAA?.type).toBe('DOUBLE_STRAIGHT');
    expect(qqKKAA?.primaryRank).toBe(12);
    expect(canBeat(qqKKAA!, ds6to8)).toBe(true);
    expect(kkAA22).toBeNull();
  });

  it('allows any double straight to beat any single straight', () => {
    const longStraight = evaluateCombo(
      [card(3), card(4), card(5), card(6), card(7), card(8), card(9), card(10), card(11), card(12), card(13)],
      null
    )!;
    const shortDouble = evaluateCombo([card(3), card(3, 'S'), card(4), card(4, 'S'), card(5), card(5, 'S')], null)!;
    expect(canBeat(shortDouble, longStraight)).toBe(true);
    expect(canBeat(longStraight, shortDouble)).toBe(false);
  });
});

describe('Bombs and Joker Bombs (1.5 / 2.5 weights)', () => {
  it('orders all double-deck joker and regular bombs accurately', () => {
    const twoSmall = evaluateCombo([card(16, 'J', 0), card(16, 'J', 1)], null)!; // 3
    const smallBig = evaluateCombo([card(16, 'J', 0), card(17, 'J', 0)], null)!; // 4 (smallest 4)
    const four3 = evaluateCombo([card(3), card(3, 'S'), card(3, 'D'), card(3, 'C')], null)!; // 4
    const four2 = evaluateCombo([card(15), card(15, 'S'), card(15, 'D'), card(15, 'C')], null)!; // 4
    const twoBig = evaluateCombo([card(17, 'J', 0), card(17, 'J', 1)], null)!; // 5 (smallest 5)
    const five3 = evaluateCombo([card(3), card(3, 'S'), card(3, 'D'), card(3, 'C'), card(3, 'H', 1)], null)!; // 5
    const twoSmallOneBig = evaluateCombo([card(16, 'J', 0), card(16, 'J', 1), card(17, 'J', 0)], null)!; // 5.5
    const six3 = evaluateCombo(
      [card(3), card(3, 'S'), card(3, 'D'), card(3, 'C'), card(3, 'H', 1), card(3, 'S', 1)],
      null
    )!; // 6
    const oneSmallTwoBig = evaluateCombo([card(16, 'J', 0), card(17, 'J', 0), card(17, 'J', 1)], null)!; // 6.5
    const seven3 = evaluateCombo(
      [card(3), card(3, 'S'), card(3, 'D'), card(3, 'C'), card(3, 'H', 1), card(3, 'S', 1), card(3, 'D', 1)],
      null
    )!; // 7
    const fourJokers = evaluateCombo(
      [card(16, 'J', 0), card(16, 'J', 1), card(17, 'J', 0), card(17, 'J', 1)],
      null
    )!; // 8 (smallest 8)
    const eight3 = evaluateCombo(
      [
        card(3),
        card(3, 'S'),
        card(3, 'D'),
        card(3, 'C'),
        card(3, 'H', 1),
        card(3, 'S', 1),
        card(3, 'D', 1),
        card(3, 'C', 1),
      ],
      null
    )!; // 8

    const ordered = [
      twoSmall,
      smallBig,
      four3,
      four2,
      twoBig,
      five3,
      twoSmallOneBig,
      six3,
      oneSmallTwoBig,
      seven3,
      fourJokers,
      eight3,
    ];

    for (let i = 0; i < ordered.length - 1; i++) {
      expect(canBeat(ordered[i + 1], ordered[i])).toBe(true);
      expect(canBeat(ordered[i], ordered[i + 1])).toBe(false);
    }

    // Triple bombs (三条炸 & 双小王) beat singles, pairs, single straights, and smaller triple bombs,
    // but CANNOT beat double straights (连对); Quad bombs (大小王 / 四条+) CAN beat double straights!
    const triple3 = evaluateCombo([card(3), card(3, 'S'), card(3, 'D')], null)!;
    const triple2 = evaluateCombo([card(15), card(15, 'S'), card(15, 'D')], null)!;
    const bigJoker = evaluateCombo([card(17, 'J')], null)!;
    const pair2 = evaluateCombo([card(15), card(15, 'S')], null)!;
    const straight = evaluateCombo([card(3), card(4), card(5), card(6), card(7)], null)!;
    const ds = evaluateCombo([card(11), card(11, 'S'), card(12), card(12, 'S'), card(13), card(13, 'S')], null)!;

    expect(canBeat(triple3, bigJoker)).toBe(true);
    expect(canBeat(triple3, pair2)).toBe(true);
    expect(canBeat(triple3, straight)).toBe(true);
    expect(canBeat(triple3, twoSmall)).toBe(true);
    expect(canBeat(twoSmall, triple3)).toBe(false);
    expect(canBeat(triple2, triple3)).toBe(true);

    // 3-card bombs CANNOT beat double straights
    expect(canBeat(twoSmall, ds)).toBe(false);
    expect(canBeat(triple2, ds)).toBe(false);
    // Double straight CANNOT beat triple bomb
    expect(canBeat(ds, triple3)).toBe(false);

    // Quad bombs (大小王 / 四条) beat both triple bombs and double straights
    expect(canBeat(smallBig, triple2)).toBe(true);
    expect(canBeat(smallBig, ds)).toBe(true);
    expect(canBeat(four3, triple2)).toBe(true);
    expect(canBeat(four3, ds)).toBe(true);
  });
});

describe('Super combos: 四幺四 and 三三五六八', () => {
  it('ranks 三三五六八 > 四幺四 > eight-of-a-kind and compares color grades properly', () => {
    const eight2 = evaluateCombo(
      [
        card(15),
        card(15, 'S'),
        card(15, 'D'),
        card(15, 'C'),
        card(15, 'H', 1),
        card(15, 'S', 1),
        card(15, 'D', 1),
        card(15, 'C', 1),
      ],
      null
    )!;
    const mixed414 = evaluateCombo([card(4, 'H'), card(14, 'S'), card(4, 'D')], null)!;
    const pureBlack414 = evaluateCombo([card(4, 'S'), card(14, 'C'), card(4, 'C')], null)!;
    const pureRed414 = evaluateCombo([card(4, 'H'), card(14, 'D'), card(4, 'D')], null)!;
    const heartFlush414 = evaluateCombo([card(4, 'H', 0), card(14, 'H', 0), card(4, 'H', 1)], null)!;
    const mixed33568 = evaluateCombo([card(3, 'H'), card(3, 'S'), card(5, 'D'), card(6, 'C'), card(8, 'H')], 3, true)!;

    expect(canBeat(mixed414, eight2)).toBe(true);
    expect(canBeat(pureBlack414, mixed414)).toBe(true);
    expect(canBeat(pureRed414, pureBlack414)).toBe(true);
    expect(canBeat(heartFlush414, pureRed414)).toBe(true);
    expect(canBeat(mixed33568, heartFlush414)).toBe(true);
    // Same color grade cannot beat each other
    expect(canBeat(mixed414, mixed414)).toBe(false);
    // Respects enable33568=false
    expect(evaluateCombo([card(3, 'H'), card(3, 'S'), card(5, 'D'), card(6, 'C'), card(8, 'H')], 3, false)).toBeNull();
  });
});

describe('Intercept (点 / 岔)', () => {
  it('allows CHA on non-joker single, blocks DIAN on ordinary pair, allows DIAN only after CHA', () => {
    const single6 = evaluateCombo([card(6, 'H')], null)!;
    const pair6 = evaluateCombo([card(6, 'S'), card(6, 'C')], null)!;
    const singleJoker = evaluateCombo([card(16, 'J')], null)!;

    // Normal play: only non-joker single is interceptable; ordinary pair is NOT
    expect(isInterceptableCombo(single6, false)).toBe(true);
    expect(isInterceptableCombo(pair6, false)).toBe(false);
    expect(isInterceptableCombo(singleJoker, false)).toBe(false);

    // Inside intercept chain (after CHA): pair IS interceptable (DIAN)
    expect(isInterceptableCombo(pair6, true)).toBe(true);

    expect(checkIntercept([card(6, 'S'), card(6, 'C')], single6, false)).toBe('CHA');
    expect(checkIntercept([card(6, 'D')], pair6, false)).toBeNull(); // ordinary pair cannot be DIAN!
    expect(checkIntercept([card(6, 'D')], pair6, true)).toBe('DIAN'); // post-CHA pair CAN be DIAN!
    expect(checkIntercept([card(7, 'S'), card(7, 'C')], single6, false)).toBeNull();
  });
});

describe('Special hand auto-grouping (33568 / 414)', () => {
  it('extracts 33568 and 414 prioritizing best color grade', () => {
    const hand = [
      card(3, 'H'),
      card(3, 'D'),
      card(5, 'H'),
      card(6, 'D'),
      card(8, 'H'),
      card(4, 'H'),
      card(4, 'D'),
      card(14, 'H'),
      card(14, 'S'),
      card(15, 'C'),
    ];
    const { groups, rest } = groupHandWithSpecials(hand, null, true);
    expect(groups).toHaveLength(2);
    expect(groups[0].kind).toBe('33568');
    expect(groups[0].colorGrade).toBe(3); // pure red!
    expect(groups[1].kind).toBe('414');
    expect(groups[1].colorGrade).toBe(3); // pure red (picked red A over black A)!
    expect(rest).toHaveLength(2); // remaining black A and 2C
  });

  it('places 会儿 into straights and double straights when auto-grouping', () => {
    const hui: Rank = 3;
    const hand = [
      card(3, 'H'),
      card(4, 'S'),
      card(5, 'D'),
      card(6, 'C'),
      card(7, 'H'),
      card(15, 'S'),
    ];
    const { groups, rest } = groupHandWithSpecials(hand, hui, true);
    expect(groups).toHaveLength(1);
    expect(groups[0].kind).toBe('STRAIGHT');
    expect(groups[0].cards.map((c) => c.rank)).toEqual([3, 4, 5, 6, 7]);
    expect(rest).toHaveLength(1);
    expect(rest[0].rank).toBe(15);
  });

  it('never suggests splitting formed 414 or 33568 in findHints (lead or follow)', () => {
    const hand = [
      card(4, 'H'),
      card(4, 'D'),
      card(14, 'H'), // forms 414!
      card(7, 'C'),
      card(9, 'S'),
    ];

    // Leading hints: should suggest 7, 9, and intact 414 — NEVER pair 44 or single 4/A!
    const leadHints = findHints(hand, null, null, true);
    for (const h of leadHints) {
      const ranks = h.map((c) => c.rank).sort((a, b) => a - b);
      expect(ranks).not.toEqual([4, 4]);
      expect(ranks).not.toEqual([4]);
      expect(ranks).not.toEqual([14]);
    }
    expect(leadHints.some((h) => h.length === 3)).toBe(true); // intact 414 included

    // Following pair 33: should NOT split 414 into pair 44, should suggest intact 414 instead!
    const pair3 = evaluateCombo([card(3, 'H'), card(3, 'S')], null)!;
    const followHints = findHints(hand, pair3, null, true);
    expect(followHints).toHaveLength(1);
    expect(followHints[0]).toHaveLength(3); // intact 414!
  });

  it('extracts all bomb types (王炸, 四条+, 三条炸) for quick-select buttons without splitting them', () => {
    const hand = [
      card(16, 'J', 0),
      card(17, 'J', 0), // 大小王
      card(9, 'H', 0),
      card(9, 'S', 0),
      card(9, 'D', 0),
      card(9, 'C', 0),
      card(9, 'H', 1), // 五条9
      card(13, 'H', 0),
      card(13, 'S', 0),
      card(13, 'D', 0), // 三条K
      card(7, 'C', 0),
    ];
    const { groups, rest } = groupHandWithSpecials(hand, null, true);
    expect(groups.map((g) => g.kind)).toEqual(['JOKER_BOMB', 'BOMB', 'TRIPLE_BOMB']);
    expect(groups.map((g) => g.label)).toEqual(['🃏大小王', '💣五条9', '💣三条K']);
    expect(rest).toHaveLength(1);
    expect(rest[0].rank).toBe(7);
  });
});
