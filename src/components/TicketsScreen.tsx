import { Calendar, Filter, Camera, Sparkles, Image as ImageIcon, Trash2, Edit2, Share2, Plus, RefreshCw, Gift, Snowflake, Star } from 'lucide-react';
import { useMemo } from 'react';
import type { DrawRecord, SyndicateData } from '../data/initialSyndicateData';
import { money, formatDateShort, drawBetLines, weekdayFromDate } from '../lib/finance';
import { LotteryBall } from './LotteryBall';
import { Modal } from './ui';

interface TicketsScreenProps {
  syndicate: SyndicateData;
  draws: DrawRecord[];
  drawMonthFilter: string;
  onlyPrizesFilter: boolean;
  isAdmin: boolean;
  canAddBets: boolean;
  canDeleteDraw: (draw: DrawRecord) => boolean;
  onAddDraw: () => void;
  onViewTicket: (draw: DrawRecord) => void;
  onUploadTicket: (drawId: string) => void;
  onExtractFromTicket: (draw: DrawRecord) => void;
  onEditCombination: (draw: DrawRecord, kind: 'bet' | 'official', line?: number) => void;
  onDeleteDraw: (draw: DrawRecord) => void;
  onFilterChange: (filter: { month?: string; onlyPrizes?: boolean }) => void;
  onShare: () => void;
  extractingDrawId: string | null;
  viewingTicketDraw: DrawRecord | null;
  setViewingTicketDraw: (draw: DrawRecord | null) => void;
  isRefreshingResults?: boolean;
  onRefreshResults?: () => void;
}

const MONTH_OPTIONS = [
  { value: 'all', label: 'Todos los meses' },
];

