import { Card, evaluateCombo, Rank, Suit } from '@poker33568/shared';
import { describe, expect, it } from 'vitest';
import {
  AiPlayerInfo,
  chooseSmartIntercept,
  chooseSmartPlay,
  chooseSmartReturnTribute,
  evaluateHandStructure,
} from '../src/ai';

let seq = 0;
function c(rank: Rank, suit: Suit = 'H', deck: 0 | 1 = 0): Card {
  seq += 1;
  return { id: `${deck}-${suit}-${rank}-${seq}`, deck, suit, rank };
}

const fourPlayers: AiPlayerInfo[] = [
  { id: 'p0', seat: 0, team: 0, handCount: 8 },
  { id: 'p1', seat: 1, team: 1, handCount: 8 },
  { id: 'p2', seat: 2, team: 0, handCount: 8 },
  { id: 'p3', seat: 3, team: 1, handCount: 8 },
];

describe('Smart 33568 AI', () => {
  it('passes when teammate played a strong card or has <= 2 cards left', () => {
    const players = fourPlayers.map((p) => (p.id === 'p2' ? { ...p, handCount: 2 } : p));
    const hand = [c(15, 'H'), c(15, 'S'), c(16, 'J'), c(7, 'D'), c(9, 'C')];
    const matePlay = evaluateCombo([c(14, 'S')], null)!;

    const decision = chooseSmartPlay({
      me: players[0],
      hand,
      players,
      isTeamMode: true,
      huiRank: 3,
      enable33568: true,
      lastPlay: { playerId: 'p2', combo: matePlay },
      inInterceptChain: false,
    });

    expect(decision).toBeNull();
  });

  it('fires a bomb/414 to block an opponent with 1 card left', () => {
    const players = fourPlayers.map((p) => (p.id === 'p1' ? { ...p, handCount: 1 } : p));
    const hand = [c(4, 'H'), c(4, 'D'), c(14, 'H'), c(5, 'S'), c(6, 'C')];
    const oppPlay = evaluateCombo([c(15, 'C')], null)!;

    const decision = chooseSmartPlay({
      me: players[0],
      hand,
      players,
      isTeamMode: true,
      huiRank: 3,
      enable33568: true,
      lastPlay: { playerId: 'p1', combo: oppPlay },
      inInterceptChain: false,
    });

    expect(decision).not.toBeNull();
    expect(decision).toHaveLength(3); // fires 414 to stop opponent!
  });

  it('avoids breaking 33568 when choosing a card to return for tribute', () => {
    const hand = [c(3, 'H'), c(3, 'D'), c(5, 'H'), c(6, 'D'), c(8, 'H'), c(7, 'C'), c(15, 'S')];
    const ret = chooseSmartReturnTribute(hand, null, true);
    expect(ret?.rank).toBe(7); // returns isolated 7 instead of breaking 33568!
  });

  it('actively intercepts opponent single with CHA when it does not break bombs', () => {
    const hand = [c(9, 'H'), c(9, 'S'), c(14, 'D'), c(15, 'C')];
    const oppSingle = evaluateCombo([c(9, 'C')], null)!;
    const intercept = chooseSmartIntercept({
      me: fourPlayers[0],
      hand,
      players: fourPlayers,
      isTeamMode: true,
      huiRank: 3,
      enable33568: true,
      lastPlay: { playerId: 'p1', combo: oppSingle },
      inInterceptChain: false,
    });
    expect(intercept).toHaveLength(2);
  });

  it('scores a clean straight + 414 hand with fewer turns than scattered singles', () => {
    const structured = evaluateHandStructure(
      [c(4, 'H'), c(4, 'D'), c(14, 'H'), c(5, 'S'), c(6, 'C'), c(7, 'D'), c(8, 'H'), c(9, 'S')],
      null,
      true
    );
    const scattered = evaluateHandStructure(
      [c(3, 'H'), c(5, 'S'), c(7, 'C'), c(9, 'D'), c(11, 'H'), c(13, 'S'), c(14, 'C'), c(15, 'D')],
      null,
      true
    );
    expect(structured.turns).toBeLessThan(scattered.turns);
    expect(structured.totalScore).toBeGreaterThan(scattered.totalScore);
  });

  it('never splits formed 414 into pair 44 when leading in autoplay/AI mode', () => {
    const hand = [c(4, 'H'), c(4, 'D'), c(14, 'H'), c(8, 'S'), c(10, 'C')];
    const decision = chooseSmartPlay({
      me: fourPlayers[0],
      hand,
      players: fourPlayers,
      isTeamMode: true,
      huiRank: 3,
      enable33568: true,
      lastPlay: null,
      inInterceptChain: false,
    });
    expect(decision).not.toBeNull();
    const playedRanks = decision!.map((id) => hand.find((x) => x.id === id)!.rank).sort((a, b) => a - b);
    expect(playedRanks).not.toEqual([4, 4]);
    expect(playedRanks).not.toEqual([4]);
    expect(playedRanks).not.toEqual([14]);
  });
});
