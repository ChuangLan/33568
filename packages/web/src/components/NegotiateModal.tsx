import { ClientMessage, RoomSnapshot } from '@poker33568/shared';
import { useEffect, useState } from 'react';

interface NegotiateModalProps {
  snapshot: RoomSnapshot;
  send: (msg: ClientMessage) => void;
}

const QUICK_PHRASES = ['我牌顺，我来出！', '我牌有点散，你先出吧', '都行，听你的'];

export function NegotiateModal({ snapshot, send }: NegotiateModalProps) {
  const { phase, negotiate, myPlayerId, players, roundNumber } = snapshot;
  const [chatText, setChatText] = useState('');
  const [now, setNow] = useState(Date.now());
  const [minimized, setMinimized] = useState(false);

  const isNegotiatePhase = phase === 'NEGOTIATE_LEAD' && Boolean(negotiate);

  // Reset minimized only when entering a new NEGOTIATE_LEAD phase/round, not on every snapshot tick
  useEffect(() => {
    setMinimized(false);
  }, [isNegotiatePhase, roundNumber]);

  useEffect(() => {
    if (!isNegotiatePhase) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [isNegotiatePhase]);

  // Allow Escape key to minimize the open negotiate dialog
  useEffect(() => {
    if (!isNegotiatePhase || minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMinimized(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isNegotiatePhase, minimized]);

  if (!isNegotiatePhase || !negotiate) return null;

  const isEligible = negotiate.eligiblePlayerIds.includes(myPlayerId);
  const needsMyAction = isEligible && !negotiate.stances?.[myPlayerId];
  const remainSec = Math.max(0, Math.ceil((negotiate.deadlineAt - now) / 1000));
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? '玩家';

  const stanceLabel = (s?: string) => {
    if (s === 'WANT_LEAD') return '🙋 我来出';
    if (s === 'YIELD') return '🤝 让队友出';
    return '思考中…';
  };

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
        💬 展开商量先手（{remainSec}s）
      </button>
    );
  }

  return (
    <div
      className="fixed inset-0 z-30 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setMinimized(true)}
    >
      <div
        className="w-full max-w-sm max-h-[85dvh] overflow-y-auto bg-emerald-950 border border-amber-400/60 rounded-2xl p-4 space-y-3 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-base font-extrabold text-amber-300 truncate">商量由谁先出牌</h3>
            <span className="shrink-0 px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 text-xs font-bold">
              {remainSec}s
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMinimized(true)}
            className="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-900/90 hover:bg-emerald-800 active:scale-95 border border-emerald-600/80 text-emerald-100 text-xs font-bold transition"
            title="收起弹窗查看牌局与手牌"
          >
            ✕ 收起查看牌局
          </button>
        </div>

        {!isEligible ? (
          <div className="py-6 text-center text-sm text-emerald-200">
            上贡方正在队内商量由谁先出牌，请稍候…
          </div>
        ) : (
          <>
            <div className="space-y-2">
              {negotiate.eligiblePlayerIds.map((id) => (
                <div
                  key={id}
                  className="flex items-center justify-between bg-emerald-900/60 border border-emerald-700 rounded-xl px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-bold text-white">{nameOf(id)}</span>
                    {id === myPlayerId && <span className="ml-1 text-amber-300">(你)</span>}
                    <div className="text-emerald-300 mt-0.5">{stanceLabel(negotiate.stances?.[id])}</div>
                  </div>
                  {id !== myPlayerId && (
                    <button
                      type="button"
                      onClick={() => send({ type: 'NEGOTIATE_RECOMMEND', targetPlayerId: id })}
                      className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold"
                    >
                      推荐 TA 出
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => send({ type: 'NEGOTIATE_STANCE', stance: 'WANT_LEAD' })}
                className={[
                  'py-2.5 rounded-xl font-bold text-sm border',
                  negotiate.stances?.[myPlayerId] === 'WANT_LEAD'
                    ? 'bg-amber-400 text-emerald-950 border-amber-300'
                    : 'bg-emerald-900 text-amber-200 border-amber-400/40',
                ].join(' ')}
              >
                🙋 我来出
              </button>
              <button
                type="button"
                onClick={() => send({ type: 'NEGOTIATE_STANCE', stance: 'YIELD' })}
                className={[
                  'py-2.5 rounded-xl font-bold text-sm border',
                  negotiate.stances?.[myPlayerId] === 'YIELD'
                    ? 'bg-emerald-500 text-emerald-950 border-emerald-400'
                    : 'bg-emerald-900 text-emerald-200 border-emerald-700',
                ].join(' ')}
              >
                🤝 让队友出
              </button>
            </div>

            {/* Quick phrases */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PHRASES.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => send({ type: 'NEGOTIATE_CHAT', text: p })}
                  className="px-2.5 py-1 rounded-full bg-emerald-900/80 border border-emerald-700 text-[11px] text-emerald-200 hover:bg-emerald-800"
                >
                  {p}
                </button>
              ))}
            </div>

            {/* Private team chat log */}
            {negotiate.messages && negotiate.messages.length > 0 && (
              <div className="max-h-24 overflow-y-auto bg-black/30 rounded-xl p-2 space-y-1 text-xs">
                {negotiate.messages.map((m, idx) => (
                  <div key={idx}>
                    <span className="text-amber-300 font-semibold">{nameOf(m.playerId)}：</span>
                    <span className="text-emerald-100">{m.text}</span>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!chatText.trim()) return;
                send({ type: 'NEGOTIATE_CHAT', text: chatText });
                setChatText('');
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                value={chatText}
                maxLength={40}
                onChange={(e) => setChatText(e.target.value)}
                placeholder="队内私聊（对手不可见）"
                className="flex-1 rounded-xl bg-emerald-900/80 border border-emerald-700 px-3 py-1.5 text-xs text-white focus:outline-none"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
              >
                发
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
