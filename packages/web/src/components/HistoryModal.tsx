import { HistoryEvent, RoomSnapshot } from '@poker33568/shared';
import { useEffect } from 'react';

interface HistoryModalProps {
  snapshot: RoomSnapshot;
  open: boolean;
  onClose: () => void;
}

function kindBadge(ev: HistoryEvent): { label: string; cls: string } {
  switch (ev.kind) {
    case 'PLAY':
      return { label: '出牌', cls: 'bg-emerald-700/80 text-emerald-100' };
    case 'PASS':
      return { label: '不出', cls: 'bg-slate-700 text-slate-200' };
    case 'INTERCEPT':
      return {
        label: ev.interceptKind === 'CHA' ? '岔！' : '点！',
        cls: 'bg-rose-600 text-white',
      };
    case 'TRIBUTE':
      return { label: '贡牌', cls: 'bg-amber-500 text-emerald-950' };
    case 'NEGOTIATE':
      return { label: '先手', cls: 'bg-sky-600 text-white' };
    case 'ROUND_START':
      return { label: '开局', cls: 'bg-purple-600 text-white' };
    case 'ROUND_END':
      return { label: '结算', cls: 'bg-amber-400 text-emerald-950' };
  }
}

export function HistoryModal({ snapshot, open, onClose }: HistoryModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const events = snapshot.recentHistory ?? [];
  const exportUrlBase = `/api/history/${encodeURIComponent(snapshot.historyRecordId)}`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[85vh] bg-emerald-950 border border-emerald-700 rounded-2xl flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-emerald-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-extrabold text-amber-300">📜 本局出牌历史记录</h3>
            <p className="text-[11px] text-emerald-300/80">
              房间 {snapshot.roomId} · 记录自动在服务器保留 60 天
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 rounded-lg bg-emerald-900 text-emerald-200 text-xs font-bold"
          >
            关闭
          </button>
        </div>

        {/* Export actions */}
        <div className="px-4 py-2.5 bg-black/25 border-b border-emerald-800/80 flex items-center justify-between gap-2 text-xs">
          <span className="text-emerald-200">共 {events.length} 条记录</span>
          <div className="flex gap-2">
            <a
              href={`${exportUrlBase}?format=md`}
              download={`poker33568_${snapshot.roomId}.md`}
              className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-emerald-950 font-extrabold"
            >
              ⬇ 导出战报 (.md)
            </a>
            <a
              href={exportUrlBase}
              download={`poker33568_${snapshot.roomId}.json`}
              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-bold"
            >
              ⬇ 导出数据 (.json)
            </a>
          </div>
        </div>

        {/* Events list */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5 text-xs">
          {events.length === 0 ? (
            <div className="py-10 text-center text-emerald-400/70">暂无出牌记录</div>
          ) : (
            [...events].reverse().map((ev) => {
              const badge = kindBadge(ev);
              const timeStr = new Date(ev.timestamp).toLocaleTimeString('zh-CN', { hour12: false });
              return (
                <div
                  key={ev.seq}
                  className="flex items-start gap-2 bg-black/25 border border-emerald-800/50 rounded-xl px-2.5 py-1.5"
                >
                  <span className="text-[10px] text-emerald-400/80 font-mono shrink-0 mt-0.5">
                    R{ev.roundNumber} {timeStr}
                  </span>
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${badge.cls}`}>
                    {badge.label}
                  </span>
                  <div className="min-w-0 flex-1 text-emerald-100">
                    <span>{ev.detail}</span>
                    {ev.cards && ev.cards.length > 0 && (
                      <span className="ml-1.5 font-mono font-bold text-amber-300">
                        [{ev.cards.join(' ')}]
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
