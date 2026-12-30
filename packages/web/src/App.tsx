import { useEffect } from 'react';
import { unlockAudio } from './audio/voicePlayer';
import { HomeView } from './components/HomeView';
import { LobbyView } from './components/LobbyView';
import { TableView } from './components/TableView';
import { useGameClient } from './net/useGameClient';

export function App() {
  const { connected, snapshot, error, send, leaveRoom, updateNotice, dismissUpdateNotice } = useGameClient();

  useEffect(() => {
    const handler = () => unlockAudio();
    window.addEventListener('pointerdown', handler, { once: true });
    return () => window.removeEventListener('pointerdown', handler);
  }, []);

  return (
    <div className="h-full w-full relative">
      {error && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-rose-600 text-white text-xs font-bold shadow-xl">
          {error}
        </div>
      )}

      {snapshot && !connected && (
        <div className="fixed top-12 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-full bg-amber-500 text-emerald-950 text-xs font-extrabold shadow-xl">
          🟡 网络已断开，正在自动重连…
        </div>
      )}

      {updateNotice && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-sm flex items-center gap-3 px-4 py-3 rounded-2xl bg-amber-400 text-emerald-950 text-sm font-bold shadow-xl">
          <span className="flex-1">
            {updateNotice === 'updating'
              ? '🔄 游戏正在更新，页面稍后会自动刷新。等待中的房间已关闭。'
              : '✅ 游戏已更新。之前等待中的房间已关闭，请重新创建或加入房间。'}
          </span>
          {updateNotice === 'updated' && (
            <button type="button" onClick={dismissUpdateNotice} className="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-950/15">
              知道了
            </button>
          )}
        </div>
      )}

      {!snapshot ? (
        <HomeView connected={connected} send={send} />
      ) : snapshot.phase === 'LOBBY' ? (
        <LobbyView snapshot={snapshot} send={send} onLeave={leaveRoom} />
      ) : (
        <TableView snapshot={snapshot} send={send} />
      )}
    </div>
  );
}
