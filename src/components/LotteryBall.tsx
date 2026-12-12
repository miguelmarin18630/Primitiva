import { type ReactNode } from 'react';

interface LotteryBallProps {
  number: number;
  size?: 'sm' | 'md' | 'lg';
  isHit?: boolean;
  label?: ReactNode; // para C/R/Joker
  className?: string;
}

/** Bola de lotería: tamaño touch-friendly, verde si acierta, gris si no. */
export function LotteryBall({
  number,
  size = 'md',
  isHit = false,
  label,
  className = '',
}: LotteryBallProps) {
  const sizeMap = {
    sm: 'w-7 h-7 text-xs',
    md: 'w-9 h-9 text-sm',
    lg: 'w-11 h-11 text-base',
  };
  const base = `${sizeMap[size]} rounded-full flex items-center justify-center font-bold font-mono tabular-nums shadow-sm border transition-colors`;
  const hit = 'ring-2 ring-emerald-300 bg-emerald-500/25 border-emerald-300 text-white';
  const miss = 'bg-slate-800 border-amber-500/40 text-amber-300';

  return (
    <span className={`${base} ${isHit ? hit : miss} ${className}`} title={label ? undefined : String(number)}>
      {label ?? number}
    </span>
  );
}