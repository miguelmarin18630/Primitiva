import { Wallet, Users, DollarSign, ChartBar, Share2, Download, Upload, Sparkles, Settings2, Shield, Clock, ArrowDownRight, Trophy, Plus, Calendar, Gift, Snowflake, Star, TreePine } from 'lucide-react';
import type { SyndicateData, DistributionRecord, FixedQuery } from '../data/initialSyndicateData';
import type { Totals, MonthlyData } from '../lib/finance';
import type { BetStrategy } from '../App';
import type { Tab } from '../App';
import { money, perMember, formatDateShort, monthNameFromKey, computeMonthlyData } from '../lib/finance';
import { Modal } from './ui';
import { useState, useMemo, useCallback, FormEvent } from 'react';

interface MoreScreenProps {
  syndicate: SyndicateData;
  totals: Totals;
  memberCount: number;
  isAdmin: boolean;
  activeMonth: string;
  paidThisMonth: Set<string>;
  onShare: () => void;
  onExportData: () => void;
  onImportData: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onExecuteDistribution: (type: 'premios' | 'caja' | 'custom', customAmount: number) => Promise<boolean>;
  onAddFixedQuery: (form: { title: string; description: string; result: string }) => Promise<boolean>;
  onDeleteFixedQuery: (id: string) => void;
  onResetToRealData: () => void;
  onToggleSociosAddBets: (value: boolean) => void;
  onChangeAdminPin: (currentPin: string, newPin: string) => Promise<boolean>;
  permissions: { sociosCanAddBets: boolean };
  // Estadísticas y herramientas
  onOpenBetCalculator: (strategy: BetStrategy) => void;
  onShowReintegrosStudy: () => void;
  onOpenStatsRange: () => void;
  onRunFixedQuery: (query: FixedQuery) => void;
  isLoadingStats: boolean;
  statsFromDate: string;
  statsToDate: string;
  analyzedDrawsCount: number;
  aiResponse: string;
  // Sub-tab activo
  activeTab: Tab;
}

