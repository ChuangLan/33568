import {
  Card,
  ClientMessage,
  ComboType,
  findHints,
  findPlayableIntercepts,
  formatRank,
  groupHandWithSpecials,
  INTERCEPT_COOLDOWN_MS,
  PublicPlayer,
  Rank,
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
import { CardSize, CardView } from './CardView';
import { HistoryModal } from './HistoryModal';
import { NegotiateModal } from './NegotiateModal';
import { TributeModal } from './TributeModal';

interface TableViewProps {
  snapshot: RoomSnapshot;
  send: (msg: ClientMessage) => void;
}

type PlayerWithRemaining = PublicPlayer & { remainingCards?: Card[] };
type SnapshotWithAutoPass = RoomSnapshot & { autoPassActive?: boolean };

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

/** Landscape: positioned INSIDE the flex-1 arena (below top HUD), zero overlap with top bar */
const ANCHOR_POS_CLASS: Record<Exclude<SeatAnchor, 'bottom'>, string> = {
  top: 'top-1.5 left-1/2 -translate-x-1/2',
  left: 'left-2 top-1/2 -translate-y-1/2',
  right: 'right-2 top-1/2 -translate-y-1/2',
  'top-left': 'top-1.5 left-[24%] -translate-x-1/2',
  'top-right': 'top-1.5 right-[24%] translate-x-1/2',
  'left-top': 'left-2 top-[28%] -translate-y-1/2',
  'left-bottom': 'left-2 top-[68%] -translate-y-1/2',
  'right-top': 'right-2 top-[28%] -translate-y-1/2',
  'right-bottom': 'right-2 top-[68%] -translate-y-1/2',
};

/** Portrait: teammate at top-center, opponents stepped down below the dedicated status strip so teams are clearly separated without blocking status pill or center pile */
const PORTRAIT_ANCHOR_POS_CLASS: Record<Exclude<SeatAnchor, 'bottom'>, string> = {
  top: 'top-1.5 left-1/2 -translate-x-1/2',
  left: 'left-2 top-[44%] -translate-y-1/2',
  right: 'right-2 top-[44%] -translate-y-1/2',
  'top-left': 'top-1.5 left-2',
  'top-right': 'top-1.5 right-2',
  'left-top': 'left-2 top-[42%] -translate-y-1/2',
  'left-bottom': 'left-2 top-[72%] -translate-y-1/2',
  'right-top': 'right-2 top-[42%] -translate-y-1/2',
  'right-bottom': 'right-2 top-[72%] -translate-y-1/2',
};

const FLY_FROM_OFFSET: Record<SeatAnchor, { x: string; y: string }> = {
  bottom: { x: '0px', y: '130px' },
  top: { x: '0px', y: '-120px' },
  left: { x: '-200px', y: '0px' },
  right: { x: '200px', y: '0px' },
  'top-left': { x: '-140px', y: '-100px' },
  'top-right': { x: '140px', y: '-100px' },
  'left-top': { x: '-200px', y: '-60px' },
  'left-bottom': { x: '-200px', y: '45px' },
  'right-top': { x: '200px', y: '-60px' },
  'right-bottom': { x: '200px', y: '45px' },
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

function computeScatter(play: TablePlay, anchor: SeatAnchor, scale = 1): ScatteredPlay {
  const origin = FLY_FROM_OFFSET[anchor];
  const baseSeed = play.playSeq * 31 + play.combo.cards.length * 7;
  const biasX = anchor.includes('left') ? -34 : anchor.includes('right') ? 34 : 0;
  const biasY = anchor.includes('top') ? -20 : anchor === 'bottom' ? 20 : 0;
  const toX = Math.round(((seededUnit(baseSeed + 1) - 0.5) * 184 + biasX) * scale);
  const toY = Math.round(((seededUnit(baseSeed + 2) - 0.5) * 88 + biasY) * scale);
  const rot = Math.round((seededUnit(baseSeed + 3) - 0.5) * 52);

  const cardTilts = play.combo.cards.map((_, idx) => ({
    rot: Math.round((seededUnit(baseSeed + 10 + idx * 3) - 0.5) * 24),
    dy: Math.round((seededUnit(baseSeed + 11 + idx * 3) - 0.5) * 16 * scale),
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
  if (type === 'TRIPLE') return '💣 三条炸';
  if (type === 'DOUBLE_STRAIGHT') return '连对';
  if (type === 'STRAIGHT') return '单顺';
  return null;
}

function OpponentBadge({
  player,
  isTurn,
  isLastActor,
  isTeamMode,
  remainSec,
  compact = false,
  revealedCards,
  huiRank,
  align = 'center',
}: {
  player: PublicPlayer;
  isTurn: boolean;
  isLastActor: boolean;
  isTeamMode: boolean;
  remainSec: number | null;
  compact?: boolean;
  revealedCards?: Card[];
  huiRank?: Rank | null;
  align?: 'left' | 'center' | 'right';
}) {
  const alignClass =
    align === 'left' ? 'items-start' : align === 'right' ? 'items-end' : 'items-center';

  return (
    <div className={`flex flex-col ${alignClass}`}>
      <div
        className={[
          'relative flex items-center gap-1.5 rounded-2xl border backdrop-blur-md transition-all duration-200',
          compact ? 'px-2 py-1 min-w-[94px]' : 'px-2.5 py-1.5 min-w-[114px]',
          isTurn
            ? 'bg-gradient-to-br from-amber-500/35 via-amber-400/20 to-emerald-950/90 border-2 border-amber-300 ring-2 ring-amber-400/75 shadow-[0_0_22px_rgba(251,191,36,0.55)] scale-[1.06]'
            : isLastActor
              ? 'bg-emerald-900/85 border-emerald-400/80 shadow-lg'
              : 'bg-emerald-950/80 border-emerald-800/80 shadow-lg',
        ].join(' ')}
      >
        {isTurn && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1 rounded-[18px] border-2 border-amber-300/70 animate-pulse"
          />
        )}

        <div className="relative shrink-0">
          <div
            className={[
              'rounded-full flex items-center justify-center font-black border-2 transition-shadow',
              compact ? 'w-7 h-7 text-[10px]' : 'w-9 h-9 text-xs',
              isTeamMode
                ? player.team === 0
                  ? 'bg-rose-900 border-rose-400 text-rose-100'
                  : 'bg-sky-900 border-sky-400 text-sky-100'
                : 'bg-emerald-800 border-emerald-400 text-emerald-100',
              isTurn ? 'ring-2 ring-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.85)]' : '',
            ].join(' ')}
          >
            {player.seat + 1}号
          </div>
          <span className="absolute -bottom-1 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-emerald-950 font-black text-[10px] flex items-center justify-center shadow">
            {player.handCount}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-bold text-white truncate max-w-[68px]">{player.name}</div>
          <div className="flex items-center gap-1 text-[10px]">
            <span className={player.team === 0 ? 'text-rose-300' : 'text-sky-300'}>
              {isTeamMode ? (player.team === 0 ? '红队' : '蓝队') : `${player.soloScore}分`}
            </span>
            {isTurn && remainSec !== null && (
              <span className="text-amber-300 font-black">{remainSec}s</span>
            )}
          </div>
        </div>
      </div>

      {isTurn ? (
        <span className="mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-emerald-950 shadow-[0_0_12px_rgba(251,191,36,0.7)] border border-amber-200 whitespace-nowrap animate-pulse">
          ⚡ 出牌中{remainSec !== null ? ` · ${remainSec}s` : ''}
        </span>
      ) : (
        (player.finishedOrder || player.lastAction) && (
          <span
            className={[
              'mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold shadow whitespace-nowrap',
              player.finishedOrder
                ? 'bg-amber-400 text-emerald-950'
                : player.lastAction?.includes('岔') || player.lastAction?.includes('点')
                  ? 'bg-rose-500 text-white'
                  : 'bg-black/60 text-emerald-100 border border-emerald-700/70',
            ].join(' ')}
          >
            {player.finishedOrder ? `🏁 第${player.finishedOrder}名` : player.lastAction}
          </span>
        )
      )}

      {revealedCards && revealedCards.length > 0 && (
        <div
          className={[
            'mt-1 px-1.5 py-1 rounded-xl bg-black/75 border border-amber-400/55 shadow-lg backdrop-blur-sm',
            compact ? 'max-w-[152px]' : 'max-w-[228px]',
          ].join(' ')}
        >
          <div className="text-[9px] font-bold text-amber-300 mb-0.5 px-0.5">
            亮牌 · 剩 {revealedCards.length} 张
          </div>
          <div className="flex flex-wrap gap-y-1 pl-3">
            {revealedCards.map((c) => (
              <div key={c.id} className="-ml-3 pointer-events-none">
                <CardView card={c} huiRank={huiRank} size="table-sm" />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function TableView({ snapshot, send }: TableViewProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [hintIndex, setHintIndex] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 400,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [groupSpecials, setGroupSpecials] = useState(true);
  const [customOrder, setCustomOrder] = useState<string[] | null>(null);
  const [reorderMode, setReorderMode] = useState(false);
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const [swipePreviewIds, setSwipePreviewIds] = useState<string[]>([]);
  const dragRef = useRef<{
    mode: 'swipe-select' | 'reorder';
    cardId: string;
    startX: number;
    startY: number;
    moved: boolean;
    targetSelect: boolean;
    currentRangeIds: string[];
  } | null>(null);
  const suppressClickRef = useRef(false);
  const [confirmEndGame, setConfirmEndGame] = useState(false);
  const [kickModalOpen, setKickModalOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [summaryMinimized, setSummaryMinimized] = useState(false);
  const [cdClearedForSeq, setCdClearedForSeq] = useState<number | null>(null);
  const [lastDealtRound, setLastDealtRound] = useState(0);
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
    skippedInterceptPlayerIds,
    playSubPhase,
    interceptClosed,
    deadlineAt,
    phase,
    lastRoundSummary,
  } = snapshot;

  const me = players.find((p) => p.id === myPlayerId);
  const huiRank = teamProgress?.currentHuiRank ?? null;
  const autoPassActive = Boolean((snapshot as SnapshotWithAutoPass).autoPassActive);
  const isSettlementPhase = phase === 'ROUND_END' || phase === 'MATCH_END';

  useEffect(() => {
    if (isSettlementPhase) {
      setSummaryMinimized(false);
    }
  }, [isSettlementPhase, phase, snapshot.roundNumber]);

  // Close topmost modal/overlay on Escape
  useEffect(() => {
    const isSettlementModalOpen = isSettlementPhase && Boolean(lastRoundSummary) && !summaryMinimized;
    if (!kickModalOpen && !historyOpen && !menuOpen && !isSettlementModalOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (kickModalOpen) {
        setKickModalOpen(false);
      } else if (historyOpen) {
        setHistoryOpen(false);
      } else if (menuOpen) {
        setMenuOpen(false);
      } else if (isSettlementModalOpen) {
        setSummaryMinimized(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [kickModalOpen, historyOpen, menuOpen, isSettlementPhase, lastRoundSummary, summaryMinimized]);

  // Responsive orientation & WeChat compact-landscape detection
  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    onResize();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const isPortrait = viewport.h >= viewport.w;
  const isMobileLandscape = !isPortrait && viewport.h < 520;
  const portraitRowCount = isPortrait
    ? myHand.length > 18
      ? 3
      : myHand.length > 9
        ? 2
        : 1
    : 1;
  const handCardSize: CardSize = isPortrait
    ? portraitRowCount >= 3
      ? 'hand-portrait-sm'
      : 'hand-portrait'
    : isMobileLandscape
      ? 'hand-landscape-sm'
      : 'hand';
  const tableCardSize: CardSize = isMobileLandscape ? 'table-sm' : 'table';

  useEffect(() => {
    const validSet = new Set(myHand.map((c) => c.id));
    setSelectedIds((prev) => prev.filter((id) => validSet.has(id)));
    setHintIndex(0);
  }, [myHand, lastPlay?.playSeq]);

  // Countdown ticker + self-healing SYNC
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

  const isInterceptSubPhase =
    playSubPhase === 'INTERCEPT_WINDOW' || playSubPhase === 'INTERCEPT_CHAIN';
  const hasSkippedIntercept = skippedInterceptPlayerIds?.includes(myPlayerId) ?? false;

  // 1s cooldown on consecutive intercept windows (INTERCEPT_CHAIN) to prevent accidental "点" after a late "岔" tap
  const interceptCdActive =
    phase === 'PLAYING' &&
    playSubPhase === 'INTERCEPT_CHAIN' &&
    lastPlay !== null &&
    cdClearedForSeq !== lastPlay.playSeq;

  useEffect(() => {
    if (phase !== 'PLAYING' || playSubPhase !== 'INTERCEPT_CHAIN' || !lastPlay) {
      setCdClearedForSeq(null);
      return;
    }
    const seq = lastPlay.playSeq;
    const timer = window.setTimeout(() => {
      setCdClearedForSeq(seq);
    }, INTERCEPT_COOLDOWN_MS);
    return () => window.clearTimeout(timer);
  }, [phase, playSubPhase, lastPlay?.playSeq]);

  const myIntercepts = useMemo(() => {
    if (
      phase !== 'PLAYING' ||
      !isInterceptSubPhase ||
      isMyNormalTurn ||
      !lastPlay ||
      interceptClosed ||
      hasSkippedIntercept ||
      lastPlay.playerId === myPlayerId ||
      myHand.length === 0
    ) {
      return [];
    }
    return findPlayableIntercepts(myHand, lastPlay.combo, playSubPhase === 'INTERCEPT_CHAIN');
  }, [
    phase,
    isInterceptSubPhase,
    isMyNormalTurn,
    lastPlay,
    interceptClosed,
    hasSkippedIntercept,
    myPlayerId,
    myHand,
    playSubPhase,
  ]);

  const showInterceptActions =
    isInterceptSubPhase && !isMyNormalTurn && myIntercepts.length > 0 && lastPlay !== null;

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

  const hasTopSeat = useMemo(
    () =>
      opponentEntries.some(
        ({ anchor }) => anchor === 'top' || anchor === 'top-left' || anchor === 'top-right'
      ),
    [opponentEntries]
  );

  const getRevealedCards = (p: PublicPlayer): Card[] => {
    if (!isSettlementPhase) return [];
    const fromBackend = (p as PlayerWithRemaining).remainingCards;
    if (fromBackend && fromBackend.length > 0) return fromBackend;
    if (p.id === myPlayerId && !p.finishedOrder && myHand.length > 0) return myHand;
    return [];
  };

  const unfinishedHands = useMemo(() => {
    if (!isSettlementPhase) return [];
    return players
      .map((player) => {
        const fromBackend = (player as PlayerWithRemaining).remainingCards;
        const cards =
          fromBackend && fromBackend.length > 0
            ? fromBackend
            : player.id === myPlayerId && !player.finishedOrder && myHand.length > 0
              ? myHand
              : [];
        return { player, cards };
      })
      .filter((entry) => entry.cards.length > 0);
  }, [isSettlementPhase, players, myPlayerId, myHand]);

  const groupedHand = useMemo(
    () => groupHandWithSpecials(myHand, huiRank, config.enable33568),
    [myHand, huiRank, config.enable33568]
  );

  // Clear pile & show dealing animation on new round. A round only counts as dealt once
  // its timer fires, so the timer restarts correctly if the effect re-runs (StrictMode).
  const showDealing = snapshot.roundNumber > 0 && snapshot.roundNumber !== lastDealtRound;

  useEffect(() => {
    setTablePile([]);
    setCustomOrder(null);
    if (snapshot.roundNumber <= 0) return;
    const t = window.setTimeout(() => setLastDealtRound(snapshot.roundNumber), 2300);
    return () => window.clearTimeout(t);
  }, [snapshot.roundNumber]);

  // Accumulate scattered pile + AI voice
  useEffect(() => {
    if (!lastPlay) return;
    if (lastPlay.playSeq !== lastSpokenSeqRef.current) {
      lastSpokenSeqRef.current = lastPlay.playSeq;
      playVoiceForTablePlay(lastPlay);
    }
    setTablePile((prev) => {
      if (prev.some((item) => item.play.playSeq === lastPlay.playSeq)) return prev;
      const anchor = anchorByPlayerId.get(lastPlay.playerId) ?? 'top';
      const scale = isPortrait ? 0.65 : isMobileLandscape ? 0.65 : 1;
      const entry = computeScatter(lastPlay, anchor, scale);
      const next = [...prev, entry];
      return next.length > 34 ? next.slice(next.length - 34) : next;
    });
  }, [lastPlay, anchorByPlayerId, isPortrait, isMobileLandscape]);

  useEffect(() => {
    const count = snapshot.passedPlayerIds.length;
    if (count > lastPassedCountRef.current) {
      playVoiceKey('pass');
    }
    lastPassedCountRef.current = count;
  }, [snapshot.passedPlayerIds.length]);

  useEffect(() => {
    if (
      lastRoundSummary?.gouHuiLaiSucceeded &&
      lastRoundSummary.roundNumber !== lastGouHuiLaiRoundRef.current
    ) {
      lastGouHuiLaiRoundRef.current = lastRoundSummary.roundNumber;
      playVoiceKey('gouhuilai');
    }
  }, [lastRoundSummary]);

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

  const flatDisplayCards = useMemo(() => {
    if (customOrderedHand) return customOrderedHand;
    if (groupSpecials && groupedHand.groups.length > 0) {
      return [...groupedHand.groups.flatMap((g) => g.cards), ...groupedHand.rest];
    }
    return myHand;
  }, [customOrderedHand, groupSpecials, groupedHand, myHand]);

  const currentVisualIds = useMemo(() => flatDisplayCards.map((c) => c.id), [flatDisplayCards]);

  // Unified mouse + touch pointer handler:
  // - Default: Happy Landlord swipe-to-select multiple cards across a range!
  // - Optional reorderMode: drag card to reposition in hand
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-card-id]') as HTMLElement | null;
      const targetId = el?.getAttribute('data-card-id');

      if (!drag.moved) {
        if (dist < 10 && (!targetId || targetId === drag.cardId)) return;
        drag.moved = true;
        suppressClickRef.current = true;
        if (drag.mode === 'reorder') {
          setDraggingCardId(drag.cardId);
        }
      }

      if (!targetId) return;

      if (drag.mode === 'swipe-select') {
        const startIdx = currentVisualIds.indexOf(drag.cardId);
        const endIdx = currentVisualIds.indexOf(targetId);
        if (startIdx !== -1 && endIdx !== -1) {
          const lo = Math.min(startIdx, endIdx);
          const hi = Math.max(startIdx, endIdx);
          const rangeIds = currentVisualIds.slice(lo, hi + 1);
          drag.currentRangeIds = rangeIds;
          setSwipePreviewIds(rangeIds);
        }
        return;
      }

      // Reorder mode
      if (targetId === drag.cardId) return;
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
      const drag = dragRef.current;
      if (!drag) return;
      const wasMoved = drag.moved;
      const mode = drag.mode;
      const rangeIds = drag.currentRangeIds;
      const targetSelect = drag.targetSelect;
      dragRef.current = null;
      setDraggingCardId(null);
      setSwipePreviewIds([]);

      if (wasMoved && mode === 'swipe-select' && rangeIds.length > 0) {
        setSelectedIds((prev) => {
          const set = new Set(prev);
          if (targetSelect) {
            for (const id of rangeIds) set.add(id);
          } else {
            for (const id of rangeIds) set.delete(id);
          }
          return [...set];
        });
      }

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
    const alreadySelected = selectedIds.includes(cardId);
    dragRef.current = {
      mode: reorderMode ? 'reorder' : 'swipe-select',
      cardId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      targetSelect: !alreadySelected,
      currentRangeIds: [cardId],
    };
  };

  const toggleGroupSelect = (cardIds: string[]) => {
    setSelectedIds((prev) => {
      const allSelected = cardIds.every((id) => prev.includes(id));
      if (allSelected) return prev.filter((id) => !cardIds.includes(id));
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

  // Overlap calculation per orientation & row count
  const getOverlapPx = (countInRow: number): number => {
    if (isPortrait) {
      if (portraitRowCount >= 3) {
        if (countInRow <= 7) return -12;
        if (countInRow <= 9) return -18;
        return -22;
      }
      if (countInRow <= 6) return -14;
      if (countInRow <= 8) return -20;
      return -24;
    }
    if (isMobileLandscape) {
      if (countInRow <= 10) return -14;
      if (countInRow <= 15) return -20;
      if (countInRow <= 22) return -26;
      return -30;
    }
    if (countInRow <= 9) return -20;
    if (countInRow <= 14) return -30;
    if (countInRow <= 20) return -38;
    return -46;
  };

  // Portrait mode splits into 2 rows (10..18 cards) or 3 rows (19..27+ cards for double deck!)
  const useMultiRows = isPortrait && portraitRowCount > 1;
  const handRows: Card[][] = useMemo(() => {
    if (!useMultiRows) return [flatDisplayCards];
    const perRow = Math.ceil(flatDisplayCards.length / portraitRowCount);
    const rows: Card[][] = [];
    for (let i = 0; i < flatDisplayCards.length; i += perRow) {
      rows.push(flatDisplayCards.slice(i, i + perRow));
    }
    return rows;
  }, [useMultiRows, flatDisplayCards, portraitRowCount]);

  const renderCardRow = (cards: Card[]) => {
    const overlap = getOverlapPx(cards.length);
    return (
      <div className="flex items-end justify-center">
        {cards.map((card, idx) => (
          <CardView
            key={card.id}
            card={card}
            huiRank={huiRank}
            size={handCardSize}
            selected={selectedIds.includes(card.id)}
            swipePreview={swipePreviewIds.includes(card.id)}
            dragging={draggingCardId === card.id}
            onClick={() => toggleSelect(card.id)}
            onPointerDown={(e) => startCardDrag(card.id, e)}
            style={idx === 0 ? undefined : { marginLeft: `${overlap}px` }}
          />
        ))}
      </div>
    );
  };

  const cycleSortMode = () => {
    if (customOrder) {
      setCustomOrder(null);
      setGroupSpecials(true);
    } else {
      setGroupSpecials((v) => !v);
    }
  };

  // Toolbar controls shared between desktop inline bar & mobile dropdown menu
  const renderToolbarButtons = (inMenu = false) => (
    <>
      {(phase === 'ROUND_END' || phase === 'MATCH_END') && (
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            setHistoryOpen(true);
          }}
          className={[
            'rounded-lg font-bold border bg-emerald-900/90 text-amber-200 border-emerald-700 hover:bg-emerald-800',
            inMenu ? 'w-full py-2.5 px-3 text-sm text-left' : 'px-3 py-1.5 text-xs',
          ].join(' ')}
        >
          📜 本局记录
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
          'rounded-lg font-bold border',
          inMenu ? 'w-full py-2.5 px-3 text-sm text-left' : 'px-3 py-1.5 text-xs',
          voiceOn
            ? 'bg-emerald-700/90 text-white border-emerald-400'
            : 'bg-slate-800/90 text-slate-300 border-slate-600',
        ].join(' ')}
      >
        {voiceOn ? '🔊 语音: 开' : '🔇 语音: 关'}
      </button>
      <button
        type="button"
        onClick={() => {
          cycleSortMode();
          setMenuOpen(false);
        }}
        className={[
          'rounded-lg font-bold border',
          inMenu ? 'w-full py-2.5 px-3 text-sm text-left' : 'px-3 py-1.5 text-xs',
          customOrder
            ? 'bg-cyan-400 text-slate-950 border-cyan-200'
            : groupSpecials
              ? 'bg-purple-600/90 text-white border-purple-300'
              : 'bg-emerald-900/80 text-emerald-100 border-emerald-700',
        ].join(' ')}
      >
        {customOrder ? '🔄 恢复自动理牌' : groupSpecials ? '✨ 理牌: 组牌' : '🔢 理牌: 点数'}
      </button>
      <button
        type="button"
        onClick={() => {
          setReorderMode((v) => !v);
          setMenuOpen(false);
        }}
        className={[
          'rounded-lg font-bold border',
          inMenu ? 'w-full py-2.5 px-3 text-sm text-left' : 'px-3 py-1.5 text-xs',
          reorderMode
            ? 'bg-cyan-500/90 text-slate-950 border-cyan-200'
            : 'bg-emerald-900/80 text-emerald-100 border-emerald-700',
        ].join(' ')}
      >
        {reorderMode ? '✋ 拖拽: 换位排序' : '👆 拖拽: 滑动多选'}
      </button>
      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          send({ type: 'TOGGLE_AUTOPLAY' });
        }}
        className={[
          'rounded-lg font-bold border',
          inMenu ? 'w-full py-2.5 px-3 text-sm text-left' : 'px-3 py-1.5 text-xs',
          me?.autoPlay
            ? 'bg-amber-400 text-emerald-950 border-amber-300'
            : 'bg-emerald-900/80 text-emerald-100 border-emerald-700',
        ].join(' ')}
      >
        {me?.autoPlay ? '🤖 取消托管' : '🤖 开启托管'}
      </button>
      {me?.isHost && players.length > 1 && (
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            setKickModalOpen(true);
          }}
          className={[
            'rounded-lg font-bold bg-amber-950/90 text-amber-200 border border-amber-700/80 hover:bg-amber-900',
            inMenu ? 'w-full py-2.5 px-3 text-sm text-left' : 'px-3 py-1.5 text-xs',
          ].join(' ')}
        >
          👢 踢出玩家
        </button>
      )}
      {me?.isHost &&
        (confirmEndGame ? (
          <div className={inMenu ? 'flex gap-2 w-full' : 'flex items-center gap-1'}>
            <button
              type="button"
              onClick={() => {
                setConfirmEndGame(false);
                setMenuOpen(false);
                send({ type: 'END_GAME' });
              }}
              className={[
                'rounded-lg font-black bg-rose-600 text-white border border-rose-300',
                inMenu ? 'flex-1 py-2.5 text-sm' : 'px-3 py-1.5 text-xs',
              ].join(' ')}
            >
              确认结束
            </button>
            <button
              type="button"
              onClick={() => setConfirmEndGame(false)}
              className={[
                'rounded-lg bg-slate-800 text-slate-200 border border-slate-600',
                inMenu ? 'px-4 py-2.5 text-sm' : 'px-2.5 py-1.5 text-xs',
              ].join(' ')}
            >
              取消
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmEndGame(true)}
            className={[
              'rounded-lg font-bold bg-rose-950/90 text-rose-200 border border-rose-700/80 hover:bg-rose-900',
              inMenu ? 'w-full py-2.5 px-3 text-sm text-left' : 'px-3 py-1.5 text-xs',
            ].join(' ')}
          >
            ⛔ 结束游戏
          </button>
        ))}
    </>
  );

  return (
    <div className="h-[100dvh] w-screen felt-bg table-oval relative overflow-hidden flex flex-col justify-between">
      {/* Top HUD bar (strictly single-row, never overlaps arena below) */}
      <header className="z-30 px-2.5 sm:px-3 py-1.5 flex items-center justify-between gap-2 bg-black/40 border-b border-emerald-800/70 shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <span className="font-extrabold text-amber-300 text-xs shrink-0">房 {snapshot.roomId}</span>
          {config.mode === 'TEAM' && teamProgress ? (
            <div className="flex items-center gap-1 sm:gap-1.5 truncate">
              <span className="px-2 py-0.5 rounded-full bg-amber-400 text-emerald-950 font-black text-[11px] shadow shrink-0">
                {teamProgress.gouHuiLaiTeam !== null ? '🔥勾回来 ' : ''}
                会儿 {formatRank(teamProgress.currentHuiRank)}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-rose-950/85 border border-rose-700/60 text-rose-200 text-[11px] font-bold shrink-0">
                红 {formatRank(teamProgress.levels[0])}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-sky-950/85 border border-sky-700/60 text-sky-200 text-[11px] font-bold shrink-0">
                蓝 {formatRank(teamProgress.levels[1])}
              </span>
            </div>
          ) : (
            <span className="text-emerald-200 text-xs font-semibold truncate">
              第 {snapshot.roundNumber} 场 · 单人
            </span>
          )}
        </div>

        {/* Wide desktop toolbar */}
        <div className="hidden lg:flex items-center gap-2 shrink-0">
          {snapshot.announcements.length > 0 && (
            <span className="text-xs text-emerald-200/80 max-w-[240px] truncate mr-1">
              {snapshot.announcements[snapshot.announcements.length - 1]}
            </span>
          )}
          {renderToolbarButtons(false)}
        </div>

        {/* Compact mobile / tablet toolbar (zero crowding, zero overlap!) */}
        <div className="flex lg:hidden items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={cycleSortMode}
            className={[
              'px-2.5 py-1.5 rounded-lg text-xs font-extrabold border',
              customOrder
                ? 'bg-cyan-400 text-slate-950 border-cyan-200'
                : groupSpecials
                  ? 'bg-purple-600/90 text-white border-purple-300'
                  : 'bg-emerald-900/80 text-emerald-100 border-emerald-700',
            ].join(' ')}
          >
            {customOrder ? '理牌↺' : groupSpecials ? '组牌' : '点数'}
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-emerald-800/90 text-white border border-emerald-500/70"
          >
            ⚙ 菜单
          </button>
        </div>
      </header>

      {/* Mobile dropdown menu */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="absolute top-12 right-3 w-52 bg-emerald-950 border border-emerald-600 rounded-2xl p-3 space-y-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderToolbarButtons(true)}
          </div>
        </div>
      )}

      {/* Main Arena (flex-1 min-h-0): holds all opponents (portrait diamond / landscape oval) + dedicated status strip + center scattered pile + dealing animation */}
      <div
        className={[
          'relative flex-1 min-h-0 flex flex-col items-center justify-center px-3',
          hasTopSeat ? (isMobileLandscape ? 'pt-[72px]' : isPortrait ? 'pt-[86px]' : 'pt-[90px]') : 'pt-2',
        ].join(' ')}
      >
        {/* Opponent seats positioned cleanly INSIDE arena (never colliding with header) */}
        {opponentEntries.map(({ player, anchor }) => (
          <div
            key={player.id}
            className={`absolute z-20 ${isPortrait ? PORTRAIT_ANCHOR_POS_CLASS[anchor] : ANCHOR_POS_CLASS[anchor]}`}
          >
            <OpponentBadge
              player={player}
              isTurn={phase === 'PLAYING' && currentTurnPlayerId === player.id && playSubPhase === 'TURN_NORMAL'}
              isLastActor={lastPlay?.playerId === player.id}
              isTeamMode={config.mode === 'TEAM'}
              remainSec={remainSec}
              compact={isPortrait || isMobileLandscape}
              revealedCards={getRevealedCards(player)}
              huiRank={huiRank}
              align={anchor.includes('left') ? 'left' : anchor.includes('right') ? 'right' : 'center'}
            />
          </div>
        ))}

        {/* Dedicated status / turn / intercept strip (always clear of top opponent seat & scattered pile) */}
        <div className="z-20 shrink-0 min-h-[28px] mb-1 flex flex-wrap items-center justify-center gap-1.5 pointer-events-none">
          {phase === 'PLAYING' && playSubPhase === 'INTERCEPT_WINDOW' && (
            <span className="px-3 py-1 rounded-full bg-amber-400/25 border border-amber-400 text-amber-200 text-xs font-extrabold shadow animate-pulse">
              ⚡ 抢岔窗口 {remainSec !== null ? `${remainSec}s` : ''}
            </span>
          )}
          {phase === 'PLAYING' && playSubPhase === 'INTERCEPT_CHAIN' && (
            <span className="px-3 py-1 rounded-full bg-rose-500/35 border border-rose-400 text-rose-100 text-xs font-extrabold shadow animate-pulse">
              🔥 点/岔连击中！{remainSec !== null ? `${remainSec}s` : ''}
            </span>
          )}
          {phase === 'PLAYING' && playSubPhase === 'TURN_NORMAL' && currentTurnPlayerId && (
            isMyNormalTurn ? (
              autoPassActive ? (
                <span className="px-3 py-1 rounded-full bg-rose-950/90 border border-rose-400 text-rose-100 text-xs font-extrabold shadow-[0_0_14px_rgba(244,63,94,0.45)] animate-pulse">
                  🚫 无牌可出（要不起）{remainSec !== null ? ` · ${remainSec}s 后自动跳过` : ''}
                </span>
              ) : (
                <span className="px-3 py-0.5 rounded-full bg-amber-400 text-emerald-950 border border-amber-200 text-xs font-black shadow-[0_0_14px_rgba(251,191,36,0.6)]">
                  ✨ 轮到你出牌{remainSec !== null ? ` · ${remainSec}s` : ''}
                </span>
              )
            ) : (
              <span className="px-3 py-0.5 rounded-full bg-black/55 border border-amber-400/50 text-amber-100 text-xs font-bold shadow">
                {nameOf(currentTurnPlayerId)} 思考中{remainSec !== null ? ` · ${remainSec}s` : ''}
              </span>
            )
          )}
        </div>

        {/* Scattered pile + Dealing animation (isolated stacking context so pile z-index never bleeds into HUD/opponents) */}
        <div className="relative isolate z-10 w-full flex-1 flex items-center justify-center min-h-[96px] pointer-events-none">
          {showDealing && (
            <div className="absolute inset-0 z-[70] flex items-center justify-center pointer-events-none">
              <div className="relative w-12 h-18 sm:w-16 sm:h-24">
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
                          animationDelay: `${i * 105}ms`,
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

          {!showDealing && tablePile.length === 0 && !lastPlay && (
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
                    zIndex: isActiveTop ? tablePile.length + 10 : idx + 1,
                    '--from-x': entry.fromX,
                    '--from-y': entry.fromY,
                    '--from-rot': `${entry.rot * 1.6}deg`,
                    '--to-x': `${entry.toX}px`,
                    '--to-y': `${entry.toY}px`,
                    '--to-rot': `${entry.rot}deg`,
                  } as React.CSSProperties
                }
                className={[
                  'absolute animate-card-fly flex flex-col items-center space-y-1 transition-[filter,opacity] duration-300',
                  isActiveTop
                    ? 'opacity-100 brightness-105 drop-shadow-[0_10px_20px_rgba(0,0,0,0.65)]'
                    : 'opacity-45 brightness-[0.55] saturate-[0.4]',
                  entrySpecial ? 'animate-bomb-pulse rounded-2xl' : '',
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

                <div className="flex items-center justify-center -space-x-4 sm:-space-x-5">
                  {entry.play.combo.cards.map((c, cIdx) => {
                    const tilt = entry.cardTilts[cIdx] ?? { rot: 0, dy: 0 };
                    return (
                      <CardView
                        key={c.id}
                        card={c}
                        huiRank={huiRank}
                        size={tableCardSize}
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

          {!showDealing && tablePile.length > 0 && !lastPlay && (
            <div className="z-[60] px-3 py-1 rounded-full bg-black/65 border border-amber-400/70 text-amber-200 text-xs font-bold shadow-lg">
              新一轮 · 自由领出
            </div>
          )}
        </div>
      </div>

      {/* Bottom player zone: generous thumb-friendly action buttons + adaptive 1/2/3-row hand + safe-area footer */}
      <div
        style={{
          paddingBottom: isMobileLandscape
            ? 'max(8px, env(safe-area-inset-bottom, 0px))'
            : 'max(20px, calc(env(safe-area-inset-bottom, 0px) + 12px))',
          paddingLeft: 'env(safe-area-inset-left, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
        className={[
          'z-20 flex flex-col items-center bg-gradient-to-t from-black/75 via-black/35 to-transparent shrink-0 transition-shadow duration-200',
          isMobileLandscape ? 'pt-0.5' : 'pt-1',
          isMyNormalTurn
            ? 'border-t-2 border-amber-400/85 shadow-[0_-8px_28px_rgba(251,191,36,0.22)]'
            : showInterceptActions
              ? 'border-t-2 border-rose-400/85 shadow-[0_-8px_24px_rgba(244,63,94,0.2)]'
              : '',
        ].join(' ')}
      >
        {/* Active self-turn / auto-pass highlight banner right above action bar */}
        {isMyNormalTurn && autoPassActive && (
          <div className="mb-1 px-3 py-1 rounded-full bg-rose-950/95 border border-rose-400 text-rose-100 text-xs font-extrabold shadow-[0_0_16px_rgba(244,63,94,0.45)] animate-pulse">
            🚫 无牌可出（要不起）{remainSec !== null ? ` · ${remainSec}s 后自动跳过` : ''}
          </div>
        )}
        {/* Action bar: Play / Pass / Hint / Intercept centered cleanly */}
        <div
          className={[
            'w-full max-w-xl px-4 flex items-center justify-center gap-2.5 sm:gap-3',
            isMobileLandscape ? 'mb-1.5 min-h-[40px]' : 'mb-2 min-h-[44px]',
          ].join(' ')}
        >
          {showInterceptActions ? (
            <>
              <button
                type="button"
                onClick={() => send({ type: 'SKIP_INTERCEPT', playSeq: lastPlay.playSeq })}
                className="min-h-[42px] px-6 py-1.5 rounded-full bg-slate-800/95 hover:bg-slate-700 active:scale-95 text-white font-extrabold text-sm sm:text-base shadow-lg border border-slate-500"
              >
                不出
              </button>
              <button
                type="button"
                disabled={interceptCdActive}
                onClick={() => {
                  if (interceptCdActive) return;
                  send({
                    type: 'INTERCEPT',
                    playSeq: lastPlay.playSeq,
                    cardIds: myIntercepts[0].map((c) => c.id),
                  });
                }}
                className="min-h-[42px] px-6 py-1.5 rounded-full bg-rose-500 hover:bg-rose-400 active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100 text-white font-black text-sm sm:text-base shadow-lg shadow-rose-950/60 border border-rose-300"
              >
                {interceptCdActive ? '⏳' : '⚡'} {lastPlay.combo.type === 'SINGLE' ? '岔！' : '点！'}
              </button>
            </>
          ) : isMyNormalTurn ? (
            <>
              <button
                type="button"
                disabled={!canPass}
                onClick={() => {
                  setSelectedIds([]);
                  send({ type: 'PASS' });
                }}
                className={[
                  'flex-1 max-w-[104px] rounded-full bg-slate-800/95 hover:bg-slate-700 border border-slate-500 disabled:opacity-35 text-white font-extrabold shadow-lg active:scale-95',
                  isMobileLandscape ? 'min-h-[38px] text-xs sm:text-sm' : 'min-h-[44px] text-sm sm:text-base',
                ].join(' ')}
              >
                不出
              </button>
              <button
                type="button"
                onClick={handleHint}
                className={[
                  'flex-1 max-w-[104px] rounded-full bg-sky-500 hover:bg-sky-400 text-white font-extrabold shadow-lg active:scale-95 border border-sky-300',
                  isMobileLandscape ? 'min-h-[38px] text-xs sm:text-sm' : 'min-h-[44px] text-sm sm:text-base',
                ].join(' ')}
              >
                提示
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={handlePlay}
                className={[
                  'flex-[1.2] max-w-[136px] rounded-full bg-amber-400 hover:bg-amber-300 disabled:opacity-35 text-emerald-950 font-black shadow-lg active:scale-95 border border-amber-200',
                  isMobileLandscape ? 'min-h-[38px] text-xs sm:text-sm' : 'min-h-[44px] text-sm sm:text-base',
                ].join(' ')}
              >
                出牌 {selectedIds.length > 0 ? `(${selectedIds.length})` : ''}
              </button>
            </>
          ) : null}
        </div>

        {/* Quick one-tap bomb & combo pills in portrait multi-row mode */}
        {useMultiRows && groupedHand.groups.length > 0 && (
          <div className="flex flex-wrap justify-center gap-1.5 px-3 mb-1">
            {groupedHand.groups.map((grp, gIdx) => {
              const grpIds = grp.cards.map((c) => c.id);
              const allSelected = grpIds.every((id) => selectedIds.includes(id));
              const isSuper = grp.kind === '33568' || grp.kind === '414';
              const isBomb = grp.kind === 'JOKER_BOMB' || grp.kind === 'BOMB' || grp.kind === 'TRIPLE_BOMB';
              return (
                <button
                  key={`${grp.kind}-${gIdx}`}
                  type="button"
                  onClick={() => toggleGroupSelect(grpIds)}
                  className={[
                    'px-2.5 py-0.5 rounded-full text-[11px] font-black border shadow active:scale-95',
                    allSelected
                      ? 'bg-amber-400 text-emerald-950 border-amber-200'
                      : isSuper
                        ? 'bg-purple-600/90 text-white border-purple-300'
                        : isBomb
                          ? 'bg-rose-600/90 text-white border-rose-300'
                          : 'bg-teal-600/90 text-white border-teal-300',
                  ].join(' ')}
                >
                  {grp.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Hand cards area */}
        <div className="w-full flex items-end justify-center px-2 gap-2.5">
          {/* Desktop / Tablet my avatar badge */}
          {me && !isPortrait && !isMobileLandscape && (
            <div
              className={[
                'hidden md:flex flex-col items-start gap-1 rounded-2xl px-3 py-2 shrink-0 mb-2 transition-all duration-200',
                isMyNormalTurn
                  ? 'bg-gradient-to-br from-amber-500/30 via-amber-400/15 to-emerald-950/90 border-2 border-amber-300 ring-2 ring-amber-400/60 shadow-[0_0_20px_rgba(251,191,36,0.5)]'
                  : 'bg-emerald-950/85 border border-emerald-700/80 shadow-lg',
              ].join(' ')}
            >
              <div className="flex items-center gap-2">
                <div
                  className={[
                    'w-10 h-10 rounded-full flex items-center justify-center font-black text-sm border-2',
                    config.mode === 'TEAM'
                      ? me.team === 0
                        ? 'bg-rose-900 border-rose-400 text-rose-100'
                        : 'bg-sky-900 border-sky-400 text-sky-100'
                      : 'bg-amber-900 border-amber-400 text-amber-100',
                    isMyNormalTurn ? 'ring-2 ring-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.8)]' : '',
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
              {isMyNormalTurn && (
                <span
                  className={[
                    'w-full text-center px-2 py-0.5 rounded-full text-[10px] font-black',
                    autoPassActive
                      ? 'bg-rose-500 text-white animate-pulse'
                      : 'bg-amber-400 text-emerald-950 shadow-[0_0_10px_rgba(251,191,36,0.6)]',
                  ].join(' ')}
                >
                  {autoPassActive
                    ? `无牌可出${remainSec !== null ? ` · ${remainSec}s` : ''}`
                    : `✨ 轮到你出牌${remainSec !== null ? ` · ${remainSec}s` : ''}`}
                </span>
              )}
            </div>
          )}

          {useMultiRows ? (
            <div
              className={[
                'w-full flex flex-col items-center pb-1',
                portraitRowCount >= 3 ? 'gap-1 pt-2' : 'gap-2 pt-3',
              ].join(' ')}
            >
              {handRows.map((row, rIdx) => (
                <div key={rIdx}>{renderCardRow(row)}</div>
              ))}
            </div>
          ) : (
            <div
              className={[
                'flex-1 flex justify-center overflow-x-auto px-2 pb-1',
                isMobileLandscape ? 'pt-4' : 'pt-6',
              ].join(' ')}
            >
              {!customOrderedHand && groupSpecials && groupedHand.groups.length > 0 ? (
                <div className="flex items-end gap-2.5">
                  {groupedHand.groups.map((grp, gIdx) => {
                    const grpIds = grp.cards.map((c) => c.id);
                    const allSelected = grpIds.every((id) => selectedIds.includes(id));
                    const isSuper = grp.kind === '33568' || grp.kind === '414';
                    const isBomb = grp.kind === 'JOKER_BOMB' || grp.kind === 'BOMB' || grp.kind === 'TRIPLE_BOMB';
                    return (
                      <div key={`${grp.kind}-${gIdx}`} className="relative flex items-end">
                        <button
                          type="button"
                          onClick={() => toggleGroupSelect(grpIds)}
                          className={[
                            'absolute -top-5 left-1/2 -translate-x-1/2 z-30 whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-black shadow border transition',
                            allSelected
                              ? 'bg-amber-400 text-emerald-950 border-amber-200'
                              : isSuper
                                ? 'bg-purple-600/90 text-white border-purple-300'
                                : isBomb
                                  ? 'bg-rose-600/90 text-white border-rose-300'
                                  : 'bg-teal-600/90 text-white border-teal-300',
                          ].join(' ')}
                        >
                          {grp.label}
                        </button>
                        <div
                          className={[
                            'flex items-end rounded-xl ring-2 p-0.5',
                            isSuper
                              ? 'ring-purple-400/60 bg-purple-950/30'
                              : isBomb
                                ? 'ring-rose-400/60 bg-rose-950/30'
                                : 'ring-teal-400/60 bg-teal-950/30',
                          ].join(' ')}
                        >
                          {grp.cards.map((card, idx) => (
                            <CardView
                              key={card.id}
                              card={card}
                              huiRank={huiRank}
                              size={handCardSize}
                              selected={selectedIds.includes(card.id)}
                              swipePreview={swipePreviewIds.includes(card.id)}
                              dragging={draggingCardId === card.id}
                              onClick={() => toggleSelect(card.id)}
                              onPointerDown={(e) => startCardDrag(card.id, e)}
                              style={
                                idx === 0
                                  ? undefined
                                  : { marginLeft: `${Math.max(getOverlapPx(myHand.length), -30)}px` }
                              }
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}

                  {groupedHand.rest.length > 0 && renderCardRow(groupedHand.rest)}
                </div>
              ) : (
                renderCardRow(flatDisplayCards)
              )}
            </div>
          )}
        </div>

        {/* Compact portrait self info footer with generous horizontal & bottom safe inset */}
        {isPortrait && me && (
          <div className="w-full px-4 pt-1.5">
            <div
              className={[
                'w-full px-3 py-1 rounded-xl flex items-center justify-between gap-2 text-xs font-medium transition-all duration-200',
                isMyNormalTurn
                  ? 'bg-amber-500/20 border border-amber-400/85 text-amber-100 shadow-[0_0_16px_rgba(251,191,36,0.3)]'
                  : 'text-emerald-100/95',
              ].join(' ')}
            >
              <span className="truncate">
                {me.seat + 1}号 {me.name} ·{' '}
                <strong className={me.team === 0 ? 'text-rose-300' : 'text-sky-300'}>
                  {config.mode === 'TEAM' ? (me.team === 0 ? '红队' : '蓝队') : `${me.soloScore}分`}
                </strong>
              </span>
              {isMyNormalTurn ? (
                <span
                  className={[
                    'shrink-0 px-2 py-0.5 rounded-full text-[11px] font-black',
                    autoPassActive
                      ? 'bg-rose-500 text-white animate-pulse'
                      : 'bg-amber-400 text-emerald-950 shadow',
                  ].join(' ')}
                >
                  {autoPassActive
                    ? `无牌可出${remainSec !== null ? ` · ${remainSec}s` : ''}`
                    : `✨ 轮到你出牌${remainSec !== null ? ` · ${remainSec}s` : ''}`}
                </span>
              ) : (
                <span className="shrink-0 text-emerald-200">
                  手牌 {myHand.length} 张 · {reorderMode ? '拖拽换位' : '滑动多选'}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Overlays (wait for dealing animation to finish before showing tribute/negotiate modals) */}
      {!showDealing && <TributeModal snapshot={snapshot} send={send} />}
      {!showDealing && <NegotiateModal snapshot={snapshot} send={send} />}
      <HistoryModal snapshot={snapshot} open={historyOpen} onClose={() => setHistoryOpen(false)} />

      {/* Host kick player modal (available at any time during game) */}
      {kickModalOpen && me?.isHost && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setKickModalOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-emerald-950 border border-amber-500/70 rounded-2xl p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-amber-300">👢 踢出玩家</h3>
              <button
                type="button"
                onClick={() => setKickModalOpen(false)}
                className="text-emerald-300 hover:text-white text-sm px-2 py-0.5 rounded"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-emerald-200/80">
              对局进行中踢人会结束当前牌局，并让剩余玩家返回房间准备页。
            </p>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {players
                .filter((p) => p.id !== myPlayerId)
                .map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-black/30 border border-emerald-800 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">
                        {p.seat + 1}号 {p.name}
                      </div>
                      <div className="text-[11px] text-emerald-300/80">
                        {config.mode === 'TEAM' ? (p.team === 0 ? '红队' : '蓝队') : '单人'} ·{' '}
                        {p.isBot ? 'AI' : p.connected ? '在线' : '已断线'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setKickModalOpen(false);
                        send({ type: 'KICK_PLAYER', targetPlayerId: p.id });
                      }}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 active:scale-95 text-white text-xs font-extrabold border border-rose-400"
                    >
                      踢出
                    </button>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Floating re-open settlement pill when minimized */}
      {isSettlementPhase && lastRoundSummary && summaryMinimized && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-3 py-2 rounded-full bg-emerald-950/95 border-2 border-amber-400 shadow-[0_8px_28px_rgba(0,0,0,0.7)] backdrop-blur-md">
          <button
            type="button"
            onClick={() => setSummaryMinimized(false)}
            className="px-4 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 active:scale-95 text-emerald-950 font-black text-xs sm:text-sm shadow"
          >
            📊 展开结算
          </button>
          {me?.isHost && (
            <button
              type="button"
              onClick={() => send({ type: phase === 'MATCH_END' ? 'START_GAME' : 'NEXT_ROUND' })}
              className="px-3.5 py-1.5 rounded-full bg-emerald-700 hover:bg-emerald-600 active:scale-95 text-white border border-emerald-400 font-extrabold text-xs sm:text-sm shadow"
            >
              {phase === 'MATCH_END' ? '再来一局' : '开始下一场'}
            </button>
          )}
        </div>
      )}

      {/* Round / Match end modal */}
      {isSettlementPhase && lastRoundSummary && !summaryMinimized && (
        <div
          className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSummaryMinimized(true)}
        >
          <div
            className="w-full max-w-md max-h-[88dvh] overflow-y-auto bg-emerald-950 border border-amber-400 rounded-2xl p-5 space-y-4 shadow-2xl text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-lg font-extrabold text-amber-300 text-left">
                {phase === 'MATCH_END' ? '🎉 整局结束' : `第 ${lastRoundSummary.roundNumber} 场结算`}
              </div>
              <button
                type="button"
                onClick={() => setSummaryMinimized(true)}
                className="shrink-0 px-2.5 py-1 rounded-full bg-emerald-900/90 hover:bg-emerald-800 border border-emerald-600 text-emerald-100 text-xs font-bold active:scale-95"
              >
                ✕ 收起看牌桌
              </button>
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

            {unfinishedHands.length > 0 && (
              <div className="bg-black/35 border border-emerald-800/80 rounded-xl p-3 space-y-2.5 text-left">
                <div className="text-xs font-extrabold text-amber-300">🃏 未出完手牌亮牌</div>
                <div className="space-y-2.5">
                  {unfinishedHands.map(({ player, cards }) => (
                    <div key={player.id} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-white">
                          {player.seat + 1}号 {player.name}
                          {player.id === myPlayerId ? '（我）' : ''}
                        </span>
                        <span className="text-amber-300 font-bold">剩 {cards.length} 张</span>
                      </div>
                      <div className="flex flex-wrap gap-y-1 pl-2.5">
                        {cards.map((c) => (
                          <div key={c.id} className="-ml-2.5 pointer-events-none">
                            <CardView card={c} huiRank={huiRank} size="table-sm" />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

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
