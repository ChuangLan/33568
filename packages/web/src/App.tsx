import { HomeView } from './components/HomeView';
import { LobbyView } from './components/LobbyView';
import { TableView } from './components/TableView';
import { useGameClient } from './net/useGameClient';

export function App() {
  const { connected, snapshot, error, send, clearSession } = useGameClient();

  return (
    <div className="h-full w-full relative">
      {error && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-rose-600 text-white text-xs font-bold shadow-xl">
          {error}
        </div>
      )}

      {!snapshot ? (
        <HomeView connected={connected} send={send} />
      ) : snapshot.phase === 'LOBBY' ? (
        <LobbyView snapshot={snapshot} send={send} onLeave={clearSession} />
      ) : (
        <TableView snapshot={snapshot} send={send} />
      )}
    </div>
  );
}
