import {
  ClientMessage,
  ComboType,
  findHints,
  findPlayableIntercepts,
  formatRank,
  groupHandWithSpecials,
  PublicPlayer,
  RoomSnapshot,
  TablePlay,
} from '@poker33568/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  isVoiceEnabled,
  playVoiceForTablePlay,
  playVoiceKey,
  setVoiceEnabled,
} from '../audio/voicePlayer';
import { CardView } from './CardView';
import { HistoryModal } from './HistoryModal';
import { NegotiateModal } from './NegotiateModal';
import { TributeModal } from './TributeModal';

interface TableViewProps {
  snapshot: RoomSnapshot;
  send: (msg: ClientMessage) => void;
}

type SeatAnchor =
  | 'bottom'
  | 'top'
  | 'left'
  | 'right'
  | 'top-left'
  | 'top-right'
  | 'left-top'
  | 'left-bottom'
  | 'right-top'
  | 'right-bottom';

function getOpponentAnchors(totalPlayers: number): SeatAnchor[] {
  switch (totalPlayers) {
    case 2:
      return ['top'];
    case 3:
      return ['right', 'left'];
    case 4:
      return ['right', 'top', 'left'];
    case 5:
      return ['right', 'top-right', 'top-left', 'left'];
    case 6:
      return ['right-bottom', 'right-top', 'top', 'left-top', 'left-bottom'];
    default:
      return ['right-bottom', 'right-top', 'top-right', 'top', 'top-left', 'left-top', 'left-bottom'];
  }
}

const ANCHOR_POS_CLASS: Record<Exclude<SeatAnchor, 'bottom'>, string> = {
  top: 'top-11 left-1/2 -translate-x-1/2',
  left: 'left-2.5 top-[44%] -translate-y-1/2',
  right: 'right-2.5 top-[44%] -translate-y-1/2',
  'top-left': 'top-11 left-[24%] -translate-x-1/2',
  'top-right': 'top-11 right-[24%] translate-x-1/2',
  'left-top': 'left-2.5 top-[28%] -translate-y-1/2',
  'left-bottom': 'left-2.5 top-[58%] -translate-y-1/2',
  'right-top': 'right-2.5 top-[28%] -translate-y-1/2',
  'right-bottom': 'right-2.5 top-[58%] -translate-y-1/2',
};

const FLY_FROM_OFFSET: Record<SeatAnchor, { x: string; y: string }> = {
  bottom: { x: '0px', y: '140px' },
  top: { x: '0px', y: '-130px' },
  left: { x: '-220px', y: '0px' },
  right: { x: '220px', y: '0px' },
  'top-left': { x: '-160px', y: '-110px' },
  'top-right': { x: '160px', y: '-110px' },
  'left-top': { x: '-220px', y: '-70px' },
  'left-bottom': { x: '-220px', y: '50px' },
  'right-top': { x: '220px', y: '-70px' },
  'right-bottom': { x: '220px', y: '50px' },
};

interface ScatteredPlay {
  play: TablePlay;
  fromX: string;
  fromY: string;
  toX: number;
  toY: number;
  rot: number;
  cardTilts: { rot: number; dy: number }[];
}

function seededUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function computeScatter(play: TablePlay, anchor: SeatAnchor): ScatteredPlay {
  const origin = FLY_FROM_OFFSET[anchor];
  const baseSeed = play.playSeq * 31 + play.combo.cards.length * 7;
  // Wider organic scatter (~2x area) with casual toss bias from the player's seat
  const biasX = anchor.includes('left') ? -34 : anchor.includes('right') ? 34 : 0;
  const biasY = anchor.includes('top') ? -20 : anchor === 'bottom' ? 20 : 0;
  const toX = Math.round((seededUnit(baseSeed + 1) - 0.5) * 184 + biasX);
  const toY = Math.round((seededUnit(baseSeed + 2) - 0.5) * 88 + biasY);
  const rot = Math.round((seededUnit(baseSeed + 3) - 0.5) * 52); // -26deg .. +26deg

  const cardTilts = play.combo.cards.map((_, idx) => ({
    rot: Math.round((seededUnit(baseSeed + 10 + idx * 3) - 0.5) * 24), // -12deg .. +12deg
    dy: Math.round((seededUnit(baseSeed + 11 + idx * 3) - 0.5) * 18),  // -9px .. +9px
  }));

  return {
    play,
    fromX: origin.x,
    fromY: origin.y,
    toX,
    toY,
    rot,
    cardTilts,
  };
}

function comboBadgeLabel(type: ComboType, interceptKind?: 'CHA' | 'DIAN'): string | null {
  if (interceptKind === 'CHA') return '⚡ 岔！';
  if (interceptKind === 'DIAN') return '⚡ 点！';
  if (type === 'THREE_THREE_FIVE_SIX_EIGHT') return '👑 三三五六八';
  if (type === 'FOUR_ONE_FOUR') return '🔥 四幺四';
  if (type === 'JOKER_BOMB') return '💣 王炸';
  if (type === 'BOMB') return '💣 炸弹';
  if (type === 'DOUBLE_STRAIGHT') return '双顺';
  if (type === 'STRAIGHT') return '单顺';
  return null;
}

