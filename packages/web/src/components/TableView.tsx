import {
  ClientMessage,
  findHints,
  findPlayableIntercepts,
  formatRank,
  RoomSnapshot,
} from '@poker33568/shared';
import { useEffect, useMemo, useState } from 'react';
import { CardView } from './CardView';
import { NegotiateModal } from './NegotiateModal';
import { TributeModal } from './TributeModal';

interface TableViewProps {
  snapshot: RoomSnapshot;
  send: (msg: ClientMessage) => void;
}

export function TableView({ snapshot, send }: TableViewProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [hintIndex, setHintIndex] = useState(0);
  const [now, setNow] = useState(Date.now());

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

  // Reset selection when my hand shrinks
  useEffect(() => {
    const validSet = new Set(myHand.map((c) => c.id));
    setSelectedIds((prev) => prev.filter((id) => validSet.has(id)));
    setHintIndex(0);
  }, [myHand]);

  // Countdown ticker
  useEffect(() => {
    if (!deadlineAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [deadlineAt]);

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
    return findPlayableIntercepts(myHand, lastPlay.combo);
  }, [phase, lastPlay, interceptClosed, myPlayerId, myHand]);

  const canExtend =
    config.enableExtend &&
    myIntercepts.length > 0 &&
    (me?.extendRemaining ?? 0) > 0 &&
    lastPlay !== null;

  // Arrange opponents clockwise starting after my seat
  const opponents = useMemo(() => {
    const myIdx = players.findIndex((p) => p.id === myPlayerId);
    if (myIdx === -1) return players;
    const ordered = [];
    for (let i = 1; i < players.length; i++) {
      ordered.push(players[(myIdx + i) % players.length]);
    }
    return ordered;
  }, [players, myPlayerId]);

  const toggleSelect = (id: string) => {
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

  return (
    <div className="h-full w-full felt-bg flex flex-col justify-between overflow-hidden relative">
      {/* Top status bar */}
      <div className="px-3 pt-2 pb-1.5 flex items-center justify-between bg-black/30 border-b border-emerald-800/60 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-bold text-amber-300 shrink-0">房 {snapshot.roomId}</span>
          {config.mode === 'TEAM' && teamProgress ? (
            <div className="flex items-center gap-1.5 truncate">
              <span className="px-2 py-0.5 rounded-full bg-amber-400 text-emerald-950 font-extrabold text-[11px]">
                {teamProgress.gouHuiLaiTeam !== null ? '🔥勾回来 ' : ''}
                会儿 {formatRank(teamProgress.currentHuiRank)}
              </span>
              <span className="text-[11px] text-sky-300">奇:{formatRank(teamProgress.levels[0])}</span>
              <span className="text-[11px] text-rose-300">偶:{formatRank(teamProgress.levels[1])}</span>
            </div>
          ) : (
            <span className="text-emerald-200">第 {snapshot.roundNumber} 场 · 单人</span>
          )}
        </div>

        <button
          type="button"
          onClick={() => send({ type: 'TOGGLE_AUTOPLAY' })}
          className={[
            'px-2.5 py-1 rounded-lg text-[11px] font-semibold border shrink-0',
            me?.autoPlay
              ? 'bg-amber-400 text-emerald-950 border-amber-300'
              : 'bg-emerald-900/70 text-emerald-200 border-emerald-700',
          ].join(' ')}
        >
          {me?.autoPlay ? '取消托管' : '托管'}
        </button>
      </div>

      {/* Opponents grid (compact for portrait mobile) */}
      <div className="px-2.5 pt-2 grid grid-cols-3 gap-1.5">
        {opponents.map((p) => {
          const isTurn = currentTurnPlayerId === p.id && playSubPhase === 'TURN_NORMAL';
          return (
            <div
              key={p.id}
              className={[
                'rounded-xl px-2 py-1.5 border text-xs transition',
                isTurn
                  ? 'bg-amber-400/20 border-amber-400 shadow-lg'
                  : 'bg-emerald-950/65 border-emerald-800/80',
              ].join(' ')}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold truncate text-[11px]">
                  {p.seat + 1}号 {p.name}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-black/40 text-amber-300 font-extrabold text-[11px] shrink-0">
                  {p.handCount}
                </span>
              </div>
              <div className="flex items-center justify-between mt-0.5 text-[10px]">
                <span className={p.team === 0 ? 'text-sky-300' : 'text-rose-300'}>
                  {config.mode === 'TEAM' ? (p.team === 0 ? '奇数队' : '偶数队') : `${p.soloScore}分`}
                </span>
                <span className="text-emerald-300 font-semibold">
                  {p.finishedOrder ? `第${p.finishedOrder}名` : p.lastAction || (p.autoPlay ? '托管' : '')}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Center play area */}
      <div className="flex-1 flex flex-col items-center justify-center px-3 py-2 space-y-2 min-h-0">
        {/* Live status / countdown banner */}
        <div className="flex items-center gap-2 text-xs">
          {playSubPhase === 'INTERCEPT_WINDOW' && (
            <span className="px-3 py-1 rounded-full bg-amber-400/25 border border-amber-400 text-amber-200 font-bold animate-pulse">
              ⚡ 抢点/岔窗口 {remainSec !== null ? `${remainSec}s` : ''}
            </span>
          )}
          {playSubPhase === 'INTERCEPT_CHAIN' && (
            <span className="px-3 py-1 rounded-full bg-rose-500/30 border border-rose-400 text-rose-100 font-bold animate-pulse">
              🔥 点/岔连击中！{remainSec !== null ? `${remainSec}s` : ''}
            </span>
          )}
          {playSubPhase === 'TURN_NORMAL' && currentTurnPlayerId && (
            <span className="px-3 py-1 rounded-full bg-black/35 border border-emerald-700 text-emerald-100 font-semibold">
              {currentTurnPlayerId === myPlayerId
                ? '轮到你出牌'
                : `等待 ${nameOf(currentTurnPlayerId)} 出牌`}
              {remainSec !== null ? ` · ${remainSec}s` : ''}
            </span>
          )}
        </div>

        {extendNotice && (
          <div className="text-xs text-amber-300 font-bold bg-amber-950/80 border border-amber-500/50 px-3 py-1 rounded-full">
            ⏱ 有人正在思考是否点/岔…
          </div>
        )}

        {/* Last played cards */}
        {lastPlay ? (
          <div className="flex flex-col items-center space-y-1.5">
            <div className="text-[11px] text-emerald-200">
              {nameOf(lastPlay.playerId)}
              {lastPlay.interceptKind ? ` · ${lastPlay.interceptKind === 'CHA' ? '岔！' : '点！'}` : ' 打出'}
            </div>
            <div className="flex flex-wrap justify-center -space-x-3">
              {lastPlay.combo.cards.map((c) => (
                <CardView key={c.id} card={c} huiRank={huiRank} compact />
              ))}
            </div>
          </div>
        ) : (
          <div className="text-xs text-emerald-300/70">自由领出阶段</div>
        )}

        {/* Latest announcement */}
        {snapshot.announcements.length > 0 && (
          <div className="text-[11px] text-emerald-300/80 text-center line-clamp-1 max-w-xs">
            {snapshot.announcements[snapshot.announcements.length - 1]}
          </div>
        )}
      </div>

      {/* Intercept (点/岔) floating bar right above thumb zone */}
      {myIntercepts.length > 0 && lastPlay && (
        <div className="px-3 pb-2 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() =>
              send({
                type: 'INTERCEPT',
                playSeq: lastPlay.playSeq,
                cardIds: myIntercepts[0].map((c) => c.id),
              })
            }
            className="px-5 py-2 rounded-full bg-rose-500 hover:bg-rose-400 active:scale-95 text-white font-extrabold text-sm shadow-lg shadow-rose-900/50"
          >
            ⚡ {lastPlay.combo.type === 'SINGLE' ? '岔！' : '点！'}
          </button>
          {canExtend && (
            <button
              type="button"
              onClick={() => send({ type: 'EXTEND_INTERCEPT', playSeq: lastPlay.playSeq })}
              className="px-4 py-2 rounded-full bg-amber-400/90 hover:bg-amber-300 active:scale-95 text-emerald-950 font-bold text-xs shadow-lg"
            >
              ⏱ 延长{config.extendSec}s ({me?.extendRemaining})
            </button>
          )}
        </div>
      )}

      {/* Bottom thumb action buttons */}
      <div className="px-3 pb-2 flex items-center justify-center gap-2.5">
        <button
          type="button"
          disabled={!canPass}
          onClick={() => {
            setSelectedIds([]);
            send({ type: 'PASS' });
          }}
          className="flex-1 max-w-[100px] py-2.5 rounded-xl bg-emerald-900/90 border border-emerald-700 disabled:opacity-35 text-emerald-100 font-bold text-sm active:scale-95"
        >
          不出
        </button>
        <button
          type="button"
          disabled={!isMyNormalTurn}
          onClick={handleHint}
          className="flex-1 max-w-[100px] py-2.5 rounded-xl bg-sky-600/90 disabled:opacity-35 text-white font-bold text-sm active:scale-95"
        >
          提示
        </button>
        <button
          type="button"
          disabled={!isMyNormalTurn || selectedIds.length === 0}
          onClick={handlePlay}
          className="flex-1 max-w-[130px] py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-35 text-emerald-950 font-extrabold text-sm shadow-lg active:scale-95"
        >
          出牌 ({selectedIds.length})
        </button>
      </div>

      {/* My hand area (portrait-friendly wrapping rows) */}
      <div className="bg-black/35 border-t border-emerald-800/70 px-2 pt-4 pb-5">
        <div className="flex items-center justify-between text-[11px] text-emerald-300 px-1 mb-2">
          <span>
            {me ? `${me.seat + 1}号 ${me.name}` : ''} ·{' '}
            {config.mode === 'TEAM' ? (me?.team === 0 ? '奇数队' : '偶数队') : `${me?.soloScore ?? 0}分`}
          </span>
          <span>手牌 {myHand.length} 张</span>
        </div>

        <div className="flex flex-wrap justify-center gap-y-2 -space-x-4 px-2">
          {myHand.map((card) => (
            <CardView
              key={card.id}
              card={card}
              huiRank={huiRank}
              selected={selectedIds.includes(card.id)}
              onClick={() => toggleSelect(card.id)}
            />
          ))}
        </div>
      </div>

      {/* Overlays */}
      <TributeModal snapshot={snapshot} send={send} />
      <NegotiateModal snapshot={snapshot} send={send} />

      {/* Round / Match end modal */}
      {(phase === 'ROUND_END' || phase === 'MATCH_END') && lastRoundSummary && (
        <div className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-emerald-950 border border-amber-400 rounded-2xl p-5 space-y-4 shadow-2xl text-center">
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

            {me?.isHost ? (
              <button
                type="button"
                onClick={() => send({ type: phase === 'MATCH_END' ? 'START_GAME' : 'NEXT_ROUND' })}
                className="w-full py-3 rounded-xl bg-amber-400 text-emerald-950 font-extrabold text-sm"
              >
                {phase === 'MATCH_END' ? '再来一局' : '开始下一场'}
              </button>
            ) : (
              <div className="text-xs text-emerald-300">等待房主开启下一场…</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
