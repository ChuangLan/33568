import { ClientMessage } from '@poker33568/shared';
import { useState } from 'react';
import { AdminModal } from './AdminModal';

interface HomeViewProps {
  connected: boolean;
  send: (msg: ClientMessage) => void;
}

export function HomeView({ connected, send }: HomeViewProps) {
  const params = new URLSearchParams(window.location.search);
  const initialRoom = params.get('room') ?? '';
  const [name, setName] = useState(() => localStorage.getItem('poker33568_name') || '');
  const [roomCode, setRoomCode] = useState(initialRoom.toUpperCase());
  const [adminOpen, setAdminOpen] = useState(() => params.get('admin') === '1');

  const saveName = (v: string) => {
    setName(v);
    localStorage.setItem('poker33568_name', v);
  };

  const handleCreate = () => {
    send({ type: 'CREATE_ROOM', playerName: name.trim() || '房主' });
  };

  const handleJoin = () => {
    if (!roomCode.trim()) return;
    send({ type: 'JOIN_ROOM', roomId: roomCode.trim().toUpperCase(), playerName: name.trim() || '玩家' });
  };

  return (
    <div className="h-full w-full felt-bg flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-sm bg-emerald-950/75 backdrop-blur border border-emerald-700/60 rounded-2xl p-6 shadow-2xl space-y-5">
        <div className="text-center space-y-1">
          <div className="inline-block px-3 py-1 rounded-full bg-amber-400/20 text-amber-300 text-xs font-semibold">
            微信 H5 联机 · 经典横屏牌桌
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white">33568 多人扑克</h1>
          <p className="text-xs text-emerald-300/80">点/岔插队 · 四幺四 · 三三五六八 · 会儿升级与勾回来</p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs text-emerald-200 mb-1">你的昵称</label>
            <input
              type="text"
              value={name}
              maxLength={12}
              onChange={(e) => saveName(e.target.value)}
              placeholder="输入昵称（如：阿明）"
              className="w-full rounded-xl bg-emerald-900/70 border border-emerald-700 px-3.5 py-2.5 text-sm text-white placeholder-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
          </div>

          <button
            type="button"
            disabled={!connected}
            onClick={handleCreate}
            className="w-full py-3 rounded-xl bg-amber-400 hover:bg-amber-300 active:scale-[0.98] disabled:opacity-50 text-emerald-950 font-bold text-base shadow-lg transition"
          >
            创建房间
          </button>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-emerald-800" />
            <span className="px-3 text-xs text-emerald-400">或加入好友房间</span>
            <div className="flex-grow border-t border-emerald-800" />
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={roomCode}
              maxLength={8}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              placeholder="输入6位房号"
              className="flex-1 rounded-xl bg-emerald-900/70 border border-emerald-700 px-3.5 py-2.5 text-sm uppercase tracking-widest text-white placeholder-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
            <button
              type="button"
              disabled={!connected || !roomCode.trim()}
              onClick={handleJoin}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-40 text-white font-semibold text-sm transition"
            >
              加入
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-emerald-400/80 pt-1">
          <span>{connected ? '🟢 已连接联机服务器' : '🟡 正在连接服务器…'}</span>
          <button
            type="button"
            onClick={() => setAdminOpen(true)}
            className="text-emerald-300/80 hover:text-amber-300 underline underline-offset-2"
          >
            🛡️ 管理员控制台
          </button>
        </div>
      </div>

      <AdminModal open={adminOpen} onClose={() => setAdminOpen(false)} />
    </div>
  );
}