function OpponentSeat({
  player,
  anchor,
  isTurn,
  isLastActor,
  isTeamMode,
  remainSec,
}: {
  player: PublicPlayer;
  anchor: Exclude<SeatAnchor, 'bottom'>;
  isTurn: boolean;
  isLastActor: boolean;
  isTeamMode: boolean;
  remainSec: number | null;
}) {
  return (
    <div className={`absolute z-10 ${ANCHOR_POS_CLASS[anchor]}`}>
      <div
        className={[
          'flex items-center gap-2 rounded-2xl px-2.5 py-1.5 border backdrop-blur-md shadow-lg transition-all min-w-[110px] sm:min-w-[128px]',
          isTurn
            ? 'bg-amber-500/25 border-amber-400 ring-2 ring-amber-400/60 scale-[1.03]'
            : isLastActor
              ? 'bg-emerald-900/85 border-emerald-400/80'
              : 'bg-emerald-950/80 border-emerald-800/80',
        ].join(' ')}
      >
        {/* Avatar circle with seat number & card count */}
        <div className="relative shrink-0">
          <div
            className={[
              'w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center font-black text-xs sm:text-sm border-2',
              isTeamMode
                ? player.team === 0
                  ? 'bg-rose-900 border-rose-400 text-rose-100'
                  : 'bg-sky-900 border-sky-400 text-sky-100'
                : 'bg-emerald-800 border-emerald-400 text-emerald-100',
            ].join(' ')}
          >
            {player.seat + 1}号
          </div>
          {/* Remaining cards badge */}
          <span className="absolute -bottom-1 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-amber-400 text-emerald-950 font-black text-[11px] flex items-center justify-center shadow">
            {player.handCount}
          </span>
        </div>

        {/* Name, team & live action */}
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-white truncate max-w-[78px]">{player.name}</div>
          <div className="flex items-center gap-1 mt-0.5 text-[10px]">
            <span className={player.team === 0 ? 'text-rose-300' : 'text-sky-300'}>
              {isTeamMode ? (player.team === 0 ? '红队' : '蓝队') : `${player.soloScore}分`}
            </span>
            {isTurn && remainSec !== null && (
              <span className="text-amber-300 font-extrabold">{remainSec}s</span>
            )}
          </div>
        </div>
      </div>

      {/* Action speech bubble */}
      {(player.finishedOrder || player.lastAction) && (
        <div className="mt-1 flex justify-center">
          <span
            className={[
              'px-2 py-0.5 rounded-full text-[11px] font-extrabold shadow',
              player.finishedOrder
                ? 'bg-amber-400 text-emerald-950'
                : player.lastAction?.includes('岔') || player.lastAction?.includes('点')
                  ? 'bg-rose-500 text-white'
                  : 'bg-black/60 text-emerald-100 border border-emerald-700/70',
            ].join(' ')}
          >
            {player.finishedOrder ? `🏁 第${player.finishedOrder}名` : player.lastAction}
          </span>
        </div>
      )}
    </div>
  );
}

