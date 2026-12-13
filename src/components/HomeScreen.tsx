import { Calendar, Plus, Camera, CheckCircle2, Clock, Wallet, Users, ArrowDownRight, Trophy, Settings2, Share2, RefreshCw, Gift, Sparkles, TreePine, Star, Snowflake } from 'lucide-react';
import type { SyndicateData, DrawRecord } from '../data/initialSyndicateData';
import type { Totals } from '../lib/finance';
import { money, formatDateShort, drawBetLines } from '../lib/finance';
import { LotteryBall } from './LotteryBall';
import { StatCard } from './ui';

interface HomeScreenProps {
  syndicate: SyndicateData;
  totals: Totals;
  upcomingDraws: DrawRecord[];
  activeMonth: string;
  paidThisMonth: Set<string>;
  monthNameFromKey: (key: string) => string;
  isAdmin: boolean;
  canAddBets: boolean;
  onAddDraw: () => void;
  onViewTicket: (draw: DrawRecord) => void;
  onNavigate: (screen: 'tickets' | 'fees' | 'more') => void;
  onShare: () => void;
  isRefreshingResults?: boolean;
  onRefreshResults?: () => void;
}

export function HomeScreen({
  syndicate,
  totals,
  upcomingDraws,
  activeMonth,
  paidThisMonth,
  monthNameFromKey,
  isAdmin,
  canAddBets,
  onAddDraw,
  onViewTicket,
  onNavigate,
  onShare,
  isRefreshingResults = false,
  onRefreshResults,
}: HomeScreenProps) {
  const nextDraw = upcomingDraws[0];
  const nextDrawBets = nextDraw ? drawBetLines(nextDraw) : [];

  return (
    <div className="space-y-5 min-w-0">
      {/* Próximo sorteo / Boleto activo - Navidad */}
      {nextDraw && (
        <section className="relative bg-gradient-to-br from-amber-950/40 via-slate-950/90 to-slate-950 border border-amber-500/45 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xl min-w-0 overflow-hidden">
          {/* Decoración navideña: copos y árbol */}
          <div className="absolute right-2 top-2 opacity-30 pointer-events-none">
            <TreePine className="w-12 h-12 text-emerald-400/50 rotate-3 animate-spin-slow" />
          </div>
          <div className="absolute left-2 bottom-2 opacity-20 pointer-events-none">
            <Snowflake className="w-10 h-10 text-blue-400/40 animate-pulse-gentle" />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 relative z-10">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
                  <Calendar className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 shrink-0" />
                  <span>Próximo sorteo</span>
                  <Gift className="w-4 h-4 text-rose-400 animate-bounce-gentle" />
                </h2>
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  Por celebrar
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1">
                Boleto ya registrado cuya combinación oficial aún no se ha celebrado. El resultado se comprobará automáticamente a las 23:00.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isAdmin && onRefreshResults && (
                <button
                  type="button"
                  disabled={isRefreshingResults}
                  onClick={onRefreshResults}
                  className="px-3 py-1.5 text-xs font-semibold text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-60 border border-sky-500/35 rounded-lg transition-colors flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingResults ? 'animate-spin' : ''}`} />
                  <span>{isRefreshingResults ? 'Comprobando...' : 'Actualizar resultados'}</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={onAddDraw}
                  className="px-3 py-1.5 text-xs font-semibold text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 rounded-lg transition-colors flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Nuevo boleto
                </button>
              )}
              {canAddBets && (
                <button
                  type="button"
                  onClick={onAddDraw}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-gradient-to-r from-amber-400 to-amber-500 rounded-lg hover:from-amber-300 hover:to-amber-400 transition-colors flex items-center gap-1.5 shadow-md"
                >
                  <Camera className="w-3.5 h-3.5 shrink-0" /> Añadir mi boleto
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {nextDrawBets.length > 0 ? (
              nextDrawBets.map((bet, idx) => (
                <span key={bet.line} className="flex items-center gap-1">
                  <span className="w-5 shrink-0 font-mono text-[11px] font-bold text-amber-400">{bet.line}.</span>
                  {bet.numbers.map((n, ni) => (
                    <LotteryBall key={ni} number={n} size="md" />
                  ))}
                  {bet.reintegro !== undefined && (
                    <LotteryBall number={bet.reintegro} size="md" label={`R${bet.reintegro}`} />
                  )}
                </span>
              ))
            ) : (
              <span className="text-xs text-slate-500 italic">Sin apuestas guardadas</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button onClick={onShare} className="px-3 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-700/60 rounded-lg transition-colors flex items-center gap-1.5">
              <Share2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Compartir este boleto</span>
            </button>
            <button onClick={() => onViewTicket(nextDraw)} className="px-3 py-1.5 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors">
              Ver boleto
            </button>
          </div>
        </section>
      )}

      {/* Hero: Caja disponible - Navidad */}
      <section className="relative rounded-2xl bg-gradient-to-r from-emerald-950/70 via-slate-900 to-amber-950/50 border border-emerald-500/20 p-4 sm:p-6 overflow-hidden shadow-2xl min-w-0">
        <div className="absolute right-0 top-0 w-72 h-72 bg-emerald-500/5 rounded-full blur-3xl pointer-events-none" />
        {/* Decoraciones navideñas */}
        <div className="absolute left-2 top-2 opacity-30 pointer-events-none">
          <Star className="w-10 h-10 text-amber-400/60 animate-pulse" />
        </div>
        <div className="absolute right-4 bottom-4 opacity-20 pointer-events-none">
          <Gift className="w-12 h-12 text-rose-400/50" />
        </div>
        <div className="absolute left-4 bottom-4 opacity-15 pointer-events-none">
          <Snowflake className="w-8 h-8 text-blue-400/40" />
        </div>

        <div className="relative z-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400 mb-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" /> Control Oficial Centralizado de la Peña
              <Sparkles className="w-3.5 h-3.5 text-amber-400 animate-bounce-gentle" />
            </div>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight text-white mb-2 break-words">{syndicate.name}</h1>
            <p className="text-slate-300 max-w-2xl text-sm leading-relaxed break-words">
              Cuota mensual de <strong className="text-amber-300">{money(syndicate.monthlyFee)}</strong> por socio. En <strong>{monthNameFromKey(activeMonth)}</strong> hay {paidThisMonth.size} de {syndicate.members.length} pagados. Hemos jugado {syndicate.draws.length} sorteos y disponemos de <strong className="text-emerald-300">{money(totals.totalCaja)} en CAJA</strong> para seguir jugando o repartir.
              <br /><span className="text-xs text-amber-400/80">🎄 ¡Felices fiestas de la peña!</span>
            </p>
          </div>
        </div>
      </section>

      {/* KPIs principales - Navidad */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-4">
        <StatCard label="Caja disponible" value={money(totals.totalCaja)} hint={`${totals.futureDrawsPossible} sorteos cubiertos`} icon={<Wallet className="w-3.5 h-3.5" />} highlighted />
        <StatCard label="Cuota mensual" value={money(syndicate.monthlyFee)} hint="Por socio y mes" icon={<Settings2 className="w-3.5 h-3.5" />} tone="amber" />
        <StatCard label={`Pagados en ${monthNameFromKey(activeMonth)}`} value={`${paidThisMonth.size} / ${syndicate.members.length}`} hint="Cuotas marcadas en verde" icon={<CheckCircle2 className="w-3.5 h-3.5" />} tone="emerald" />
        <StatCard label="Pendientes" value={String(Math.max(syndicate.members.length - paidThisMonth.size, 0))} hint="Cuotas marcadas en rojo" icon={<Clock className="w-3.5 h-3.5" />} tone="rose" />
        <StatCard label="Extras y premios" value={money(totals.totalExtras + totals.totalPremios)} hint={`Extras ${money(totals.totalExtras)} · premios ${money(totals.totalPremios)}`} icon={<Gift className="w-3.5 h-3.5" />} tone="amber" />
        <StatCard label="Aportado históricamente" value={money(totals.totalPagado)} hint="Cómputo total de la peña" icon={<ArrowDownRight className="w-3.5 h-3.5" />} tone="slate" />
      </div>

      {/* Quick actions - Navidad */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2 min-w-0">
        <button onClick={() => onNavigate('tickets')} className="relative bg-slate-950/60 hover:bg-slate-900 border border-slate-800 hover:border-amber-500/30 rounded-2xl p-5 text-left transition-all space-y-2 group shadow-sm min-w-0 overflow-hidden">
          <div className="absolute right-2 top-2 opacity-20 pointer-events-none">
            <Snowflake className="w-8 h-8 text-blue-400/30 rotate-45" />
          </div>
          <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 group-hover:scale-110 transition-transform shrink-0 relative z-10">
            <Calendar className="w-4 h-4" />
          </div>
          <div className="text-base font-bold text-white break-words min-w-0 relative z-10">Boletos y sorteos</div>
          <div className="text-xs text-slate-400 break-words min-w-0 relative z-10">Ver todas las apuestas jugadas, fotos de boletos y combinaciones oficiales.</div>
        </button>

        <button onClick={() => onNavigate('fees')} className="relative bg-slate-950/60 hover:bg-slate-900 border border-slate-800 hover:border-emerald-500/30 rounded-2xl p-5 text-left transition-all space-y-2 group shadow-sm min-w-0 overflow-hidden">
          <div className="absolute right-2 top-2 opacity-20 pointer-events-none">
            <Gift className="w-8 h-8 text-rose-400/30" />
          </div>
          <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 group-hover:scale-110 transition-transform shrink-0 relative z-10">
            <Users className="w-4 h-4" />
          </div>
          <div className="text-base font-bold text-white break-words min-w-0 relative z-10">Cuotas y socios ({syndicate.members.length})</div>
          <div className="text-xs text-slate-400 break-words min-w-0 relative z-10">Control mensual de pagos por socio, registro de cuotas y aportaciones extras.</div>
        </button>

        <button onClick={() => onNavigate('more')} className="relative bg-slate-950/60 hover:bg-slate-900 border border-slate-800 hover:border-blue-500/30 rounded-2xl p-5 text-left transition-all space-y-2 group shadow-sm min-w-0 overflow-hidden">
          <div className="absolute right-2 top-2 opacity-20 pointer-events-none">
            <Star className="w-8 h-8 text-amber-400/30" />
          </div>
          <div className="w-9 h-9 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 group-hover:scale-110 transition-transform shrink-0 relative z-10">
            <Wallet className="w-4 h-4" />
          </div>
          <div className="text-base font-bold text-white break-words min-w-0 relative z-10">Caja, reparto y estadísticas</div>
          <div className="text-xs text-slate-400 break-words min-w-0 relative z-10">Movimientos, simulación de reparto, herramientas IA y consultas fijas.</div>
        </button>
      </div>

      {/* Animaciones navideñas definidas globalmente en ChristmasIntro */}

      {/* Último resultado si no hay próximo sorteo */}
      {!nextDraw && (
        <section className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-3 min-w-0">
          <h3 className="text-sm font-semibold text-white">Último resultado disponible</h3>
          <p className="text-xs text-slate-400">No hay sorteos por celebrar. Ve a Boletos para ver el histórico completo.</p>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => onNavigate('tickets')} className="px-3 py-1.5 text-xs font-semibold text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg transition-colors">
              Ver todos los sorteos
            </button>
            {isAdmin && onRefreshResults && (
              <button
                onClick={onRefreshResults}
                disabled={isRefreshingResults}
                className="px-3 py-1.5 text-xs font-semibold text-sky-300 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingResults ? 'animate-spin' : ''}`} />
                {isRefreshingResults ? 'Actualizando...' : 'Actualizar resultados'}
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}