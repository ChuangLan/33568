import { ClientMessage, getMaxSingleCards, RoomSnapshot } from '@poker33568/shared';
import { useEffect, useState } from 'react';
import { CardView } from './CardView';

interface TributeModalProps {
  snapshot: RoomSnapshot;
  send: (msg: ClientMessage) => void;
}

export function TributeModal({ snapshot, send }: TributeModalProps) {
  const { phase, tribute, myPlayerId, myHand, players, teamProgress, roundNumber } = snapshot;
  const [minimized, setMinimized] = useState(false);

  const isTributePhase =
    Boolean(tribute) &&
    (phase === 'TRIBUTE_GIVE' ||
      phase === 'TRIBUTE_PICK' ||
      phase === 'TRIBUTE_RETURN' ||
      phase === 'TRIBUTE_RETURN_PICK');

  // Only reopen automatically when entering a new tribute phase or round, never on regular snapshot ticks
  useEffect(() => {
    setMinimized(false);
  }, [isTributePhase, phase, roundNumber]);

  // Allow Escape key to minimize the open tribute dialog
  useEffect(() => {
    if (!isTributePhase || minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMinimized(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isTributePhase, minimized]);

  if (!tribute || !isTributePhase) {
    return null;
  }

  const huiRank = teamProgress?.currentHuiRank ?? null;
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? '玩家';

  const isMyGive =
    phase === 'TRIBUTE_GIVE' &&
    tribute.givers.includes(myPlayerId) &&
    !tribute.tributePool.some((e) => e.fromPlayerId === myPlayerId);

  const isMyPick = phase === 'TRIBUTE_PICK' && tribute.currentActorId === myPlayerId;

  const isMyReturn =
    phase === 'TRIBUTE_RETURN' &&
    tribute.receivers.includes(myPlayerId) &&
    !tribute.returnPool.some((e) => e.fromPlayerId === myPlayerId);

  const isMyReturnPick = phase === 'TRIBUTE_RETURN_PICK' && tribute.currentActorId === myPlayerId;

  const needsMyAction = isMyGive || isMyPick || isMyReturn || isMyReturnPick;
  const maxSingles = isMyGive ? getMaxSingleCards(myHand, huiRank) : [];

  const phaseTitle =
    phase === 'TRIBUTE_GIVE'
      ? '上贡阶段'
      : phase === 'TRIBUTE_PICK'
        ? '大贡队取贡'
        : phase === 'TRIBUTE_RETURN'
          ? '还贡阶段'
          : '上贡方取还贡';

  const pillLabel =
    phase === 'TRIBUTE_GIVE'
      ? isMyGive
        ? '🎁 展开上贡弹窗（请操作）'
        : '🎁 展开上贡弹窗（等待中）'
      : phase === 'TRIBUTE_PICK'
        ? isMyPick
          ? '🎁 展开取贡弹窗（请操作）'
          : '🎁 展开取贡弹窗（等待中）'
        : phase === 'TRIBUTE_RETURN'
          ? isMyReturn
            ? '🎁 展开还贡弹窗（请操作）'
            : '🎁 展开还贡弹窗（等待中）'
          : isMyReturnPick
            ? '🎁 展开取还贡弹窗（请操作）'
            : '🎁 展开取还贡弹窗（等待中）';

  if (minimized) {
    return (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        className={[
          'fixed top-14 left-1/2 -translate-x-1/2 z-30 whitespace-nowrap max-w-[92vw] truncate',
          'px-4 py-2 rounded-full border text-xs sm:text-sm font-extrabold active:scale-95 transition shadow-xl',
          needsMyAction
            ? 'bg-amber-400 hover:bg-amber-300 text-emerald-950 border-amber-200 animate-pulse'
            : 'bg-emerald-950/95 hover:bg-emerald-900 text-amber-200 border-amber-400/70',
        ].join(' ')}
      >
        {pillLabel}
      </button>
    );
  }

  return (
    <div
      className="fixed inset-0 z-30 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setMinimized(true)}
    >
      <div
        className="w-full max-w-sm max-h-[85dvh] overflow-y-auto bg-emerald-950 border border-amber-400/50 rounded-2xl p-4 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-base font-extrabold text-amber-300">{phaseTitle}</div>
            <p className="text-xs text-emerald-200/80 mt-1">
              {isMyGive && '请点击交出你手中最大的单张'}
              {isMyPick && '请从贡牌池中挑选一张'}
              {isMyReturn && '请从手牌中选择任意一张还贡'}
              {isMyReturnPick && '轮到你从还贡池中挑选一张'}
              {!needsMyAction && '等待相关玩家操作…'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMinimized(true)}
            className="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-900/90 hover:bg-emerald-800 active:scale-95 border border-emerald-600/80 text-emerald-100 text-xs font-bold transition"
            title="收起弹窗查看手牌与桌面"
          >
            ✕ 收起查看手牌
          </button>
        </div>

        {/* Public pool display */}
        {(phase === 'TRIBUTE_PICK' || phase === 'TRIBUTE_GIVE') && tribute.tributePool.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs text-emerald-300">公共贡牌池（全员可见）</div>
            <div className="flex flex-wrap gap-2 justify-center bg-black/25 rounded-xl p-3">
              {tribute.tributePool.map((entry) => (
                <div key={entry.card.id} className="flex flex-col items-center gap-1">
                  <CardView
                    card={entry.card}
                    huiRank={huiRank}
                    compact
                    onClick={
                      isMyPick && !entry.pickedByPlayerId
                        ? () => send({ type: 'TRIBUTE_PICK', cardId: entry.card.id })
                        : undefined
                    }
                  />
                  <span className="text-[10px] text-emerald-300">
                    {entry.pickedByPlayerId ? `已归 ${nameOf(entry.pickedByPlayerId)}` : `来自 ${nameOf(entry.fromPlayerId)}`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {(phase === 'TRIBUTE_RETURN' || phase === 'TRIBUTE_RETURN_PICK') && tribute.returnPool.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs text-emerald-300">公共还贡池（全员可见）</div>
            <div className="flex flex-wrap gap-2 justify-center bg-black/25 rounded-xl p-3">
              {tribute.returnPool.map((entry) => (
                <div key={entry.card.id} className="flex flex-col items-center gap-1">
                  <CardView
                    card={entry.card}
                    huiRank={huiRank}
                    compact
                    onClick={
                      isMyReturnPick && !entry.pickedByPlayerId
                        ? () => send({ type: 'TRIBUTE_RETURN_PICK', cardId: entry.card.id })
                        : undefined
                    }
                  />
                  <span className="text-[10px] text-emerald-300">
                    {entry.pickedByPlayerId ? `已归 ${nameOf(entry.pickedByPlayerId)}` : `来自 ${nameOf(entry.fromPlayerId)}`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* My selectable cards for GIVE */}
        {isMyGive && (
          <div className="space-y-1.5">
            <div className="text-xs text-amber-200">点击要上贡的牌：</div>
            <div className="flex flex-wrap gap-2 justify-center">
              {maxSingles.map((c) => (
                <CardView
                  key={c.id}
                  card={c}
                  huiRank={huiRank}
                  onClick={() => send({ type: 'TRIBUTE_GIVE', cardId: c.id })}
                />
              ))}
            </div>
          </div>
        )}

        {/* My selectable cards for RETURN */}
        {isMyReturn && (
          <div className="space-y-1.5">
            <div className="text-xs text-amber-200">点击任意一张手牌还贡：</div>
            <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto justify-center p-1">
              {myHand.map((c) => (
                <CardView
                  key={c.id}
                  card={c}
                  huiRank={huiRank}
                  compact
                  onClick={() => send({ type: 'TRIBUTE_RETURN', cardId: c.id })}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