export function TableView({ snapshot, send }: TableViewProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [hintIndex, setHintIndex] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);
  const [dismissRotateHint, setDismissRotateHint] = useState(false);
  const [groupSpecials, setGroupSpecials] = useState(true);
  const [customOrder, setCustomOrder] = useState<string[] | null>(null);
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const dragRef = useRef<{
    cardId: string;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const [confirmEndGame, setConfirmEndGame] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [isDealingAnim, setIsDealingAnim] = useState(false);
  const lastDealtRoundRef = useRef<number>(0);
  const [tablePile, setTablePile] = useState<ScatteredPlay[]>([]);
  const [voiceOn, setVoiceOn] = useState(() => isVoiceEnabled());
  const lastSpokenSeqRef = useRef<number>(0);
  const lastPassedCountRef = useRef<number>(0);
  const lastGouHuiLaiRoundRef = useRef<number>(0);

  const {
    players,
    myPlayerId,
    myHand,
    config,
    teamProgress,
    currentTurnPlayerId,
    lastPlay,
    playSubPhase,
    interceptClosed,
    extendNotice,
    deadlineAt,
    phase,
    lastRoundSummary,
  } = snapshot;

  const me = players.find((p) => p.id === myPlayerId);
  const huiRank = teamProgress?.currentHuiRank ?? null;

  // Detect portrait mobile for gentle landscape recommendation
  useEffect(() => {
    const check = () => {
      setIsPortraitMobile(window.innerWidth < 640 && window.innerHeight > window.innerWidth);
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // Reset selection when my hand shrinks
  useEffect(() => {
    const validSet = new Set(myHand.map((c) => c.id));
    setSelectedIds((prev) => prev.filter((id) => validSet.has(id)));
    setHintIndex(0);
  }, [myHand]);

  // Countdown ticker + self-healing SYNC if deadline is overdue by > 1.5s
  useEffect(() => {
    if (!deadlineAt) return;
    let synced = false;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (!synced && t - deadlineAt > 1500) {
        synced = true;
        send({ type: 'SYNC' });
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [deadlineAt, send]);

  const remainSec = deadlineAt ? Math.max(0, Math.ceil((deadlineAt - now) / 1000)) : null;

  const isMyNormalTurn =
    phase === 'PLAYING' && playSubPhase === 'TURN_NORMAL' && currentTurnPlayerId === myPlayerId;

  const canPass = isMyNormalTurn && lastPlay !== null && lastPlay.playerId !== myPlayerId;

  // Available intercept (点/岔) for me right now
  const myIntercepts = useMemo(() => {
    if (
      phase !== 'PLAYING' ||
      !lastPlay ||
      interceptClosed ||
      lastPlay.playerId === myPlayerId ||
      myHand.length === 0
    ) {
      return [];
    }
    return findPlayableIntercepts(myHand, lastPlay.combo, playSubPhase === 'INTERCEPT_CHAIN');
  }, [phase, lastPlay, interceptClosed, myPlayerId, myHand, playSubPhase]);

  const canExtend =
    config.enableExtend &&
    myIntercepts.length > 0 &&
    (me?.extendRemaining ?? 0) > 0 &&
    lastPlay !== null;

  // Map every playerId to their seat anchor around the landscape table
  const { opponentEntries, anchorByPlayerId } = useMemo(() => {
    const myIdx = players.findIndex((p) => p.id === myPlayerId);
    const map = new Map<string, SeatAnchor>();
    const entries: { player: PublicPlayer; anchor: Exclude<SeatAnchor, 'bottom'> }[] = [];

    if (myIdx === -1) return { opponentEntries: entries, anchorByPlayerId: map };
    map.set(myPlayerId, 'bottom');

    const anchors = getOpponentAnchors(players.length);
    for (let i = 1; i < players.length; i++) {
      const p = players[(myIdx + i) % players.length];
      const anchor = anchors[i - 1] ?? 'top';
      map.set(p.id, anchor);
      if (anchor !== 'bottom') {
        entries.push({ player: p, anchor });
      }
    }
    return { opponentEntries: entries, anchorByPlayerId: map };
  }, [players, myPlayerId]);

  const groupedHand = useMemo(
    () => groupHandWithSpecials(myHand, huiRank, config.enable33568),
    [myHand, huiRank, config.enable33568]
  );

  // Clear scattered table pile and custom hand order when starting a new round + play dealing animation
  useEffect(() => {
    setTablePile([]);
    setCustomOrder(null);
    if (snapshot.roundNumber > 0 && snapshot.roundNumber !== lastDealtRoundRef.current) {
      lastDealtRoundRef.current = snapshot.roundNumber;
      setIsDealingAnim(true);
      const t = window.setTimeout(() => setIsDealingAnim(false), 1150);
      return () => window.clearTimeout(t);
    }
  }, [snapshot.roundNumber]);

  // Accumulate each new play onto the messy table pile + play Mandarin female AI voice
  useEffect(() => {
    if (!lastPlay) return;
    if (lastPlay.playSeq !== lastSpokenSeqRef.current) {
      lastSpokenSeqRef.current = lastPlay.playSeq;
      playVoiceForTablePlay(lastPlay);
    }
    setTablePile((prev) => {
      if (prev.some((item) => item.play.playSeq === lastPlay.playSeq)) return prev;
      const anchor = anchorByPlayerId.get(lastPlay.playerId) ?? 'top';
      const entry = computeScatter(lastPlay, anchor);
      const next = [...prev, entry];
      return next.length > 34 ? next.slice(next.length - 34) : next;
    });
  }, [lastPlay, anchorByPlayerId]);

  // Speak "不出" when a new player passes
  useEffect(() => {
    const count = snapshot.passedPlayerIds.length;
    if (count > lastPassedCountRef.current) {
      playVoiceKey('pass');
    }
    lastPassedCountRef.current = count;
  }, [snapshot.passedPlayerIds.length]);

  // Speak "勾回来啦！" when 勾回来 succeeds
  useEffect(() => {
    if (
      lastRoundSummary?.gouHuiLaiSucceeded &&
      lastRoundSummary.roundNumber !== lastGouHuiLaiRoundRef.current
    ) {
      lastGouHuiLaiRoundRef.current = lastRoundSummary.roundNumber;
      playVoiceKey('gouhuilai');
    }
  }, [lastRoundSummary]);

  // Keep customOrder synced with current hand (drop played cards, append newly gained cards)
  const customOrderedHand = useMemo(() => {
    if (!customOrder) return null;
    const map = new Map(myHand.map((c) => [c.id, c]));
    const ordered = customOrder.map((id) => map.get(id)).filter((c): c is NonNullable<typeof c> => Boolean(c));
    const seen = new Set(ordered.map((c) => c.id));
    for (const c of myHand) {
      if (!seen.has(c.id)) ordered.push(c);
    }
    return ordered;
  }, [customOrder, myHand]);

  // Flat list of currently displayed card IDs (used to seed customOrder when user starts dragging)
  const currentVisualIds = useMemo(() => {
    if (customOrderedHand) return customOrderedHand.map((c) => c.id);
    if (groupSpecials && groupedHand.groups.length > 0) {
      return [...groupedHand.groups.flatMap((g) => g.cards.map((c) => c.id)), ...groupedHand.rest.map((c) => c.id)];
    }
    return myHand.map((c) => c.id);
  }, [customOrderedHand, groupSpecials, groupedHand, myHand]);

  // Unified mouse + touch drag-to-reorder handler
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (!drag.moved) {
        if (dist < 12) return;
        drag.moved = true;
        suppressClickRef.current = true;
        setDraggingCardId(drag.cardId);
      }

      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-card-id]') as HTMLElement | null;
      const targetId = el?.getAttribute('data-card-id');
      if (!targetId || targetId === drag.cardId) return;

      setCustomOrder((prev) => {
        const base = prev ? [...prev] : [...currentVisualIds];
        const fromIdx = base.indexOf(drag.cardId);
        const toIdx = base.indexOf(targetId);
        if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev ?? base;
        base.splice(fromIdx, 1);
        base.splice(toIdx, 0, drag.cardId);
        return base;
      });
    };

    const onPointerUp = () => {
      if (!dragRef.current) return;
      const wasMoved = dragRef.current.moved;
      dragRef.current = null;
      setDraggingCardId(null);
      if (wasMoved) {
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 60);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [currentVisualIds]);

  const startCardDrag = (cardId: string, e: React.PointerEvent<HTMLButtonElement>) => {
    dragRef.current = {
      cardId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
  };

  const toggleGroupSelect = (cardIds: string[]) => {
    setSelectedIds((prev) => {
      const allSelected = cardIds.every((id) => prev.includes(id));
      if (allSelected) {
        return prev.filter((id) => !cardIds.includes(id));
      }
      const next = new Set(prev);
      for (const id of cardIds) next.add(id);
      return [...next];
    });
  };

  const toggleSelect = (id: string) => {
    if (suppressClickRef.current) return;
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleHint = () => {
    const target = lastPlay && lastPlay.playerId !== myPlayerId ? lastPlay.combo : null;
    const hints = findHints(myHand, target, huiRank, config.enable33568);
    if (hints.length === 0) return;
    const pick = hints[hintIndex % hints.length];
    setSelectedIds(pick.map((c) => c.id));
    setHintIndex((i) => i + 1);
  };

  const handlePlay = () => {
    if (selectedIds.length === 0) return;
    send({ type: 'PLAY_CARDS', cardIds: selectedIds });
  };

  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? '玩家';

  // Dynamic negative margin so all cards stay in one clean Happy Landlord row
  const handOverlapMargin =
    myHand.length <= 8
      ? -18
      : myHand.length <= 12
        ? -28
        : myHand.length <= 16
          ? -36
          : myHand.length <= 22
            ? -44
            : -50;

  return (
    <div className="h-[100dvh] w-screen felt-bg table-oval relative overflow-hidden flex flex-col justify-between">
      {/* Compact top HUD bar */}
      <div className="z-20 px-3 py-1.5 flex items-center justify-between bg-black/35 border-b border-emerald-800/60 text-xs shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-bold text-amber-300 shrink-0">房 {snapshot.roomId}</span>
          {config.mode === 'TEAM' && teamProgress ? (
            <div className="flex items-center gap-1.5 truncate">
              <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-emerald-950 font-black text-[11px] shadow">
                {teamProgress.gouHuiLaiTeam !== null ? '🔥勾回来 ' : ''}
                打会儿 {formatRank(teamProgress.currentHuiRank)}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-rose-950/80 border border-rose-700/60 text-rose-200 text-[11px] font-bold">
                红 {formatRank(teamProgress.levels[0])}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-sky-950/80 border border-sky-700/60 text-sky-200 text-[11px] font-bold">
                蓝 {formatRank(teamProgress.levels[1])}
              </span>
            </div>
          ) : (
            <span className="text-emerald-200 font-semibold">第 {snapshot.roundNumber} 场 · 单人</span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {snapshot.announcements.length > 0 && (
            <span className="hidden sm:inline-block text-[11px] text-emerald-200/80 max-w-[260px] truncate">
              {snapshot.announcements[snapshot.announcements.length - 1]}
            </span>
          )}
          {(phase === 'ROUND_END' || phase === 'MATCH_END') && (
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold border bg-emerald-900/80 text-amber-200 border-emerald-700 hover:bg-emerald-800"
            >
              📜 记录
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const next = !voiceOn;
              setVoiceOn(next);
              setVoiceEnabled(next);
            }}
            className={[
              'px-2.5 py-1 rounded-lg text-[11px] font-bold border',
              voiceOn
                ? 'bg-emerald-700/90 text-white border-emerald-400'
                : 'bg-slate-800/80 text-slate-300 border-slate-600',
            ].join(' ')}
          >
            {voiceOn ? '🔊 语音' : '🔇 静音'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (customOrder) {
                setCustomOrder(null);
                setGroupSpecials(true);
              } else {
                setGroupSpecials((v) => !v);
              }
            }}
            className={[
              'px-2.5 py-1 rounded-lg text-[11px] font-bold border',
              customOrder
                ? 'bg-cyan-500/85 text-slate-950 border-cyan-200'
                : groupSpecials
                  ? 'bg-purple-500/85 text-white border-purple-300'
                  : 'bg-emerald-900/80 text-emerald-100 border-emerald-700',
            ].join(' ')}
          >
            {customOrder ? '理牌: 自定义 ↺' : groupSpecials ? '理牌: 优先组牌' : '理牌: 按点数'}
          </button>
          <button
            type="button"
            onClick={() => send({ type: 'TOGGLE_AUTOPLAY' })}
            className={[
              'px-2.5 py-1 rounded-lg text-[11px] font-bold border',
              me?.autoPlay
                ? 'bg-amber-400 text-emerald-950 border-amber-300'
                : 'bg-emerald-900/80 text-emerald-100 border-emerald-700',
            ].join(' ')}
          >
            {me?.autoPlay ? '取消托管' : '托管'}
          </button>
          {me?.isHost && (
            confirmEndGame ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmEndGame(false);
                    send({ type: 'END_GAME' });
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-black bg-rose-600 text-white border border-rose-300"
                >
                  确认结束
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmEndGame(false)}
                  className="px-2 py-1 rounded-lg text-[11px] bg-slate-800 text-slate-200 border border-slate-600"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmEndGame(true)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-950/80 text-rose-200 border border-rose-700/80 hover:bg-rose-900"
              >
                结束游戏
              </button>
            )
          )}
        </div>
      </div>

      {/* Gentle landscape hint on narrow portrait phones */}
      {isPortraitMobile && !dismissRotateHint && (
        <div className="z-20 bg-amber-400/95 text-emerald-950 px-3 py-1 text-xs font-bold flex items-center justify-between">
          <span>📱 建议将手机横屏，体验经典欢乐斗地主大牌视野</span>
          <button
            type="button"
            onClick={() => setDismissRotateHint(true)}
            className="ml-2 px-1.5 py-0.5 rounded bg-emerald-950/15 text-[11px]"
          >
            知道了
          </button>
        </div>
      )}

      {/* Opponent seats positioned around the oval table */}
      {opponentEntries.map(({ player, anchor }) => (
        <OpponentSeat
          key={player.id}
          player={player}
          anchor={anchor}
          isTurn={currentTurnPlayerId === player.id && playSubPhase === 'TURN_NORMAL'}
          isLastActor={lastPlay?.playerId === player.id}
          isTeamMode={config.mode === 'TEAM'}
          remainSec={remainSec}
        />
      ))}

      {/* Center table play zone (with seat-origin flying animation) */}
      <div className="flex-1 flex flex-col items-center justify-center px-24 sm:px-36 pb-2 min-h-0 relative pointer-events-none">
        {/* Turn / Intercept status pill */}
        <div className="mb-2 flex items-center gap-2">
          {playSubPhase === 'INTERCEPT_WINDOW' && (
            <span className="px-3 py-1 rounded-full bg-amber-400/25 border border-amber-400 text-amber-200 text-xs font-extrabold animate-pulse">
              ⚡ 抢点/岔窗口 {remainSec !== null ? `${remainSec}s` : ''}
            </span>
          )}
          {playSubPhase === 'INTERCEPT_CHAIN' && (
            <span className="px-3 py-1 rounded-full bg-rose-500/35 border border-rose-400 text-rose-100 text-xs font-extrabold animate-pulse">
              🔥 点/岔连击中！{remainSec !== null ? `${remainSec}s` : ''}
            </span>
          )}
          {playSubPhase === 'TURN_NORMAL' && currentTurnPlayerId && (
            <span className="px-3 py-0.5 rounded-full bg-black/45 border border-emerald-700/80 text-emerald-100 text-xs font-semibold">
              {currentTurnPlayerId === myPlayerId
                ? '轮到你出牌'
                : `${nameOf(currentTurnPlayerId)} 思考中`}
              {remainSec !== null ? ` · ${remainSec}s` : ''}
            </span>
          )}
          {extendNotice && (
            <span className="px-2.5 py-0.5 rounded-full bg-amber-950/90 border border-amber-400 text-amber-300 text-xs font-bold">
              ⏱ 有人正在思考点/岔…
            </span>
          )}
        </div>

        {/* Scattered pile of played cards (new plays fly in and highlight brightly over faded old cards) */}
        <div className="relative w-full flex-1 flex items-center justify-center min-h-[130px] sm:min-h-[160px]">
          {/* Dealing animation: center card deck shooting cards rapidly clockwise to every seat */}
          {isDealingAnim && (
            <div className="absolute inset-0 z-40 flex items-center justify-center pointer-events-none">
              {/* Center stacked deck */}
              <div className="relative w-14 h-20 sm:w-16 sm:h-24">
                <div className="absolute inset-0 translate-x-1 translate-y-1 rounded-lg card-back border-2 border-white/80 shadow-xl" />
                <div className="absolute inset-0 translate-x-0.5 translate-y-0.5 rounded-lg card-back border-2 border-white/85 shadow-xl" />
                <div className="absolute inset-0 rounded-lg card-back border-2 border-amber-300 shadow-2xl flex items-center justify-center">
                  <span className="text-amber-300 font-black text-xs">发牌</span>
                </div>

                {Array.from({ length: Math.max(12, players.length * 4) }).map((_, i) => {
                  const targetPlayer = players[i % players.length];
                  const anchor = (targetPlayer && anchorByPlayerId.get(targetPlayer.id)) ?? 'bottom';
                  const dest = FLY_FROM_OFFSET[anchor];
                  const rot = (i % 2 === 0 ? 1 : -1) * (10 + (i % 5) * 6);
                  return (
                    <div
                      key={i}
                      style={
                        {
                          animationDelay: `${i * 52}ms`,
                          '--deal-x': dest.x,
                          '--deal-y': dest.y,
                          '--deal-rot': `${rot}deg`,
                        } as React.CSSProperties
                      }
                      className="absolute inset-0 rounded-lg card-back border-2 border-white/90 shadow-lg animate-deal-fly"
                    />
                  );
                })}
              </div>
            </div>
          )}

          {!isDealingAnim && tablePile.length === 0 && !lastPlay && (
            <div className="text-xs text-emerald-200/70 bg-black/25 px-3 py-1 rounded-full">
              自由领出阶段
            </div>
          )}

          {tablePile.map((entry, idx) => {
            const isActiveTop = lastPlay !== null && entry.play.playSeq === lastPlay.playSeq;
            const entryBadge = isActiveTop
              ? comboBadgeLabel(entry.play.combo.type, entry.play.interceptKind)
              : null;
            const entrySpecial =
              isActiveTop && (entry.play.combo.tier <= 3 || Boolean(entry.play.interceptKind));

            return (
              <div
                key={entry.play.playSeq}
                style={
                  {
                    zIndex: isActiveTop ? 28 : idx + 1,
                    '--from-x': entry.fromX,
                    '--from-y': entry.fromY,
                    '--from-rot': `${entry.rot * 1.6}deg`,
                    '--to-x': `${entry.toX}px`,
                    '--to-y': `${entry.toY}px`,
                    '--to-rot': `${entry.rot}deg`,
                  } as React.CSSProperties
                }
                className={[
                  'absolute animate-card-fly flex flex-col items-center space-y-1 transition-[filter,opacity,box-shadow] duration-300',
                  isActiveTop
                    ? 'opacity-100 brightness-105 ring-2 ring-amber-400/90 bg-amber-400/15 shadow-[0_0_28px_rgba(251,191,36,0.55)] px-2.5 py-1.5 rounded-2xl'
                    : 'opacity-45 brightness-[0.55] saturate-[0.4]',
                  entrySpecial ? 'animate-bomb-pulse' : '',
                ].join(' ')}
              >
                {isActiveTop && (
                  <div className="flex items-center gap-1.5 text-xs mb-0.5">
                    <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-emerald-950 font-black shadow">
                      ✨ {nameOf(entry.play.playerId)}
                    </span>
                    {entryBadge && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white font-black shadow">
                        {entryBadge}
                      </span>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-center -space-x-5 sm:-space-x-6">
                  {entry.play.combo.cards.map((c, cIdx) => {
                    const tilt = entry.cardTilts[cIdx] ?? { rot: 0, dy: 0 };
                    return (
                      <CardView
                        key={c.id}
                        card={c}
                        huiRank={huiRank}
                        size="table"
                        style={{
                          transform: `rotate(${tilt.rot}deg) translateY(${tilt.dy}px)`,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}

          {!isDealingAnim && tablePile.length > 0 && !lastPlay && (
            <div className="z-30 px-3 py-1 rounded-full bg-black/65 border border-amber-400/70 text-amber-200 text-xs font-bold shadow-lg">
              新一轮 · 自由领出
            </div>
          )}
        </div>
      </div>

      {/* Bottom player area (Happy Landlord style: action buttons floating right above large single-row hand) */}
      <div className="z-20 flex flex-col items-center pb-2 sm:pb-3 pt-1 bg-gradient-to-t from-black/55 via-black/25 to-transparent shrink-0">
        {/* Action controls row (including intercept/extend when available) */}
        <div className="flex items-center justify-center gap-2 sm:gap-3 mb-2 sm:mb-3 px-3">
          {myIntercepts.length > 0 && lastPlay && (
            <>
              <button
                type="button"
                onClick={() =>
                  send({
                    type: 'INTERCEPT',
                    playSeq: lastPlay.playSeq,
                    cardIds: myIntercepts[0].map((c) => c.id),
                  })
                }
                className="px-5 py-2 rounded-full bg-rose-500 hover:bg-rose-400 active:scale-95 text-white font-black text-sm shadow-lg shadow-rose-950/60 border border-rose-300"
              >
                ⚡ {lastPlay.combo.type === 'SINGLE' ? '岔！' : '点！'}
              </button>
              {canExtend && (
                <button
                  type="button"
                  onClick={() => send({ type: 'EXTEND_INTERCEPT', playSeq: lastPlay.playSeq })}
                  className="px-3.5 py-2 rounded-full bg-amber-400 hover:bg-amber-300 active:scale-95 text-emerald-950 font-extrabold text-xs shadow-lg"
                >
                  ⏱ 延长{config.extendSec}s ({me?.extendRemaining})
                </button>
              )}
            </>
          )}

          {isMyNormalTurn && (
            <>
              <button
                type="button"
                disabled={!canPass}
                onClick={() => {
                  setSelectedIds([]);
                  send({ type: 'PASS' });
                }}
                className="px-5 sm:px-7 py-2 rounded-full bg-slate-800/90 hover:bg-slate-700 border border-slate-500 disabled:opacity-35 text-white font-extrabold text-sm shadow-lg active:scale-95"
              >
                不出
              </button>
              <button
                type="button"
                onClick={handleHint}
                className="px-5 sm:px-7 py-2 rounded-full bg-sky-500 hover:bg-sky-400 text-white font-extrabold text-sm shadow-lg active:scale-95 border border-sky-300"
              >
                提示
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={handlePlay}
                className="px-6 sm:px-8 py-2 rounded-full bg-amber-400 hover:bg-amber-300 disabled:opacity-35 text-emerald-950 font-black text-sm shadow-lg active:scale-95 border border-amber-200"
              >
                出牌 {selectedIds.length > 0 ? `(${selectedIds.length})` : ''}
              </button>
            </>
          )}
        </div>

        {/* My player badge + single-row overlapping large hand */}
        <div className="w-full flex items-end justify-center px-3 gap-3">
          {/* My avatar badge on bottom-left (classic Happy Landlord position) */}
          {me && (
            <div className="hidden sm:flex items-center gap-2 bg-emerald-950/85 border border-emerald-700/80 rounded-2xl px-3 py-2 shrink-0 mb-2 shadow-lg">
              <div
                className={[
                  'w-10 h-10 rounded-full flex items-center justify-center font-black text-sm border-2',
                  config.mode === 'TEAM'
                    ? me.team === 0
                      ? 'bg-rose-900 border-rose-400 text-rose-100'
                      : 'bg-sky-900 border-sky-400 text-sky-100'
                    : 'bg-amber-900 border-amber-400 text-amber-100',
                ].join(' ')}
              >
                {me.seat + 1}号
              </div>
              <div className="text-xs">
                <div className="font-bold text-white max-w-[84px] truncate">{me.name}</div>
                <div className="text-[11px] text-amber-300 font-bold">
                  {config.mode === 'TEAM' ? (me.team === 0 ? '红队' : '蓝队') : `${me.soloScore}分`} · {myHand.length}张
                </div>
              </div>
            </div>
          )}

          {/* Large overlapping single-row hand (drag any card to reorder freely, or auto-group 33568/414/straights) */}
          <div className="flex-1 flex justify-center overflow-x-auto pt-7 pb-1 px-2">
            {customOrderedHand ? (
              <div className="flex items-end">
                {customOrderedHand.map((card, idx) => (
                  <CardView
                    key={card.id}
                    card={card}
                    huiRank={huiRank}
                    size="hand"
                    selected={selectedIds.includes(card.id)}
                    dragging={draggingCardId === card.id}
                    onClick={() => toggleSelect(card.id)}
                    onPointerDown={(e) => startCardDrag(card.id, e)}
                    style={idx === 0 ? undefined : { marginLeft: `${handOverlapMargin}px` }}
                  />
                ))}
              </div>
            ) : groupSpecials && groupedHand.groups.length > 0 ? (
              <div className="flex items-end gap-3">
                {groupedHand.groups.map((grp, gIdx) => {
                  const grpIds = grp.cards.map((c) => c.id);
                  const allSelected = grpIds.every((id) => selectedIds.includes(id));
                  const isSuper = grp.kind === '33568' || grp.kind === '414';
                  return (
                    <div key={`${grp.kind}-${gIdx}`} className="relative flex items-end">
                      <button
                        type="button"
                        onClick={() => toggleGroupSelect(grpIds)}
                        className={[
                          'absolute -top-6 left-1/2 -translate-x-1/2 z-30 whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-black shadow border transition',
                          allSelected
                            ? 'bg-amber-400 text-emerald-950 border-amber-200'
                            : isSuper
                              ? 'bg-purple-600/90 text-white border-purple-300 hover:bg-purple-500'
                              : 'bg-teal-600/90 text-white border-teal-300 hover:bg-teal-500',
                        ].join(' ')}
                      >
                        {grp.label}
                      </button>
                      <div
                        className={[
                          'flex items-end rounded-xl ring-2 p-0.5',
                          isSuper ? 'ring-purple-400/60 bg-purple-950/30' : 'ring-teal-400/60 bg-teal-950/30',
                        ].join(' ')}
                      >
                        {grp.cards.map((card, idx) => (
                          <CardView
                            key={card.id}
                            card={card}
                            huiRank={huiRank}
                            size="hand"
                            selected={selectedIds.includes(card.id)}
                            dragging={draggingCardId === card.id}
                            onClick={() => toggleSelect(card.id)}
                            onPointerDown={(e) => startCardDrag(card.id, e)}
                            style={idx === 0 ? undefined : { marginLeft: `${Math.max(handOverlapMargin, -36)}px` }}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}

                {groupedHand.rest.length > 0 && (
                  <div className="flex items-end">
                    {groupedHand.rest.map((card, idx) => (
                      <CardView
                        key={card.id}
                        card={card}
                        huiRank={huiRank}
                        size="hand"
                        selected={selectedIds.includes(card.id)}
                        dragging={draggingCardId === card.id}
                        onClick={() => toggleSelect(card.id)}
                        onPointerDown={(e) => startCardDrag(card.id, e)}
                        style={idx === 0 ? undefined : { marginLeft: `${handOverlapMargin}px` }}
                      />
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-end">
                {myHand.map((card, idx) => (
                  <CardView
                    key={card.id}
                    card={card}
                    huiRank={huiRank}
                    size="hand"
                    selected={selectedIds.includes(card.id)}
                    dragging={draggingCardId === card.id}
                    onClick={() => toggleSelect(card.id)}
                    onPointerDown={(e) => startCardDrag(card.id, e)}
                    style={idx === 0 ? undefined : { marginLeft: `${handOverlapMargin}px` }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Overlays */}
      <TributeModal snapshot={snapshot} send={send} />
      <NegotiateModal snapshot={snapshot} send={send} />
      <HistoryModal snapshot={snapshot} open={historyOpen} onClose={() => setHistoryOpen(false)} />

      {/* Round / Match end modal */}
      {(phase === 'ROUND_END' || phase === 'MATCH_END') && lastRoundSummary && (
        <div className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-emerald-950 border border-amber-400 rounded-2xl p-5 space-y-4 shadow-2xl text-center">
            <div className="text-lg font-extrabold text-amber-300">
              {phase === 'MATCH_END' ? '🎉 整局结束' : `第 ${lastRoundSummary.roundNumber} 场结算`}
            </div>
            <p className="text-sm text-white font-semibold">{lastRoundSummary.headline}</p>

            <div className="bg-black/30 rounded-xl p-3 space-y-1.5 text-xs text-left">
              {lastRoundSummary.finishOrder.map((id, idx) => (
                <div key={id} className="flex justify-between">
                  <span>
                    第 {idx + 1} 名：{nameOf(id)}
                  </span>
                  {lastRoundSummary.soloPointsAwarded && (
                    <span className="text-amber-300 font-bold">
                      +{lastRoundSummary.soloPointsAwarded[id]} 分
                    </span>
                  )}
                </div>
              ))}
              {lastRoundSummary.caughtPlayerIds.length > 0 && (
                <div className="pt-1 border-t border-emerald-800 text-rose-300">
                  被抓：{lastRoundSummary.caughtPlayerIds.map(nameOf).join('、')}
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="flex-1 py-3 rounded-xl bg-emerald-800 hover:bg-emerald-700 border border-emerald-600 text-amber-200 font-bold text-sm"
              >
                📜 查看/导出记录
              </button>
              {me?.isHost && (
                <button
                  type="button"
                  onClick={() => send({ type: phase === 'MATCH_END' ? 'START_GAME' : 'NEXT_ROUND' })}
                  className="flex-1 py-3 rounded-xl bg-amber-400 text-emerald-950 font-extrabold text-sm"
                >
                  {phase === 'MATCH_END' ? '再来一局' : '开始下一场'}
                </button>
              )}
            </div>
            {!me?.isHost && (
              <div className="text-xs text-emerald-300">等待房主开启下一场…</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
