import { ClientMessage, RoomSnapshot, ServerMessage } from '@poker33568/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'poker33568_session';
const UPDATED_KEY = 'poker33568_updated';

interface SavedSession {
  roomId: string;
  playerId: string;
  playerToken: string;
}

export function useGameClient() {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const [connected, setConnected] = useState(false);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const updatingRef = useRef(false);
  const [updateNotice, setUpdateNotice] = useState<'updating' | 'updated' | null>(() =>
    sessionStorage.getItem(UPDATED_KEY) ? 'updated' : null
  );

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    } else {
      setError('网络正在重连，请稍候再试');
    }
  }, []);

  // The local session is cleared when the server confirms with LEFT_ROOM
  const leaveRoom = useCallback(() => send({ type: 'LEAVE_ROOM' }), [send]);

  const dismissUpdateNotice = useCallback(() => setUpdateNotice(null), []);

  useEffect(() => {
    sessionStorage.removeItem(UPDATED_KEY);
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        // The server is back after an update: load the matching version of the page
        if (updatingRef.current) {
          sessionStorage.setItem(UPDATED_KEY, '1');
          window.location.reload();
          return;
        }
        setConnected(true);
        setError(null);
        // Auto-reconnect if saved session exists
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) {
            const saved = JSON.parse(raw) as SavedSession;
            if (saved.roomId && saved.playerToken) {
              ws.send(JSON.stringify({ type: 'RECONNECT', roomId: saved.roomId, playerToken: saved.playerToken }));
            }
          }
        } catch {
          localStorage.removeItem(STORAGE_KEY);
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as ServerMessage;
          if (msg.type === 'WELCOME') {
            updatingRef.current = false;
            setUpdateNotice(null);
            const saved: SavedSession = {
              roomId: msg.roomId,
              playerId: msg.playerId,
              playerToken: msg.playerToken,
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
            // Update URL with room code for easy WeChat sharing
            const u = new URL(window.location.href);
            u.searchParams.set('room', msg.roomId);
            window.history.replaceState({}, '', u.toString());
          } else if (msg.type === 'SNAPSHOT') {
            setSnapshot(msg.snapshot);
          } else if (msg.type === 'LEFT_ROOM') {
            localStorage.removeItem(STORAGE_KEY);
            setSnapshot(null);
          } else if (msg.type === 'SERVER_UPDATING') {
            updatingRef.current = true;
            setUpdateNotice('updating');
          } else if (msg.type === 'ERROR') {
            setError(msg.message);
            if (
              msg.code === 'ROOM_CLOSED' ||
              msg.code === 'KICKED' ||
              msg.message.includes('已失效') ||
              msg.message.includes('无效的重连凭证') ||
              msg.message.includes('房间不存在') ||
              msg.message.includes('已被管理员关闭') ||
              msg.message.includes('已被房主移出') ||
              msg.message.includes('已自动结束')
            ) {
              localStorage.removeItem(STORAGE_KEY);
              setSnapshot(null);
            }
          }
        } catch {
          // ignore malformed
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!disposed) {
          reconnectTimerRef.current = window.setTimeout(connect, 1500);
        }
      };
    };

    connect();

    const pingId = window.setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'PING' }));
      }
    }, 20000);

    return () => {
      disposed = true;
      window.clearInterval(pingId);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 3000);
    return () => window.clearTimeout(t);
  }, [error]);

  return { connected, snapshot, error, send, leaveRoom, updateNotice, dismissUpdateNotice };
}
