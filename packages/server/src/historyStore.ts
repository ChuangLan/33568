import { RoomHistoryRecord } from '@poker33568/shared';
import fs from 'node:fs';
import path from 'node:path';

export const HISTORY_RETENTION_DAYS = 60;
export const HISTORY_RETENTION_MS = HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface HistoryRecordSummary {
  recordId: string;
  roomId: string;
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  closeReason?: RoomHistoryRecord['closeReason'];
  mode: RoomHistoryRecord['config']['mode'];
  deckMode: RoomHistoryRecord['config']['deckMode'];
  playerNames: string[];
  eventCount: number;
}

export class HistoryStore {
  private readonly dir: string;

  constructor(baseDataDir?: string) {
    const root = baseDataDir ?? process.env.DATA_DIR ?? path.resolve(process.cwd(), 'data');
    this.dir = path.join(root, 'history');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  private filePath(recordId: string): string {
    const safe = recordId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.dir, `${safe}.json`);
  }

  save(record: RoomHistoryRecord): void {
    if (record.events.length === 0) return;
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.filePath(record.recordId), JSON.stringify(record, null, 2), 'utf-8');
  }

  get(recordId: string): RoomHistoryRecord | null {
    const fp = this.filePath(recordId);
    if (!fs.existsSync(fp)) return null;
    try {
      return JSON.parse(fs.readFileSync(fp, 'utf-8')) as RoomHistoryRecord;
    } catch {
      return null;
    }
  }

  list(): HistoryRecordSummary[] {
    if (!fs.existsSync(this.dir)) return [];
    const files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json'));
    const summaries: HistoryRecordSummary[] = [];

    for (const file of files) {
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(this.dir, file), 'utf-8')) as RoomHistoryRecord;
        summaries.push({
          recordId: rec.recordId,
          roomId: rec.roomId,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          closedAt: rec.closedAt,
          closeReason: rec.closeReason,
          mode: rec.config.mode,
          deckMode: rec.config.deckMode,
          playerNames: rec.players.map((p) => p.name),
          eventCount: rec.events.length,
        });
      } catch {
        // ignore corrupted files
      }
    }

    summaries.sort((a, b) => b.updatedAt - a.updatedAt);
    return summaries;
  }

  pruneExpired(now = Date.now()): number {
    if (!fs.existsSync(this.dir)) return 0;
    const files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json'));
    let removed = 0;

    for (const file of files) {
      const fullPath = path.join(this.dir, file);
      try {
        const rec = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as RoomHistoryRecord;
        const refTime = rec.closedAt ?? rec.updatedAt ?? rec.createdAt;
        if (now - refTime > HISTORY_RETENTION_MS) {
          fs.unlinkSync(fullPath);
          removed += 1;
        }
      } catch {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > HISTORY_RETENTION_MS) {
          fs.unlinkSync(fullPath);
          removed += 1;
        }
      }
    }

    return removed;
  }
}

export function formatHistoryAsMarkdown(record: RoomHistoryRecord): string {
  const lines: string[] = [];
  const fmtTime = (ts: number) => new Date(ts).toLocaleString('zh-CN', { hour12: false });

  lines.push(`# 33568 扑克对局历史记录（房间 ${record.roomId}）`);
  lines.push('');
  lines.push(`- **记录 ID**：\`${record.recordId}\``);
  lines.push(`- **创建时间**：${fmtTime(record.createdAt)}`);
  if (record.closedAt) {
    lines.push(`- **结束时间**：${fmtTime(record.closedAt)}（原因：${record.closeReason ?? '已结束'}）`);
  }
  lines.push(`- **模式**：${record.config.mode === 'TEAM' ? '组队升级' : '单人积分'} · ${record.config.deckMode === 'DOUBLE' ? '双副牌' : '单副牌'}`);
  lines.push(
    `- **玩家**：${record.players
      .map((p) => `${p.seat + 1}号 ${p.name}${record.config.mode === 'TEAM' ? `(${p.team === 0 ? '红队' : '蓝队'})` : ''}`)
      .join('、')}`
  );
  lines.push('');

  let currentRound = -1;
  for (const ev of record.events) {
    if (ev.roundNumber !== currentRound) {
      currentRound = ev.roundNumber;
      lines.push(`## 第 ${currentRound} 场`);
      lines.push('');
    }
    const timeStr = new Date(ev.timestamp).toLocaleTimeString('zh-CN', { hour12: false });
    const cardsPart = ev.cards && ev.cards.length > 0 ? ` [${ev.cards.join(' ')}]` : '';
    lines.push(`- \`${timeStr}\` ${ev.detail}${cardsPart}`);
  }

  lines.push('');
  return lines.join('\n');
}
