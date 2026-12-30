import { ClientMessage, RoomSnapshot } from '@poker33568/shared';
import { useState } from 'react';

interface LobbyViewProps {
  snapshot: RoomSnapshot;
  send: (msg: ClientMessage) => void;
  onLeave: () => void;
}

export function LobbyView({ snapshot, send, onLeave }: LobbyViewProps) {
  const [copied, setCopied] = useState(false);
  const me = snapshot.players.find((p) => p.id === snapshot.myPlayerId);
  const isHost = Boolean(me?.isHost);
  const { config, players } = snapshot;

  const copyInvite = async () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${snapshot.roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  return (
    <div className="h-full w-full felt-bg flex flex-col p-4 overflow-y-auto">
      <div className="w-full max-w-md mx-auto space-y-4 pb-8">
        {/* Top bar */}
        <div className="flex items-center justify-between bg-emerald-950/70 border border-emerald-800 rounded-2xl px-4 py-3">
          <div>
            <div className="text-[11px] text-emerald-300">房间号</div>
            <div className="text-xl font-extrabold tracking-widest text-amber-300">{snapshot.roomId}</div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={copyInvite}
              className="px-3 py-1.5 rounded-lg bg-amber-400/20 border border-amber-400/50 text-amber-200 text-xs font-semibold"
            >
              {copied ? '已复制链接' : '分享微信链接'}
            </button>
            <button
              type="button"
              onClick={onLeave}
              className="px-3 py-1.5 rounded-lg bg-emerald-900 border border-emerald-700 text-emerald-200 text-xs"
            >
              退出
            </button>
          </div>
        </div>

        {/* Players list */}
        <div className="bg-emerald-950/70 border border-emerald-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-emerald-100">
              座位列表（{players.length} 人）
            </h2>
            {isHost && players.length < 6 && (
              <button
                type="button"
                onClick={() => send({ type: 'ADD_BOT' })}
                className="px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-xs font-semibold text-white"
              >
                + 添加 AI 补位
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {players.map((p) => (
              <div
                key={p.id}
                className={[
                  'rounded-xl p-2.5 border flex items-center justify-between',
                  config.mode === 'TEAM'
                    ? p.team === 0
                      ? 'bg-rose-950/55 border-rose-700/60'
                      : 'bg-sky-950/55 border-sky-700/60'
                    : 'bg-emerald-900/50 border-emerald-700/60',
                ].join(' ')}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-black/30 text-emerald-200">
                      {p.seat + 1}号
                    </span>
                    <span className="text-sm font-semibold truncate">{p.name}</span>
                  </div>
                  <div className="text-[11px] text-emerald-300/80 mt-0.5">
                    {config.mode === 'TEAM' ? (p.team === 0 ? '红队' : '蓝队') : '单人'} ·{' '}
                    {p.isHost ? '房主' : p.ready ? '已准备' : '未准备'}
                  </div>
                </div>
                {isHost && p.id !== snapshot.myPlayerId && (
                  <button
                    type="button"
                    onClick={() => send({ type: 'KICK_PLAYER', targetPlayerId: p.id })}
                    className="shrink-0 text-xs font-semibold text-rose-200 bg-rose-900/60 border border-rose-700/70 px-2 py-1 rounded-lg hover:bg-rose-800/80 active:scale-95"
                  >
                    {p.isBot ? '移除' : '踢出'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Room config */}
        <div className="bg-emerald-950/70 border border-emerald-800 rounded-2xl p-4 space-y-3 text-xs">
          <h2 className="text-sm font-bold text-emerald-100">房间规则设置</h2>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!isHost}
              onClick={() => send({ type: 'UPDATE_CONFIG', config: { mode: 'TEAM' } })}
              className={[
                'py-2 rounded-xl border font-semibold',
                config.mode === 'TEAM'
                  ? 'bg-amber-400 text-emerald-950 border-amber-300'
                  : 'bg-emerald-900/50 text-emerald-200 border-emerald-700',
              ].join(' ')}
            >
              组队升级（仅4/6人）
            </button>
            <button
              type="button"
              disabled={!isHost}
              onClick={() => send({ type: 'UPDATE_CONFIG', config: { mode: 'SOLO' } })}
              className={[
                'py-2 rounded-xl border font-semibold',
                config.mode === 'SOLO'
                  ? 'bg-amber-400 text-emerald-950 border-amber-300'
                  : 'bg-emerald-900/50 text-emerald-200 border-emerald-700',
              ].join(' ')}
            >
              单人积分（≥2人）
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!isHost}
              onClick={() => send({ type: 'UPDATE_CONFIG', config: { deckMode: 'SINGLE' } })}
              className={[
                'py-2 rounded-xl border font-semibold',
                config.deckMode === 'SINGLE'
                  ? 'bg-emerald-500 text-emerald-950 border-emerald-400'
                  : 'bg-emerald-900/50 text-emerald-200 border-emerald-700',
              ].join(' ')}
            >
              单副牌（54张）
            </button>
            <button
              type="button"
              disabled={!isHost}
              onClick={() => send({ type: 'UPDATE_CONFIG', config: { deckMode: 'DOUBLE' } })}
              className={[
                'py-2 rounded-xl border font-semibold',
                config.deckMode === 'DOUBLE'
                  ? 'bg-emerald-500 text-emerald-950 border-emerald-400'
                  : 'bg-emerald-900/50 text-emerald-200 border-emerald-700',
              ].join(' ')}
            >
              双副牌（108张）
            </button>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {[
              { label: '三三五六八', key: 'enable33568' as const, val: config.enable33568 },
              { label: '上贡/抗贡', key: 'enableTribute' as const, val: config.enableTribute },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                disabled={!isHost}
                onClick={() => send({ type: 'UPDATE_CONFIG', config: { [item.key]: !item.val } })}
                className={[
                  'px-3 py-1.5 rounded-lg border font-medium',
                  item.val
                    ? 'bg-emerald-600/80 border-emerald-400 text-white'
                    : 'bg-emerald-950 border-emerald-800 text-emerald-400',
                ].join(' ')}
              >
                {item.label}: {item.val ? '开' : '关'}
              </button>
            ))}
          </div>
        </div>

        {/* Action footer */}
        <div className="pt-1">
          {isHost ? (
            <button
              type="button"
              onClick={() => send({ type: 'START_GAME' })}
              className="w-full py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 active:scale-[0.98] text-emerald-950 font-extrabold text-base shadow-xl"
            >
              开始游戏
            </button>
          ) : (
            <button
              type="button"
              onClick={() => send({ type: 'TOGGLE_READY' })}
              className="w-full py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] text-emerald-950 font-extrabold text-base shadow-xl"
            >
              {me?.ready ? '取消准备' : '准备'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
