import { ClientMessage, getMaxSingleCards, RoomSnapshot } from '@poker33568/shared';
import { CardView } from './CardView';

interface TributeModalProps {
  snapshot: RoomSnapshot;
  send: (msg: ClientMessage) => void;
}

export function TributeModal({ snapshot, send }: TributeModalProps) {
  const { phase, tribute, myPlayerId, myHand, players, teamProgress } = snapshot;
  if (!tribute) return null;
  if (
    phase !== 'TRIBUTE_GIVE' &&
    phase !== 'TRIBUTE_PICK' &&
    phase !== 'TRIBUTE_RETURN' &&
    phase !== 'TRIBUTE_RETURN_PICK'
  ) {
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

  const maxSingles = isMyGive ? getMaxSingleCards(myHand, huiRank) : [];

  return (
    <div className="fixed inset-0 z-30 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-emerald-950 border border-amber-400/50 rounded-2xl p-4 space-y-4 shadow-2xl">
        <div className="text-center">
          <div className="text-base font-extrabold text-amber-300">
            {phase === 'TRIBUTE_GIVE' && '上贡阶段'}
            {phase === 'TRIBUTE_PICK' && '大贡队取贡'}
            {phase === 'TRIBUTE_RETURN' && '还贡阶段'}
            {phase === 'TRIBUTE_RETURN_PICK' && '上贡方取还贡'}
          </div>
          <p className="text-xs text-emerald-200/80 mt-1">
            {isMyGive && '请点击交出你手中最大的单张'}
            {isMyPick && '请从贡牌池中挑选一张'}
            {isMyReturn && '请从手牌中选择任意一张还贡'}
            {isMyReturnPick && '轮到你从还贡池中挑选一张'}
            {!isMyGive && !isMyPick && !isMyReturn && !isMyReturnPick && '等待相关玩家操作…'}
          </p>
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