export function TicketsScreen({
  syndicate,
  draws,
  drawMonthFilter,
  onlyPrizesFilter,
  isAdmin,
  canAddBets,
  canDeleteDraw,
  onAddDraw,
  onViewTicket,
  onUploadTicket,
  onExtractFromTicket,
  onEditCombination,
  onDeleteDraw,
  onFilterChange,
  onShare,
  extractingDrawId,
  viewingTicketDraw,
  setViewingTicketDraw,
  isRefreshingResults = false,
  onRefreshResults,
}: TicketsScreenProps) {
  const filteredDraws = draws
    .filter((d) => {
      if (onlyPrizesFilter && d.prizeWon <= 0) return false;
      if (drawMonthFilter !== 'all' && !d.date.startsWith(drawMonthFilter)) return false;
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.index - a.index);

  const pendingCount = draws.filter((d) => !d.officialCombination).length;
  const prizeCount = draws.filter((d) => d.prizeWon > 0).length;

  const monthOptions = useMemo(() => {
    const months = Array.from(new Set(draws.map((draw) => draw.date.slice(0, 7))))
      .filter((month) => /^\d{4}-\d{2}$/.test(month))
      .sort((a, b) => b.localeCompare(a));
    return [
      ...MONTH_OPTIONS,
      ...months.map((month) => ({
        value: month,
        label: new Date(`${month}-01T00:00:00`).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' }),
      })),
    ];
  }, [draws]);

  return (
    <div className="space-y-5 min-w-0">
      <div className="relative flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        {/* Decoración navideña */}
        <div className="absolute right-0 top-0 -translate-y-1/2 translate-x-1/2 opacity-20 pointer-events-none">
          <Gift className="w-10 h-10 text-rose-400/30" />
        </div>
        <div className="absolute left-0 bottom-0 -translate-y-1/2 -translate-x-1/2 opacity-15 pointer-events-none">
          <Snowflake className="w-8 h-8 text-blue-400/30" />
        </div>

        <div className="min-w-0 relative z-10">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white break-words flex items-center gap-2">
            Boletos y sorteos
            <Star className="w-5 h-5 text-amber-400 animate-pulse-gentle" />
          </h1>
          <p className="text-sm text-slate-400 break-words">
            {draws.length} sorteos registrados · {pendingCount} pendientes de resultado · {prizeCount} con premio
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdmin && onRefreshResults && (
            <button
              onClick={onRefreshResults}
              disabled={isRefreshingResults}
              className="px-3 py-2 text-xs font-semibold text-sky-300 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 rounded-xl flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingResults ? 'animate-spin' : ''}`} />
              {isRefreshingResults ? 'Actualizando...' : 'Actualizar resultados'}
            </button>
          )}
          {canAddBets && (
            <button onClick={onAddDraw} className="px-4 py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-amber-400 to-amber-500 rounded-xl hover:from-amber-300 hover:to-amber-400 transition-colors flex items-center gap-1.5 shadow-md shrink-0">
              <Plus className="w-4 h-4" /> Añadir boleto
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={drawMonthFilter}
          onChange={(e) => onFilterChange({ month: e.target.value })}
          className="px-3 py-2 text-sm bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
        >
          {monthOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
        <button
          onClick={() => onFilterChange({ onlyPrizes: !onlyPrizesFilter })}
          className={`px-3 py-2 text-sm rounded-lg border transition-colors flex items-center gap-1.5 ${
            onlyPrizesFilter
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
          }`}
        >
          <Filter className="w-3.5 h-3.5" /> Solo con premio
        </button>
      </div>

      {filteredDraws.length === 0 ? (
        <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-8 text-center">
          <p className="text-slate-400">No hay sorteos con este filtro.</p>
        </div>
      ) : (
        <div className="space-y-3" role="list" aria-label="Sorteos registrados">
          {filteredDraws.map((draw) => (
            <article key={draw.id} role="listitem" className={`min-w-0 w-full overflow-hidden ${draw.prizeWon > 0 ? 'border-amber-500/40 bg-amber-950/10' : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'} p-4 rounded-2xl border transition-colors`}>
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <span className="font-mono font-bold text-slate-400">#{draw.index}</span>
                <span className="font-semibold text-white">{weekdayFromDate(draw.date)} · {formatDateShort(draw.date)}</span>
                <span className="text-slate-400">· {drawBetLines(draw).length > 0 ? `${drawBetLines(draw).length} apuestas × 1 € = ` : ''}{money(draw.betCost)}</span>
                {draw.prizeWon > 0 && (
                  <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-400 font-bold border border-amber-500/30">
                    +{money(draw.prizeWon)}
                  </span>
                )}
                {!draw.officialCombination && (
                  <span className="px-2 py-0.5 rounded bg-slate-700/60 text-slate-300 border border-slate-600 text-[11px]">Por celebrar</span>
                )}
                {draw.createdBy === 'socio' && (
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700 text-[11px]">Apuesta de socio</span>
                )}
              </div>

              <div className="flex flex-wrap items-start gap-3 mb-3 min-w-0">
                <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                  {drawBetLines(draw).length > 0 ? (
                    drawBetLines(draw).map((bet) => (
                      <span key={bet.line} className="flex items-center gap-1">
                        <span className="w-5 shrink-0 font-mono text-[11px] font-bold text-amber-400">{bet.line}.</span>
                        {bet.numbers.map((n, ni) => (
                          <LotteryBall key={ni} number={n} size="sm" isHit={draw.officialCombination?.numbers.includes(n)} />
                        ))}
                        {bet.reintegro !== undefined && (
                          <LotteryBall number={bet.reintegro} size="sm" label={`R${bet.reintegro}`} isHit={draw.officialCombination?.reintegro === bet.reintegro} />
                        )}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] text-slate-500 italic">No guardamos los números jugados en este sorteo.</span>
                  )}
                </div>
                {isAdmin && (
                  <div className="flex gap-1 shrink-0">
                    <button onClick={() => onEditCombination(draw, 'bet', 1)} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 text-slate-400 hover:text-amber-400 hover:bg-slate-800 rounded-xl transition-colors" title="Editar nuestras apuestas" aria-label="Editar apuestas"><Edit2 className="w-4 h-4" /></button>
                    <button onClick={() => onEditCombination(draw, 'official')} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 text-slate-400 hover:text-sky-400 hover:bg-slate-800 rounded-xl transition-colors" title="Editar combinación oficial" aria-label="Editar oficial"><Edit2 className="w-4 h-4" /></button>
                  </div>
                )}
              </div>

              {draw.officialCombination && (
                <div className="mb-3 pt-2 border-t border-slate-800/50">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-1">Ganadora oficial</div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {draw.officialCombination.numbers.map((n, idx) => (
                      <LotteryBall key={idx} number={n} size="sm" isHit={drawBetLines(draw).some(b => b.numbers.includes(n))} />
                    ))}
                    <LotteryBall number={draw.officialCombination.complementario} size="sm" label={`C${draw.officialCombination.complementario}`} />
                    <LotteryBall number={draw.officialCombination.reintegro} size="sm" label={`R${draw.officialCombination.reintegro}`} />
                    {draw.officialCombination.joker && draw.jokerPlayed && (
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-xs border border-slate-700 ml-1">Joker: {draw.officialCombination.joker}</span>
                    )}
                    {!draw.jokerPlayed && (
                      <span className="px-2 py-0.5 rounded bg-slate-800/90 text-slate-300 font-mono text-xs border border-slate-700 ml-1">Joker: NO</span>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {draw.ticketImage && drawBetLines(draw).length === 0 && canAddBets && onExtractFromTicket && (
                  <button
                    type="button"
                    disabled={extractingDrawId === draw.id}
                    onClick={() => onExtractFromTicket(draw)}
                    className="px-2.5 py-1.5 text-xs font-semibold text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-60 border border-amber-500/40 rounded-lg transition-colors flex items-center gap-1.5"
                  >
                    <Sparkles className={`w-3.5 h-3.5 text-amber-400 shrink-0 ${extractingDrawId === draw.id ? 'animate-spin' : ''}`} />
                    <span>{extractingDrawId === draw.id ? 'Leyendo...' : 'Leer apuestas IA'}</span>
                  </button>
                )}
                {draw.ticketImage ? (
                  <button onClick={() => onViewTicket(draw)} className="px-2.5 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-700/60 rounded-lg transition-colors flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Ver boleto</span>
                  </button>
                ) : canAddBets ? (
                  <button onClick={() => onUploadTicket(draw.id)} className="px-2.5 py-1.5 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors flex items-center gap-1.5">
                    <Camera className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>Subir boleto</span>
                  </button>
                ) : (
                  <span className="text-xs text-slate-500 italic">Sin foto de boleto</span>
                )}
                {canDeleteDraw(draw) && (
                  <button onClick={() => onDeleteDraw(draw)} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-xl transition-colors" title="Eliminar apuesta" aria-label="Eliminar"><Trash2 className="w-4 h-4" /></button>
                )}
                <button onClick={onShare} className="ml-auto px-2.5 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-700/60 rounded-lg transition-colors flex items-center gap-1.5">
                  <Share2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Compartir</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Modal ver boleto */}
      {viewingTicketDraw && (
        <Modal title="Foto del boleto" subtitle={viewingTicketDraw.displayDate} onClose={() => setViewingTicketDraw(null)} width="max-w-2xl">
          <div className="aspect-[4/3] rounded-xl overflow-hidden bg-slate-900">
            <img src={viewingTicketDraw.ticketImage!} alt={`Boleto ${viewingTicketDraw.displayDate}`} className="w-full h-full object-cover" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={() => setViewingTicketDraw(null)} className="px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors">Cerrar</button>
          </div>
        </Modal>
      )}

      {/* Animaciones navideñas definidas globalmente en ChristmasIntro */}
    </div>
  );
}