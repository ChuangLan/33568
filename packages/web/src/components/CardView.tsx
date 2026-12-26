import { Card, formatRank, Rank, Suit } from '@poker33568/shared';

interface CardViewProps {
  card: Card;
  huiRank?: Rank | null;
  selected?: boolean;
  compact?: boolean;
  onClick?: () => void;
}

const SUIT_SYMBOL: Record<Suit, string> = {
  H: '♥',
  D: '♦',
  S: '♠',
  C: '♣',
  J: '★',
};

export function CardView({ card, huiRank, selected = false, compact = false, onClick }: CardViewProps) {
  const isRed = card.suit === 'H' || card.suit === 'D' || card.rank === 17;
  const isHui = huiRank !== null && huiRank !== undefined && card.rank === huiRank;
  const isJoker = card.rank === 16 || card.rank === 17;
  const label = card.rank === 16 ? '小王' : card.rank === 17 ? '大王' : formatRank(card.rank);

  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'relative rounded-lg bg-white shadow-md border transition-transform duration-100 flex flex-col justify-between text-left shrink-0',
        compact ? 'w-11 h-16 p-1 text-xs' : 'w-14 h-21 p-1.5 text-sm',
        selected ? '-translate-y-4 ring-2 ring-amber-400 border-amber-400 shadow-lg' : 'border-slate-300',
        isHui ? 'ring-2 ring-amber-400 bg-amber-50' : '',
        isRed ? 'text-rose-600' : 'text-slate-900',
      ].join(' ')}
    >
      <div className="leading-none font-bold flex flex-col items-start">
        <span className={isJoker ? 'text-[11px] leading-tight' : ''}>{label}</span>
        {!isJoker && <span className="text-[11px]">{SUIT_SYMBOL[card.suit]}</span>}
      </div>

      {isHui && (
        <span className="absolute top-0.5 right-0.5 bg-amber-400 text-amber-950 text-[9px] font-extrabold px-1 rounded">
          会
        </span>
      )}

      <div className="self-end text-base leading-none opacity-80">
        {isJoker ? (card.rank === 17 ? '👑' : '🃏') : SUIT_SYMBOL[card.suit]}
      </div>
    </button>
  );
}
