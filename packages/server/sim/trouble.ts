import { ClientMessage, RoomSnapshot } from '@poker33568/shared';
import { between, chance, pick, Rng } from './world';

/** Ways in which people, phones and networks misbehave. Each game switches on a random half of them. */
export const TROUBLES = [
  'slow-player',
  'slow-network',
  'double-tap',
  'old-message',
  'wrong-move',
  'broken-message',
  'connection-drop',
  'offline-in-lobby',
  'leave-in-lobby',
  'away-player',
  'autoplay-switch',
  'second-screen',
  'host-powers',
] as const;
export type Trouble = (typeof TROUBLES)[number];

/** A message that is well formed but not allowed right now, or that names the wrong cards. */
export function wrongMove(s: RoomSnapshot, rng: Rng): ClientMessage {
  const hand = s.myHand.map((c) => c.id);
  const some = hand.filter(() => chance(rng, 0.2));
  const seq = (s.lastPlay?.playSeq ?? 0) + between(rng, -1, 1);
  const card = hand.length > 0 ? pick(rng, hand) : '0-H-3';
  const options: ClientMessage[] = [
    { type: 'PASS' },
    { type: 'PLAY_CARDS', cardIds: some },
    { type: 'PLAY_CARDS', cardIds: [card, card] },
    { type: 'PLAY_CARDS', cardIds: ['0-J-17', '0-H-3'] },
    { type: 'INTERCEPT', playSeq: seq, cardIds: some.slice(0, 2) },
    { type: 'SKIP_INTERCEPT', playSeq: seq },
    { type: 'EXTEND_INTERCEPT', playSeq: seq },
    { type: 'TRIBUTE_GIVE', cardId: card },
    { type: 'TRIBUTE_PICK', cardId: card },
    { type: 'TRIBUTE_RETURN', cardId: card },
    { type: 'TRIBUTE_RETURN_PICK', cardId: card },
    { type: 'NEGOTIATE_STANCE', stance: 'WANT_LEAD' },
    { type: 'NEGOTIATE_RECOMMEND', targetPlayerId: '@p1' },
    { type: 'NEXT_ROUND' },
    { type: 'START_GAME' },
    { type: 'TOGGLE_READY' },
    { type: 'LEAVE_ROOM' },
    { type: 'SYNC' },
  ];
  // Changing 不出 into 点/岔 needs the exact cards, so try that one on purpose
  const { lastPlay } = s;
  if (lastPlay && s.skippedInterceptPlayerIds.includes(s.myPlayerId)) {
    const same = s.myHand.filter((c) => c.rank === lastPlay.combo.cards[0].rank).map((c) => c.id);
    const need = lastPlay.combo.type === 'SINGLE' ? 2 : 1;
    return { type: 'INTERCEPT', playSeq: lastPlay.playSeq, cardIds: same.slice(0, need) };
  }
  // On your own turn, try any single card, even one that is too small, or one card sent twice
  if (s.currentTurnPlayerId === s.myPlayerId && chance(rng, 0.7)) {
    return { type: 'PLAY_CARDS', cardIds: chance(rng, 0.6) ? [card] : [card, card] };
  }
  return pick(rng, options);
}

/** A message that no correct app would send. The server may refuse it, but must not break. */
export function brokenMessage(rng: Rng): ClientMessage {
  const options: unknown[] = [
    { type: 'PLAY_CARDS' },
    { type: 'PLAY_CARDS', cardIds: null },
    { type: 'PLAY_CARDS', cardIds: 'all' },
    { type: 'PLAY_CARDS', cardIds: [null, {}, 7] },
    { type: 'INTERCEPT' },
    { type: 'INTERCEPT', playSeq: 'x', cardIds: {} },
    { type: 'NEGOTIATE_CHAT' },
    { type: 'NEGOTIATE_STANCE', stance: 'MAYBE' },
    { type: 'NEGOTIATE_RECOMMEND' },
    { type: 'TRIBUTE_GIVE' },
    { type: 'KICK_PLAYER' },
    { type: 'JOIN_ROOM' },
    { type: 'RECONNECT', roomId: '@room' },
    { type: 'NO_SUCH_TYPE' },
    {},
  ];
  return pick(rng, options) as ClientMessage;
}
