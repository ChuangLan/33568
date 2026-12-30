import { Card, formatRank, Rank, Suit } from '@poker33568/shared';

export type CardSize =
  | 'hand'
  | 'hand-portrait'
  | 'hand-portrait-sm'
  | 'hand-landscape-sm'
  | 'table'
  | 'table-sm'
  | 'compact';

interface CardViewProps {
  card: Card;
  huiRank?: Rank | null;
  selected?: boolean;
  swipePreview?: boolean;
  dragging?: boolean;
  size?: CardSize;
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
  swipePreview = false,
  dragging = false,
  size,
  compact = false,
  onClick,
  onPointerDown,
  style,
}: CardViewProps) {
  const resolvedSize: CardSize = size ?? (compact ? 'compact' : 'hand');
  const isRed = card.suit === 'H' || card.suit === 'D' || card.rank === 17;
  const isHui = huiRank !== null && huiRank !== undefined && card.rank === huiRank;
  const isJoker = card.rank === 16 || card.rank === 17;
  const label = card.rank === 16 ? '小王' : card.rank === 17 ? '大王' : formatRank(card.rank);

  const sizeClasses: Record<CardSize, string> = {
    hand: 'w-[76px] h-[108px] md:w-[86px] md:h-[124px] p-1.5 md:p-2 rounded-xl',
    'hand-portrait': 'w-[56px] h-[80px] p-1.5 rounded-xl',
    'hand-portrait-sm': 'w-[48px] h-[68px] p-1 rounded-lg',
    'hand-landscape-sm': 'w-[48px] h-[68px] p-1 rounded-lg',
    table: 'w-[52px] h-[74px] sm:w-[62px] sm:h-[88px] p-1.5 rounded-lg',
    'table-sm': 'w-[40px] h-[56px] p-1 rounded-md',
    compact: 'w-11 h-16 p-1 rounded-lg',
  };

  const rankTextClasses =
    resolvedSize === 'hand'
      ? isJoker
        ? 'text-xs md:text-sm leading-tight tracking-tighter font-black'
        : 'text-xl md:text-2xl leading-none font-black tracking-tight'
      : resolvedSize === 'hand-portrait'
        ? isJoker
          ? 'text-[11px] leading-tight font-black'
          : 'text-base leading-none font-black tracking-tight'
        : resolvedSize === 'hand-landscape-sm' || resolvedSize === 'hand-portrait-sm'
          ? isJoker
            ? 'text-[10px] leading-tight font-black'
            : 'text-sm leading-none font-black'
          : resolvedSize === 'table'
            ? isJoker
              ? 'text-[11px] leading-tight font-bold'
              : 'text-base sm:text-lg leading-none font-extrabold'
            : isJoker
              ? 'text-[9px] leading-tight font-bold'
              : 'text-xs leading-none font-bold';

  const suitSmallClasses =
    resolvedSize === 'hand'
      ? 'text-sm md:text-base leading-none mt-0.5'
      : resolvedSize === 'hand-portrait'
        ? 'text-xs leading-none mt-0.5'
        : resolvedSize === 'hand-landscape-sm' || resolvedSize === 'hand-portrait-sm'
          ? 'text-[11px] leading-none'
          : resolvedSize === 'table'
            ? 'text-xs sm:text-sm leading-none mt-0.5'
            : 'text-[10px] leading-none';

  const centerSymbolClasses =
    resolvedSize === 'hand'
      ? 'text-2xl md:text-3xl leading-none opacity-85'
      : resolvedSize === 'hand-portrait'
        ? 'text-xl leading-none opacity-85'
        : resolvedSize === 'hand-landscape-sm' || resolvedSize === 'hand-portrait-sm'
          ? 'text-base leading-none opacity-85'
          : resolvedSize === 'table'
            ? 'text-xl leading-none opacity-85'
            : 'text-sm leading-none opacity-80';

  const selectedLift =
    resolvedSize === 'hand-landscape-sm' || resolvedSize === 'hand-portrait-sm'
      ? '-translate-y-2.5'
      : resolvedSize === 'hand-portrait'
        ? '-translate-y-3.5'
        : '-translate-y-5';

  return (
    <button
      type="button"
      data-card-id={card.id}
      onClick={onClick}
      onPointerDown={onPointerDown}
      style={style}
      className={[
        'relative bg-gradient-to-b from-white to-slate-50 shadow-[0_3px_10px_rgba(0,0,0,0.45)] border transition-transform duration-150 flex flex-col justify-between text-left shrink-0 select-none touch-none',
        sizeClasses[resolvedSize],
        dragging
          ? '-translate-y-6 scale-105 ring-2 ring-cyan-300 border-cyan-300 shadow-[0_14px_28px_rgba(0,0,0,0.65)] z-30 opacity-95'
          : swipePreview
            ? `${selectedLift} ring-2 ring-sky-400 border-sky-400 brightness-95 bg-sky-50 z-25`
            : selected
              ? `${selectedLift} ring-2 ring-amber-400 border-amber-400 shadow-[0_10px_20px_rgba(0,0,0,0.55)] z-20`
              : 'border-slate-300/90 hover:-translate-y-1',
        isHui ? 'ring-2 ring-amber-400 from-amber-50 to-amber-100/90 border-amber-400' : '',
        isRed ? 'text-rose-600' : 'text-slate-900',
      ].join(' ')}
    >
      {/* Top-left rank & suit */}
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
        <span className="absolute top-0.5 right-0.5 bg-amber-400 text-amber-950 text-[9px] sm:text-[10px] font-black px-1 py-0.5 rounded shadow leading-none">
          会
        </span>
      )}

      {/* Bottom-right suit / crown watermark */}
      <div className={`self-end ${centerSymbolClasses}`}>
        {isJoker ? (card.rank === 17 ? '👑' : '🃏') : SUIT_SYMBOL[card.suit]}
      </div>
    </button>
  );
}
