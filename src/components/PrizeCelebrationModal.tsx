import { PartyPopper, Share2, Sparkles, Trophy, X } from 'lucide-react';
import type { DrawRecord } from '../data/initialSyndicateData';
import { evaluateDrawPrize, money } from '../lib/finance';

interface PrizeCelebrationModalProps {
  draw: DrawRecord;
  syndicateName: string;
  totalCaja: number;
  totalPremios: number;
  onClose: () => void;
  onViewDraw: () => void;
  onShare: () => void;
}

interface ConfettiPiece {
  left: string;
  delay: string;
  duration: string;
  color: string;
  size: string;
  drift: string;
}

const CONFETTI_PIECES: ConfettiPiece[] = [
  { left: '4%', delay: '0s', duration: '3.2s', color: 'bg-amber-400', size: 'w-2.5 h-2.5 rounded-sm', drift: 'confetti-drift-right' },
  { left: '10%', delay: '0.4s', duration: '3.8s', color: 'bg-emerald-400', size: 'w-2 h-3.5 rounded-sm', drift: 'confetti-drift-left' },
  { left: '16%', delay: '0.15s', duration: '3.4s', color: 'bg-rose-400', size: 'w-2.5 h-2.5 rounded-full', drift: 'confetti-drift-right' },
  { left: '22%', delay: '0.9s', duration: '4.1s', color: 'bg-sky-400', size: 'w-2 h-3 rounded-sm', drift: 'confetti-drift-left' },
  { left: '28%', delay: '0.25s', duration: '3.5s', color: 'bg-yellow-300', size: 'w-3 h-2 rounded-sm', drift: 'confetti-drift-right' },
  { left: '34%', delay: '0.7s', duration: '3.9s', color: 'bg-violet-400', size: 'w-2.5 h-2.5 rounded-full', drift: 'confetti-drift-left' },
  { left: '40%', delay: '0.1s', duration: '3.3s', color: 'bg-amber-300', size: 'w-2 h-3.5 rounded-sm', drift: 'confetti-drift-right' },
  { left: '46%', delay: '0.55s', duration: '4.0s', color: 'bg-emerald-300', size: 'w-2.5 h-2.5 rounded-sm', drift: 'confetti-drift-left' },
  { left: '52%', delay: '0.2s', duration: '3.6s', color: 'bg-pink-400', size: 'w-2 h-3 rounded-sm', drift: 'confetti-drift-right' },
  { left: '58%', delay: '0.85s', duration: '3.7s', color: 'bg-amber-400', size: 'w-3 h-2 rounded-sm', drift: 'confetti-drift-left' },
  { left: '64%', delay: '0.3s', duration: '3.4s', color: 'bg-cyan-400', size: 'w-2.5 h-2.5 rounded-full', drift: 'confetti-drift-right' },
  { left: '70%', delay: '0.65s', duration: '4.2s', color: 'bg-emerald-400', size: 'w-2 h-3.5 rounded-sm', drift: 'confetti-drift-left' },
  { left: '76%', delay: '0.05s', duration: '3.5s', color: 'bg-rose-400', size: 'w-2.5 h-2.5 rounded-sm', drift: 'confetti-drift-right' },
  { left: '82%', delay: '0.5s', duration: '3.8s', color: 'bg-yellow-300', size: 'w-2 h-3 rounded-sm', drift: 'confetti-drift-left' },
  { left: '88%', delay: '0.2s', duration: '3.3s', color: 'bg-violet-400', size: 'w-2.5 h-2.5 rounded-full', drift: 'confetti-drift-right' },
  { left: '94%', delay: '0.75s', duration: '3.9s', color: 'bg-amber-300', size: 'w-2 h-3.5 rounded-sm', drift: 'confetti-drift-left' },
  { left: '13%', delay: '1.3s', duration: '3.6s', color: 'bg-pink-400', size: 'w-2.5 h-2 rounded-sm', drift: 'confetti-drift-right' },
  { left: '31%', delay: '1.5s', duration: '3.8s', color: 'bg-emerald-300', size: 'w-2 h-3 rounded-sm', drift: 'confetti-drift-left' },
  { left: '49%', delay: '1.15s', duration: '3.4s', color: 'bg-amber-400', size: 'w-2.5 h-2.5 rounded-full', drift: 'confetti-drift-right' },
  { left: '67%', delay: '1.4s', duration: '4.0s', color: 'bg-sky-300', size: 'w-2 h-3.5 rounded-sm', drift: 'confetti-drift-left' },
  { left: '85%', delay: '1.1s', duration: '3.5s', color: 'bg-rose-300', size: 'w-3 h-2 rounded-sm', drift: 'confetti-drift-right' },
];

