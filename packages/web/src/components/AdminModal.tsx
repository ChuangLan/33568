import { useCallback, useEffect, useState } from 'react';

interface AdminRoomInfo {
  roomId: string;
  historyRecordId: string;
  phase: string;
  roundNumber: number;
  mode: 'SOLO' | 'TEAM';
  deckMode: 'SINGLE' | 'DOUBLE';
  huiRank: number | null;
  playerCount: number;
  humanCount: number;
  botCount: number;
  players: { id: string; name: string; seat: number; team: number; isBot: boolean; connected: boolean }[];
  createdAt: number;
  lastActivityAt: number;
  idleMinutes: number;
  eventCount: number;
}

interface HistorySummary {
  recordId: string;
  roomId: string;
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  closeReason?: string;
  mode: 'SOLO' | 'TEAM';
  deckMode: 'SINGLE' | 'DOUBLE';
  playerNames: string[];
  eventCount: number;
}

interface AdminModalProps {
  open: boolean;
  onClose: () => void;
}

const ADMIN_KEY = 'poker33568_admin_pwd';

export function AdminModal({ open, onClose }: AdminModalProps) {
  const [password, setPassword] = useState(() => sessionStorage.getItem(ADMIN_KEY) || '');
  const [authed, setAuthed] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<'rooms' | 'history'>('rooms');
  const [roomsData, setRoomsData] = useState<{
    maxRooms: number;
    activeCount: number;
    idleTimeoutMinutes: number;
    rooms: AdminRoomInfo[];
  } | null>(null);
  const [historyList, setHistoryList] = useState<HistorySummary[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchAll = useCallback(async (pwd: string) => {
    setLoading(true);
    setErr(null);
    try {
      const headers = { 'x-admin-password': pwd };
      const [rRes, hRes] = await Promise.all([
        fetch('/api/admin/rooms', { headers }),
        fetch('/api/admin/history', { headers }),
      ]);
      if (rRes.status === 401 || hRes.status === 401) {
        setAuthed(false);
        setErr('管理员密码错误');
        return;
      }
      const rJson = await rRes.json();
      const hJson = await hRes.json();
      sessionStorage.setItem(ADMIN_KEY, pwd);
      setAuthed(true);
      setRoomsData(rJson);
      setHistoryList(hJson.records ?? []);
    } catch {
      setErr('请求失败，请检查服务器连接');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && password) {
      fetchAll(password);
    }
  }, [open, fetchAll]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleCloseRoom = async (roomId: string) => {
    const res = await fetch(`/api/admin/rooms/${encodeURIComponent(roomId)}`, {
      method: 'DELETE',
      headers: { 'x-admin-password': password },
    });
    if (res.ok) {
      fetchAll(password);
    } else {
      setErr('关闭房间失败');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] bg-slate-950 border border-emerald-700 rounded-2xl flex flex-col shadow-2xl overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-extrabold text-amber-300">🛡️ 管理员控制台</h3>
            <p className="text-[11px] text-slate-400">
              最多同时 {roomsData?.maxRooms ?? 5} 桌 · 闲置 {roomsData?.idleTimeoutMinutes ?? 60} 分钟自动关闭 · 历史保留 60 天
            </p>
          </div>
          <div className="flex items-center gap-2">
            {authed && (
              <button
                type="button"
                onClick={() => fetchAll(password)}
                className="px-2.5 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-xs font-bold"
              >
                {loading ? '刷新中…' : '刷新'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold"
            >
              关闭
            </button>
          </div>
        </div>

        {!authed ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              fetchAll(password);
            }}
            className="p-6 space-y-4 max-w-sm mx-auto w-full"
          >
            <div className="text-sm text-slate-200 font-semibold">请输入管理员密码</div>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="默认密码: admin33568（部署后请在 .env 修改）"
              className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
            {err && <div className="text-xs text-rose-400 font-bold">{err}</div>}
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-amber-400 text-slate-950 font-extrabold text-sm"
            >
              登录控制台
            </button>
          </form>
        ) : (
          <>
            {/* Tabs */}
            <div className="px-4 pt-2.5 flex gap-2 border-b border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setTab('rooms')}
                className={[
                  'px-3.5 py-2 font-bold rounded-t-xl border-b-2',
                  tab === 'rooms'
                    ? 'border-amber-400 text-amber-300 bg-slate-900'
                    : 'border-transparent text-slate-400 hover:text-white',
                ].join(' ')}
              >
                当前房间 ({roomsData?.activeCount ?? 0} / {roomsData?.maxRooms ?? 5})
              </button>
              <button
                type="button"
                onClick={() => setTab('history')}
                className={[
                  'px-3.5 py-2 font-bold rounded-t-xl border-b-2',
                  tab === 'history'
                    ? 'border-amber-400 text-amber-300 bg-slate-900'
                    : 'border-transparent text-slate-400 hover:text-white',
                ].join(' ')}
              >
                60天历史归档 ({historyList.length})
              </button>
            </div>

            {err && <div className="px-4 py-2 text-xs text-rose-400 bg-rose-950/50">{err}</div>}

            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              {tab === 'rooms' ? (
                roomsData && roomsData.rooms.length > 0 ? (
                  roomsData.rooms.map((r) => (
                    <div
                      key={r.roomId}
                      className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-black text-amber-300 tracking-wider">
                            房 {r.roomId}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-emerald-900 text-emerald-200 font-bold">
                            {r.phase} · 第{r.roundNumber}场
                          </span>
                          <span className="text-slate-400">
                            {r.mode === 'TEAM' ? '组队' : '单人'} / {r.deckMode === 'DOUBLE' ? '双副' : '单副'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <a
                            href={`/api/history/${encodeURIComponent(r.historyRecordId)}?format=md`}
                            download={`poker33568_${r.roomId}.md`}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 font-bold"
                          >
                            导出记录
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCloseRoom(r.roomId)}
                            className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold"
                          >
                            关闭房间
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {r.players.map((p) => (
                          <span
                            key={p.id}
                            className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-200"
                          >
                            {p.seat + 1}号 {p.name}
                            {p.isBot ? '' : p.connected ? ' 🟢' : ' 🔴'}
                          </span>
                        ))}
                      </div>

                      <div className="text-[11px] text-slate-400 flex justify-between">
                        <span>
                          真人 {r.humanCount} / AI {r.botCount} · 已记录 {r.eventCount} 条出牌
                        </span>
                        <span>已闲置 {r.idleMinutes} 分钟</span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="py-12 text-center text-slate-400">当前没有运行中的房间</div>
                )
              ) : historyList.length > 0 ? (
                historyList.map((h) => (
                  <div
                    key={h.recordId}
                    className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-amber-300">房 {h.roomId}</span>
                        <span className="text-slate-400">
                          {new Date(h.updatedAt).toLocaleString('zh-CN', { hour12: false })}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">
                          {h.eventCount} 条记录
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        玩家：{h.playerNames.join('、') || '无'}
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <a
                        href={`/api/history/${encodeURIComponent(h.recordId)}?format=md`}
                        download={`poker33568_${h.recordId}.md`}
                        className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-extrabold"
                      >
                        导出 MD
                      </a>
                      <a
                        href={`/api/history/${encodeURIComponent(h.recordId)}`}
                        download={`poker33568_${h.recordId}.json`}
                        className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold"
                      >
                        JSON
                      </a>
                    </div>
                  </div>
                ))
              ) : (
                <div className="py-12 text-center text-slate-400">暂无 60 天历史归档记录</div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
