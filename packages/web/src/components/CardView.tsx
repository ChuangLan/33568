import { Card, formatRank, Rank, Suit } from '@poker33568/shared';

interface CardViewProps {
  card: Card;
  huiRank?: Rank | null;
  selected?: boolean;
  dragging?: boolean;
  /** 'hand' = large Happy Landlord hand card, 'table' = medium played card, 'compact' = modal card */
  size?: 'hand' | 'table' | 'compact';
  /** Legacy alias for compact */
  compact?: boolean;
  onClick?: () => void;
  onPointerDown?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  style?: React.CSSProperties;
}

const SUIT_SYMBOL: Record<Suit, string> = {
  H: '♥',
  D: '♦',
  S: '♠',
  C: '♣',
  J: '★',
};

export function CardView({
  card,
  huiRank,
  selected = false,
  dragging = false,
  size,
  compact = false,
  onClick,
  onPointerDown,
  style,
}: CardViewProps) {
  const resolvedSize = size ?? (compact ? 'compact' : 'hand');
  const isRed = card.suit === 'H' || card.suit === 'D' || card.rank === 17;
  const isHui = huiRank !== null && huiRank !== undefined && card.rank === huiRank;
  const isJoker = card.rank === 16 || card.rank === 17;
  const label = card.rank === 16 ? '小王' : card.rank === 17 ? '大王' : formatRank(card.rank);

  const sizeClasses =
    resolvedSize === 'hand'
      ? 'w-[66px] h-[96px] sm:w-[78px] sm:h-[112px] md:w-[92px] md:h-[132px] p-1.5 sm:p-2 rounded-xl'
      : resolvedSize === 'table'
        ? 'w-[54px] h-[78px] sm:w-[64px] sm:h-[92px] md:w-[72px] md:h-[104px] p-1.5 rounded-lg'
        : 'w-11 h-16 p-1 rounded-lg';

  const rankTextClasses =
    resolvedSize === 'hand'
      ? isJoker
        ? 'text-[12px] sm:text-sm md:text-base leading-tight tracking-tighter'
        : 'text-lg sm:text-xl md:text-2xl leading-none font-black tracking-tight'
      : resolvedSize === 'table'
        ? isJoker
          ? 'text-[11px] sm:text-xs leading-tight'
          : 'text-base sm:text-lg leading-none font-extrabold'
        : isJoker
          ? 'text-[10px] leading-tight'
          : 'text-xs leading-none font-bold';

  const suitSmallClasses =
    resolvedSize === 'hand'
      ? 'text-sm sm:text-base md:text-lg leading-none mt-0.5'
      : resolvedSize === 'table'
        ? 'text-xs sm:text-sm leading-none mt-0.5'
        : 'text-[10px] leading-none';

  const centerSymbolClasses =
    resolvedSize === 'hand'
      ? 'text-2xl sm:text-3xl md:text-4xl leading-none opacity-85'
      : resolvedSize === 'table'
        ? 'text-xl sm:text-2xl leading-none opacity-85'
        : 'text-base leading-none opacity-80';

  return (
    <button
      type="button"
      data-card-id={card.id}
      onClick={onClick}
      onPointerDown={onPointerDown}
      style={style}
      className={[
        'relative bg-gradient-to-b from-white to-slate-50 shadow-[0_3px_10px_rgba(0,0,0,0.45)] border transition-transform duration-150 flex flex-col justify-between text-left shrink-0 select-none',
        sizeClasses,
        dragging
          ? '-translate-y-7 scale-105 ring-2 ring-cyan-300 border-cyan-300 shadow-[0_14px_28px_rgba(0,0,0,0.65)] z-30 opacity-95'
          : selected
            ? '-translate-y-5 sm:-translate-y-6 ring-2 ring-amber-400 border-amber-400 shadow-[0_10px_20px_rgba(0,0,0,0.55)] z-20'
            : 'border-slate-300/90 hover:-translate-y-1',
        isHui ? 'ring-2 ring-amber-400 from-amber-50 to-amber-100/90 border-amber-400' : '',
        isRed ? 'text-rose-600' : 'text-slate-900',
      ].join(' ')}
    >
      {/* Top-left rank & suit (always clearly visible even when overlapped) */}
      <div className="flex flex-col items-center w-fit">
        <span className={rankTextClasses}>
          {isJoker ? (
            <span className="flex flex-col items-center leading-[1.05]">
              <span>{card.rank === 17 ? '大' : '小'}</span>
              <span>王</span>
            </span>
          ) : (
            label
          )}
        </span>
        {!isJoker && <span className={suitSmallClasses}>{SUIT_SYMBOL[card.suit]}</span>}
      </div>

      {/* 会儿 gold badge */}
      {isHui && (
        <span className="absolute top-1 right-1 bg-amber-400 text-amber-950 text-[10px] sm:text-xs font-black px-1 py-0.5 rounded shadow">
          会
        </span>
      )}

      {/* Bottom-right large suit / crown watermark */}
      <div className={`self-end ${centerSymbolClasses}`}>
        {isJoker ? (card.rank === 17 ? '👑' : '🃏') : SUIT_SYMBOL[card.suit]}
      </div>
    </button>
  );
}