export function MoreScreen({
  syndicate,
  totals,
  memberCount,
  isAdmin,
  activeMonth,
  paidThisMonth,
  onShare,
  onExportData,
  onImportData,
  onExecuteDistribution,
  onAddFixedQuery,
  onDeleteFixedQuery,
  onResetToRealData,
  onToggleSociosAddBets,
  onChangeAdminPin,
  permissions,
  onOpenBetCalculator,
  onShowReintegrosStudy,
  onOpenStatsRange,
  onRunFixedQuery,
  isLoadingStats,
  statsFromDate,
  statsToDate,
  analyzedDrawsCount,
  aiResponse,
  activeTab,
}: MoreScreenProps) {
  const [showDistributeModal, setShowDistributeModal] = useState(false);
  const [distributeType, setDistributeType] = useState<'premios' | 'caja' | 'custom'>('caja');
  const [customDistributeAmount, setCustomDistributeAmount] = useState(50);
  const [showFixedQueryModal, setShowFixedQueryModal] = useState(false);
  const [fixedQueryForm, setFixedQueryForm] = useState({ title: '', description: '', result: '' });
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');
  const [currentPinInput, setCurrentPinInput] = useState('');

  const handleExecuteDistribution = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const ok = await onExecuteDistribution(distributeType, customDistributeAmount);
    if (ok) setShowDistributeModal(false);
  }, [onExecuteDistribution, distributeType, customDistributeAmount]);

  const handleAddFixedQuery = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const ok = await onAddFixedQuery(fixedQueryForm);
    if (ok) {
      setFixedQueryForm({ title: '', description: '', result: '' });
      setShowFixedQueryModal(false);
    }
  }, [onAddFixedQuery, fixedQueryForm]);

  const handleChangePin = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const ok = await onChangeAdminPin(currentPinInput, newPinInput);
    if (ok) {
      setShowPermissionsModal(false);
      setCurrentPinInput('');
      setNewPinInput('');
    }
  }, [onChangeAdminPin, currentPinInput, newPinInput]);

  const distributeOptions = [
    { type: 'premios' as const, label: 'Repartir solo premios', amount: totals.totalPremios, perMember: perMember(totals.totalPremios, memberCount), hint: `Quedan ${money(totals.totalCaja - totals.totalPremios)} en caja` },
    { type: 'caja' as const, label: 'Liquidar toda la caja', amount: totals.totalCaja, perMember: perMember(totals.totalCaja, memberCount), hint: 'Caja a 0 €' },
    { type: 'custom' as const, label: 'Importe personalizado', amount: customDistributeAmount, perMember: perMember(customDistributeAmount, memberCount), hint: 'Tú decides cuánto' },
  ];

  const recentDistributions = useMemo(
    () => syndicate.distributions.slice(-4).reverse(),
    [syndicate.distributions]
  );

  const monthlyData = useMemo(
    () => computeMonthlyData(syndicate, totals),
    [syndicate, totals]
  );

  const fixedTools: { title: string; description: string; action: () => void }[] = [
    {
      title: 'Sistema Reducido de Peña (Cobertura Matemática)',
      description: 'Genera de 1 a 8 apuestas reducidas cubriendo combinaciones clave.',
      action: () => onOpenBetCalculator('reduced'),
    },
    {
      title: 'Suma Óptima (Campana de Gauss: 115–185)',
      description: 'Genera apuestas dentro de la zona central de sumas más frecuente.',
      action: () => onOpenBetCalculator('gauss'),
    },
    {
      title: 'Fórmula de Oro (3 Pares / 3 Impares)',
      description: 'Combina los números más frecuentes con equilibrio entre pares e impares.',
      action: () => onOpenBetCalculator('balanced'),
    },
    {
      title: 'Equilibrio Altos / Bajos y Decenas (3B + 3A)',
      description: 'Combina 3 bolas bajas (1–24) y 3 altas (25–49) repartidas en varias decenas.',
      action: () => onOpenBetCalculator('highlow'),
    },
    {
      title: 'Calcula tu apuesta (Bolas Más Frecuentes)',
      description: 'Genera de 1 a 8 apuestas con los números que más han salido en el periodo.',
      action: () => onOpenBetCalculator('hot'),
    },
    {
      title: 'Estrategia de Números Fríos (Atrasados)',
      description: 'Genera apuestas con las bolas que menos han salido en el periodo seleccionado.',
      action: () => onOpenBetCalculator('cold'),
    },
    {
      title: 'Antifechas / Premios Menos Compartidos (32–49)',
      description: 'Prioriza bolas por encima del 31 para evitar combinaciones de cumpleaños.',
      action: () => onOpenBetCalculator('antidates'),
    },
    {
      title: 'Estudio de Reintegros y Rentabilidad (0–9)',
      description: 'Compara los reintegros del periodo elegido y copia el informe para WhatsApp.',
      action: onShowReintegrosStudy,
    },
    {
      title: 'Rango de fechas para estadísticas de números',
      description: `Periodo activo: ${formatDateShort(statsFromDate)} al ${formatDateShort(statsToDate)} (${analyzedDrawsCount} sorteos). Cambia las fechas y consulta el Top 12.`,
      action: onOpenStatsRange,
    },
  ];

  return (
    <div className="space-y-6 min-w-0">
      <div className="relative flex items-center justify-between gap-4">
        {/* Decoraciones navideñas */}
        <div className="absolute right-0 top-0 -translate-y-1/2 translate-x-1/2 opacity-20 pointer-events-none">
          <Gift className="w-10 h-10 text-rose-400/30" />
        </div>
        <div className="absolute left-0 bottom-0 -translate-y-1/2 -translate-x-1/2 opacity-15 pointer-events-none">
          <Snowflake className="w-8 h-8 text-blue-400/30" />
        </div>

        <div className="min-w-0 relative z-10">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white break-words flex items-center gap-2">
            Más opciones
            <Star className="w-5 h-5 text-amber-400 animate-pulse-gentle" />
          </h1>
          <p className="text-sm text-slate-400 break-words">Caja, reparto, estadísticas, ajustes y herramientas.</p>
        </div>
        <button onClick={onShare} className="px-4 py-2 text-xs font-semibold text-emerald-300 bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-700/60 rounded-xl flex items-center gap-1.5 shrink-0">
          <Share2 className="w-4 h-4" /> Compartir resumen
        </button>
      </div>

      {/* ===== Meses - Arrastre de Meses ===== */}
      {activeTab === 'meses' && (
        <section className="space-y-4">
          <h2 className="text-lg font-bold text-white flex items-center gap-2"><Calendar className="w-5 h-5 text-blue-400" /> Arrastre de meses</h2>
          <div className="bg-slate-950/60 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="divide-y divide-slate-800/50">
              {monthlyData.map((m) => (
                <div key={m.monthKey} className="px-4 py-3 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                  <div>
                    <div className="font-medium text-white">{m.monthName}</div>
                    <div className="text-xs text-slate-400">{m.drawsCount} sorteos · Aport. {money(m.contributions)} · Gasto {money(m.cost)} · Premios {money(m.prizes)}</div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-bold text-emerald-300 font-mono tabular-nums">{money(m.carriedBalance)}</span>
                    <span className="text-xs text-slate-400">Caja acumulada</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-4">
            <div className="text-xs font-semibold text-emerald-400 mb-2">Resumen actual</div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div><span className="text-slate-400">Caja actual: </span><span className="font-bold text-emerald-300">{money(totals.totalCaja)}</span></div>
              <div><span className="text-slate-400">Sorteos cubiertos: </span><span className="font-bold text-emerald-300">{totals.futureDrawsPossible}</span></div>
              <div><span className="text-slate-400">Total aportado: </span><span className="font-bold text-white">{money(totals.totalPagado)}</span></div>
              <div><span className="text-slate-400">Total jugado: </span><span className="font-bold text-amber-300">{money(totals.totalJugado)}</span></div>
            </div>
          </div>
        </section>
      )}

      {/* ===== Reparto - Reparto y Ganancias ===== */}
      {activeTab === 'reparto' && (
        <>
          {/* Sección Caja y Reparto */}
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-white flex items-center gap-2"><Wallet className="w-5 h-5 text-amber-400" /> Caja y reparto</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
                <div className="text-xs text-slate-400">Caja disponible</div>
                <div className="text-2xl font-bold text-emerald-300">{money(totals.totalCaja)}</div>
                <div className="text-xs text-slate-400">{totals.futureDrawsPossible} sorteos cubiertos</div>
              </div>
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
                <div className="text-xs text-slate-400">Premios sin repartir</div>
                <div className="text-2xl font-bold text-amber-300">{money(totals.totalPremios)}</div>
                <div className="text-xs text-slate-400">{money(perMember(totals.totalPremios, memberCount))} por socio</div>
              </div>
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
                <div className="text-xs text-slate-400">Total repartido</div>
                <div className="text-2xl font-bold text-slate-300">{money(totals.totalDistribuido)}</div>
                <div className="text-xs text-slate-400">{syndicate.distributions.length} repartos</div>
              </div>
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
                <div className="text-xs text-slate-400">Aportado históricamente</div>
                <div className="text-2xl font-bold text-white">{money(totals.totalPagado)}</div>
                <div className="text-xs text-slate-400">Extras: {money(totals.totalExtras)}</div>
              </div>
            </div>

            {isAdmin && (
              <button onClick={() => setShowDistributeModal(true)} className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-amber-400 to-amber-500 rounded-xl hover:from-amber-300 hover:to-amber-400 transition-colors flex items-center justify-center gap-1.5 shadow-md">
                <DollarSign className="w-4 h-4" /> Ejecutar reparto
              </button>
            )}

            {/* Historial de repartos */}
            {recentDistributions.length > 0 && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                  <h3 className="font-semibold text-white">Últimos repartos</h3>
                </div>
                <div className="divide-y divide-slate-800/50">
                  {recentDistributions.map((d) => (
                    <div key={d.id} className="px-4 py-3 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                      <div>
                        <div className="font-medium text-white">{d.type === 'premios' ? 'Premios' : d.type === 'caja' ? 'Caja completa' : 'Personalizado'}</div>
                        <div className="text-xs text-slate-400">{formatDateShort(d.date)}</div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-bold text-amber-300 font-mono tabular-nums">{money(d.amount)}</span>
                        <span className="text-xs text-slate-400">({money(d.perMember)}/socio)</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {recentDistributions.length === 0 && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 text-center">
                <p className="text-xs text-slate-400">No hay repartos ejecutados aún.</p>
              </div>
            )}
          </section>
        </>
      )}

      {/* ===== IA - Estadísticas y Herramientas ===== */}
      {activeTab === 'ai' && (
        <>
          {/* Sección Estadísticas y Herramientas */}
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-white flex items-center gap-2"><ChartBar className="w-5 h-5 text-blue-400" /> Estadísticas y herramientas</h2>
            <p className="text-xs text-slate-400">Opciones fijas, sin consultas libres. Todas las estrategias permiten generar entre 1 y 8 apuestas.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {fixedTools.map((tool, index) => (
                <button
                  key={tool.title}
                  type="button"
                  onClick={tool.action}
                  disabled={isLoadingStats}
                  className="min-w-0 bg-slate-950/60 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-900 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1.5"
                >
                  <div className="text-sm font-semibold text-white break-words">{index + 1}. {tool.title}</div>
                  <div className="text-xs text-slate-400 break-words">{tool.description}</div>
                </button>
              ))}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowFixedQueryModal(true)}
                  className="min-w-0 bg-slate-950/60 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-900 rounded-xl p-4 text-left transition-colors space-y-1.5"
                >
                  <div className="text-sm font-semibold text-white">10. Añadir consulta personalizada</div>
                  <div className="text-xs text-slate-400">Añade otra opción fija como administrador. Se guarda para todos los socios.</div>
                </button>
              )}
            </div>

            {aiResponse && (
              <div className="min-w-0 overflow-hidden bg-slate-950/80 border border-slate-800 rounded-2xl p-3.5 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 shrink-0" /> Resultado copiado al portapapeles
                  </div>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(aiResponse)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-emerald-200 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" /> Abrir en WhatsApp
                  </a>
                </div>
                <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3.5 sm:p-4 text-sm text-slate-200 leading-relaxed whitespace-pre-line break-words [overflow-wrap:anywhere]">
                  {aiResponse}
                </div>
              </div>
            )}

            {/* Consultas fijas */}
            {(syndicate.fixedQueries.length > 0 || isAdmin) && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-white">Consultas fijas ({syndicate.fixedQueries.length})</h3>
                  {isAdmin && <button onClick={() => setShowFixedQueryModal(true)} className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Añadir</button>}
                </div>
                {syndicate.fixedQueries.map((q) => (
                  <div key={q.id} className="bg-slate-900/50 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-white">{q.title}</div>
                      <div className="text-xs text-slate-400">{q.description || 'Sin descripción'}</div>
                      <div className="text-sm text-slate-300 mt-1 font-mono">{q.result}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button onClick={() => onRunFixedQuery(q)} className="px-2.5 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-700/60 rounded-lg transition-colors flex items-center gap-1.5"><Share2 className="w-3.5 h-3.5 text-emerald-400" /> Ejecutar</button>
                      {isAdmin && <button onClick={() => onDeleteFixedQuery(q.id)} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-xl transition-colors" title="Eliminar" aria-label="Eliminar"><span className="w-4 h-4">🗑</span></button>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Sección Datos y Ajustes */}
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-white flex items-center gap-2"><Settings2 className="w-5 h-5 text-slate-400" /> Datos y ajustes</h2>
            <div className="bg-slate-950/60 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="divide-y divide-slate-800/50">
                <button onClick={onExportData} className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-900/50 transition-colors text-left">
                  <div className="flex items-center gap-3"><Download className="w-5 h-5 text-slate-400" /><div><div className="font-medium text-white">Exportar copia de seguridad</div><div className="text-xs text-slate-400">Descargar JSON completo de la peña</div></div></div>
                  <span className="text-slate-400">🡒</span>
                </button>
                {isAdmin && (
                  <>
                    <label className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-900/50 transition-colors text-left cursor-pointer">
                      <div className="flex items-center gap-3"><Upload className="w-5 h-5 text-slate-400" /><div><div className="font-medium text-white">Importar copia de seguridad</div><div className="text-xs text-slate-400">Restaurar desde archivo JSON</div></div></div>
                      <input type="file" accept="application/json" onChange={onImportData} className="hidden" />
                    </label>
                    <button onClick={onResetToRealData} className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-900/50 transition-colors text-left text-rose-300">
                      <div className="flex items-center gap-3"><span className="w-5 h-5 text-rose-400">↺</span><div><div className="font-medium">Restablecer a datos reales</div><div className="text-xs text-slate-400">Vuelve a la configuración inicial de la peña</div></div></div>
                    </button>
                  </>
                )}
              </div>
            </div>

            {isAdmin && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-4">
                <h3 className="font-semibold text-white flex items-center gap-2"><Shield className="w-5 h-5 text-amber-400" /> Permisos y seguridad</h3>
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-medium text-white">Socios pueden añadir boletos</div>
                      <div className="text-xs text-slate-400">Si está activado, cualquier socio puede registrar sus apuestas y subir fotos</div>
                    </div>
                    <button
                      onClick={() => onToggleSociosAddBets(!permissions.sociosCanAddBets)}
                      className={`relative w-12 h-7 rounded-full transition-colors flex items-center pl-1 pr-1 ${
                        permissions.sociosCanAddBets ? 'bg-emerald-500' : 'bg-slate-700'
                      }`}
                      role="switch"
                      aria-checked={permissions.sociosCanAddBets}
                    >
                      <span className={`w-5 h-5 rounded-full bg-white transition-transform ${
                        permissions.sociosCanAddBets ? 'translate-x-full' : 'translate-x-0'
                      }`} />
                    </button>
                  </div>
                  <button onClick={() => setShowPermissionsModal(true)} className="w-full px-4 py-2 text-xs font-semibold text-amber-300 bg-amber-950/70 hover:bg-amber-900 border border-amber-500/40 rounded-lg flex items-center justify-center gap-2">
                    <Shield className="w-3.5 h-3.5" /> Cambiar PIN de administrador
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {/* Modals */}
      {showDistributeModal && (
        <Modal title="Ejecutar reparto" subtitle={`${memberCount} socios con derecho a reparto`} onClose={() => setShowDistributeModal(false)} width="max-w-md">
          <form onSubmit={handleExecuteDistribution} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-2">Tipo de reparto</label>
              <div className="space-y-2">
                {distributeOptions.map((opt) => (
                  <label key={opt.type} className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${distributeType === opt.type ? 'border-amber-500/40 bg-amber-500/10' : 'border-slate-800 hover:border-slate-700'}`}>
                    <input type="radio" name="distributeType" value={opt.type} checked={distributeType === opt.type} onChange={() => setDistributeType(opt.type as 'premios' | 'caja' | 'custom')} className="sr-only" />
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${distributeType === opt.type ? 'border-amber-400 bg-amber-400' : 'border-slate-600'}`}>
                      {distributeType === opt.type && <span className="w-2 h-2 rounded-full bg-slate-950" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-white">{opt.label}</div>
                      <div className="text-xs text-slate-400">{opt.hint}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold text-amber-300 font-mono tabular-nums">{money(opt.amount)}</div>
                      <div className="text-xs text-slate-400">({money(opt.perMember)}/socio)</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>
            {distributeType === 'custom' && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">Importe personalizado (€)</label>
                <input type="number" step="0.01" min="0.01" max={totals.totalCaja} value={customDistributeAmount} onChange={(e) => setCustomDistributeAmount(Number(e.target.value))} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowDistributeModal(false)} className="px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg">Cancelar</button>
              <button type="submit" className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg">Ejecutar reparto</button>
            </div>
          </form>
        </Modal>
      )}

      {showFixedQueryModal && (
        <Modal title="Nueva consulta fija" onClose={() => setShowFixedQueryModal(false)} width="max-w-md">
          <form onSubmit={handleAddFixedQuery} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Título</label>
              <input type="text" value={fixedQueryForm.title} onChange={(e) => setFixedQueryForm({ ...fixedQueryForm, title: e.target.value })} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" placeholder="Ej: Números más salidos este año" />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Descripción</label>
              <textarea value={fixedQueryForm.description} onChange={(e) => setFixedQueryForm({ ...fixedQueryForm, description: e.target.value })} rows={2} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" placeholder="Opcional" />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Resultado (texto listo para copiar)</label>
              <textarea value={fixedQueryForm.result} onChange={(e) => setFixedQueryForm({ ...fixedQueryForm, result: e.target.value })} rows={4} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500 font-mono text-sm" placeholder="Texto que se copiará al portapapeles..." />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowFixedQueryModal(false)} className="px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg">Cancelar</button>
              <button type="submit" className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg">Guardar</button>
            </div>
          </form>
        </Modal>
      )}

      {showPermissionsModal && (
        <Modal title="Cambiar PIN de administrador" subtitle="El PIN actual dejará de funcionar. Todas las sesiones se cerrarán." onClose={() => { setShowPermissionsModal(false); setNewPinInput(''); setCurrentPinInput(''); }} width="max-w-md">
          <form onSubmit={handleChangePin} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">PIN actual</label>
              <input type="password" value={currentPinInput} onChange={(e) => setCurrentPinInput(e.target.value)} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" autoComplete="current-password" required />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nuevo PIN (mín. 4 caracteres)</label>
              <input type="password" value={newPinInput} onChange={(e) => setNewPinInput(e.target.value)} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" autoComplete="new-password" minLength={4} required />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setShowPermissionsModal(false); setNewPinInput(''); setCurrentPinInput(''); }} className="px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg">Cancelar</button>
              <button type="submit" className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-500 hover:bg-rose-400 rounded-lg">Cambiar PIN</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Animaciones navideñas definidas globalmente en ChristmasIntro */}
    </div>
  );
}