/** Celebración única por sorteo premiado al entrar por primera vez tras el resultado. */
export function PrizeCelebrationModal({
  draw,
  syndicateName,
  totalCaja,
  totalPremios,
  onClose,
  onViewDraw,
  onShare,
}: PrizeCelebrationModalProps) {
  const evaluation = evaluateDrawPrize(draw);
  const official = draw.officialCombination;
  const hasMonetaryPrize = draw.prizeWon > 0;
  const detailText = evaluation.summary || draw.notes || '¡Boleto premiado en el sorteo!';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-md animate-fadeIn overflow-hidden"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {/* Lluvia de confeti festivo */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        {CONFETTI_PIECES.map((piece, idx) => (
          <span
            key={idx}
            className={`absolute -top-6 ${piece.size} ${piece.color} ${piece.drift} opacity-90 shadow-sm`}
            style={{
              left: piece.left,
              animationDelay: piece.delay,
              animationDuration: piece.duration,
            }}
          />
        ))}
      </div>

      <div
        role="dialog"
        aria-modal="true"
        aria-label="¡Premio obtenido en la peña!"
        className="relative w-full max-w-md overflow-hidden rounded-3xl border-2 border-amber-400/60 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-950 p-5 sm:p-7 shadow-[0_0_60px_rgba(251,191,36,0.28)] animate-partyPop"
      >
        {/* Resplandor superior dorado */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-48 w-72 rounded-full bg-amber-400/20 blur-3xl"
        />

        <button
          type="button"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors z-10"
          aria-label="Cerrar celebración"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="relative text-center space-y-4">
          {/* Emblema festivo */}
          <div className="flex items-center justify-center gap-3 pt-1">
            <PartyPopper className="w-7 h-7 text-amber-300 -rotate-12 animate-bounce" />
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-300 via-amber-400 to-amber-500 text-slate-950 flex items-center justify-center shadow-xl shadow-amber-500/30 ring-4 ring-amber-400/25">
              <Trophy className="w-9 h-9" />
            </div>
            <PartyPopper className="w-7 h-7 text-emerald-300 rotate-12 scale-x-[-1] animate-bounce" />
          </div>

          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[11px] font-bold uppercase tracking-wider">
              <Sparkles className="w-3.5 h-3.5" />
              ¡Tenemos premio!
            </div>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              ¡Enhorabuena, peña!
            </h2>
            <p className="text-xs text-slate-400">
              {syndicateName} · Sorteo #{draw.index} ({draw.dayOfWeek} {draw.displayDate})
            </p>
          </div>

          {/* Importe del premio */}
          <div className="rounded-2xl border border-amber-400/40 bg-gradient-to-br from-amber-500/15 via-emerald-500/10 to-slate-900/90 p-4 space-y-1.5 shadow-inner">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/90">
              {hasMonetaryPrize ? 'Premio ganado en este sorteo' : 'Premio mayor detectado'}
            </div>
            <div className="text-4xl sm:text-5xl font-black tabular-nums text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-amber-400 to-emerald-300 drop-shadow">
              {hasMonetaryPrize ? `+${money(draw.prizeWon)}` : evaluation.variableCategories[0] || '¡PREMIO!'}
            </div>
            <div className="text-xs font-semibold text-emerald-300 pt-0.5">
              {detailText}
            </div>
            {official && (
              <div className="flex flex-wrap items-center justify-center gap-1 pt-2">
                {official.numbers.map((n) => (
                  <span
                    key={n}
                    className="w-6 h-6 rounded-full bg-slate-900 border border-sky-500/40 text-sky-300 text-[11px] font-bold flex items-center justify-center"
                  >
                    {n}
                  </span>
                ))}
                <span className="w-6 h-6 rounded-full bg-blue-950 border border-blue-500/40 text-blue-300 text-[10px] font-bold flex items-center justify-center">
                  C{official.complementario}
                </span>
                <span
                  className={`w-6 h-6 rounded-full text-[10px] font-bold flex items-center justify-center border ${
                    evaluation.reintegroHits > 0
                      ? 'bg-emerald-500/30 border-emerald-300 text-white ring-2 ring-emerald-300'
                      : 'bg-emerald-950 border-emerald-500/40 text-emerald-300'
                  }`}
                >
                  R{official.reintegro}
                </span>
              </div>
            )}
          </div>

          {/* Estado rápido de caja */}
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-2.5">
              <div className="text-[10px] uppercase tracking-wide text-slate-400">Premios totales</div>
              <div className="text-sm font-extrabold text-amber-300 tabular-nums mt-0.5">{money(totalPremios)}</div>
            </div>
            <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-2.5">
              <div className="text-[10px] uppercase tracking-wide text-slate-400">Caja disponible</div>
              <div className="text-sm font-extrabold text-emerald-400 tabular-nums mt-0.5">{money(totalCaja)}</div>
            </div>
          </div>

          {/* Botones de acción */}
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 px-4 rounded-xl text-sm font-extrabold text-slate-950 bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 hover:from-amber-200 hover:to-amber-400 shadow-lg shadow-amber-500/25 transition-all"
            >
              ¡A celebrarlo!
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onViewDraw}
                className="py-2 px-3 rounded-xl text-xs font-semibold text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 transition-colors"
              >
                Ver boleto
              </button>
              <button
                type="button"
                onClick={onShare}
                className="py-2 px-3 rounded-xl text-xs font-semibold text-emerald-300 bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-700/60 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Share2 className="w-3.5 h-3.5" />
                Compartir
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
