import { describe, expect, it } from 'vitest';
import { evaluateCombo } from '../src/combo';
import { findHints } from '../src/hint';
import { Card, Rank, Suit } from '../src/types';

let seq = 0;
function card(rank: Rank, suit: Suit = 'H', deck: 0 | 1 = 0): Card {
  seq += 1;
  return { id: `${deck}-${suit}-${rank}-${seq}`, deck, suit, rank };
}

describe('findHints — single straights (单龙) & double straights (双龙)', () => {
  it('suggests single straight (including 会儿) when leading', () => {
    const hand = [
      card(3, 'H'), // 会儿 = 3
      card(4, 'S'),
      card(5, 'D'),
      card(6, 'C'),
      card(7, 'H'),
      card(15, 'S'),
    ];
    const hints = findHints(hand, null, 3, true);
    const hasStraight = hints.some((h) => evaluateCombo(h, 3, true)?.type === 'STRAIGHT');
    expect(hasStraight).toBe(true);
  });

  it('suggests single straight even when one of its ranks has a pair', () => {
    const hand = [
      card(5, 'H'),
      card(6, 'S'),
      card(6, 'D'),
      card(7, 'C'),
      card(8, 'H'),
      card(9, 'S'),
      card(14, 'D'),
    ];
    const hints = findHints(hand, null, null, true);
    const straight = hints.find((h) => evaluateCombo(h, null, true)?.type === 'STRAIGHT');
    expect(straight).toBeDefined();
    expect(straight!.map((c) => c.rank).sort((a, b) => a - b)).toEqual([5, 6, 7, 8, 9]);
  });

  it('suggests double straight up to A (QQKKAA) and with 会儿 (334455) when leading', () => {
    const handA = [
      card(12, 'H'),
      card(12, 'S'),
      card(13, 'D'),
      card(13, 'C'),
      card(14, 'H'),
      card(14, 'S'),
      card(7, 'D'),
    ];
    const hintsA = findHints(handA, null, null, true);
    const dsA = hintsA.find((h) => evaluateCombo(h, null, true)?.type === 'DOUBLE_STRAIGHT');
    expect(dsA).toBeDefined();
    expect(dsA!.map((c) => c.rank).sort((a, b) => a - b)).toEqual([12, 12, 13, 13, 14, 14]);

    const handHui = [
      card(3, 'H'),
      card(3, 'S'),
      card(4, 'D'),
      card(4, 'C'),
      card(5, 'H'),
      card(5, 'S'),
      card(15, 'D'),
    ];
    const hintsHui = findHints(handHui, null, 3, true);
    const dsHui = hintsHui.find((h) => evaluateCombo(h, 3, true)?.type === 'DOUBLE_STRAIGHT');
    expect(dsHui).toBeDefined();
    expect(dsHui!.map((c) => c.rank).sort((a, b) => a - b)).toEqual([3, 3, 4, 4, 5, 5]);
  });

  it('suggests same-length higher single straight AND double straights (3+ pairs) to beat a single straight', () => {
    const target = evaluateCombo([card(5), card(6), card(7), card(8), card(9)], null)!;
    const hand = [
      card(6, 'H'),
      card(7, 'S'),
      card(8, 'D'),
      card(9, 'C'),
      card(10, 'H'),
      card(11, 'S'),
      card(12, 'H'),
      card(12, 'S'),
      card(13, 'H'),
      card(13, 'S'),
      card(14, 'H'),
      card(14, 'S'),
    ];
    const hints = findHints(hand, target, null, true);
    const straights = hints.filter((h) => evaluateCombo(h, null, true)?.type === 'STRAIGHT');
    const doubleStraights = hints.filter((h) => evaluateCombo(h, null, true)?.type === 'DOUBLE_STRAIGHT');

    // Only exact 5-card straights (6..10, 7..J, 8..Q, 9..K) — never 6-card straights
    expect(straights.every((s) => s.length === 5)).toBe(true);
    expect(straights.length).toBeGreaterThanOrEqual(2);
    // QQKKAA double straight beats the 5-card single straight
    expect(doubleStraights.length).toBeGreaterThanOrEqual(1);
  });

  it('suggests same-length higher double straight (QQKKAA) and quad bombs, never triple bombs, to beat a double straight', () => {
    const target = evaluateCombo(
      [card(3), card(3, 'S'), card(4), card(4, 'S'), card(5), card(5, 'S')],
      null
    )!;
    const hand = [
      card(12, 'H'),
      card(12, 'S'),
      card(13, 'D'),
      card(13, 'C'),
      card(14, 'H'),
      card(14, 'S'),
      card(9, 'H'),
      card(9, 'S'),
      card(9, 'D'), // 三条9 cannot beat double straight!
      card(16, 'J'),
      card(17, 'J'), // 大小王 (4-card bomb) CAN beat double straight!
    ];
    const hints = findHints(hand, target, null, true);
    const types = hints.map((h) => evaluateCombo(h, null, true)?.type);

    expect(types).toContain('DOUBLE_STRAIGHT');
    expect(types).toContain('JOKER_BOMB');
    expect(types).not.toContain('TRIPLE');
  });

  it('does NOT break a formed 414 just to form a single straight', () => {
    const hand = [
      card(4, 'H'),
      card(4, 'D'),
      card(14, 'H'), // formed 414!
      card(5, 'S'),
      card(6, 'C'),
      card(7, 'D'),
      card(8, 'H'),
    ];
    const hints = findHints(hand, null, null, true);
    // None of the hints should break the 414 into a 4-5-6-7-8 straight
    expect(hints.some((h) => evaluateCombo(h, null, true)?.type === 'STRAIGHT')).toBe(false);
    expect(hints.some((h) => evaluateCombo(h, null, true)?.type === 'FOUR_ONE_FOUR')).toBe(true);
  });
});
