import { Calendar, Plus, Settings2, Trash2, UserPlus, CheckCircle2, Clock, Share2, Users, ArrowDownRight, Wallet, History, Gift, Snowflake, Star, TreePine } from 'lucide-react';
import type { SyndicateData, Member, MonthlyPaymentRecord, ExtraContribution } from '../data/initialSyndicateData';
import { money, monthNameFromKey, formatDateShort, roundMoney, todayISO } from '../lib/finance';
import { Modal } from './ui';
import { useState, useMemo, useCallback, FormEvent, ChangeEvent } from 'react';
import type { Tab } from '../App';

interface FeesScreenProps {
  syndicate: SyndicateData;
  activeMonth: string;
  selectedMonth: string;
  isAdmin: boolean;
  paidThisMonth: Set<string>;
  latestMonth: string;
  initialHistoricalPayments: MonthlyPaymentRecord[];
  onMonthChange: (month: string) => void;
  onTabChange: (tab: 'cuotas' | 'socios') => void;
  onAddMonth: (month: string) => void;
  onTogglePayment: (memberId: string) => void;
  onUpdateFee: (fee: number) => void;
  onAddExtra: (extra: Omit<ExtraContribution, 'id'>) => void;
  onDeleteExtra: (extra: ExtraContribution) => void;
  onAddMember: (member: Omit<Member, 'id' | 'totalPaid' | 'joinedDate' | 'isUpToDate' | 'balance' | 'paymentsHistory'>) => void;
  onDeleteMember: (member: Member) => void;
  onShare: () => void;
  memberCount: number;
  activeTab: Tab;
}

export function FeesScreen({
  syndicate,
  activeMonth,
  selectedMonth,
  isAdmin,
  paidThisMonth,
  latestMonth,
  initialHistoricalPayments,
  onMonthChange,
  onTabChange,
  onAddMonth,
  onTogglePayment,
  onUpdateFee,
  onAddExtra,
  onDeleteExtra,
  onAddMember,
  onDeleteMember,
  onShare,
  memberCount,
  activeTab,
}: FeesScreenProps) {
  const [showFeeModal, setShowFeeModal] = useState(false);
  const [feeInput, setFeeInput] = useState(syndicate.monthlyFee);
  const [showExtraModal, setShowExtraModal] = useState(false);
  const [extraForm, setExtraForm] = useState({ memberOrConcept: '', amount: 3, date: todayISO(), notes: '' });
  const [showMemberModal, setShowMemberModal] = useState(false);
  const [newMemberForm, setNewMemberForm] = useState({ name: '', notes: '' });
  const [newMonthInput, setNewMonthInput] = useState(() => todayISO().slice(0, 7));
  const [selectedMember, setSelectedMember] = useState<Member | null>(null);

  const paymentsThisMonth = useMemo(
    () => syndicate.monthlyPayments.filter((p) => p.month === activeMonth),
    [syndicate.monthlyPayments, activeMonth]
  );

  const freshMoneyThisMonth = roundMoney(
    paymentsThisMonth.filter((p) => !p.historical).reduce((acc, p) => acc + p.amount, 0)
  );

  const extrasThisMonth = useMemo(
    () => syndicate.extraContributions.filter((e) => e.date.startsWith(activeMonth)),
    [syndicate.extraContributions, activeMonth]
  );

  const firstJoinedDate = useMemo(
    () => syndicate.members.reduce(
      (min, member) => (member.joinedDate < min ? member.joinedDate : min),
      syndicate.members[0]?.joinedDate || todayISO(),
    ),
    [syndicate.members],
  );

  const getMemberPayments = useCallback((member: Member) => {
    const list: { id: string; date: string; amount: number; concept: string; isHistorical?: boolean }[] = [];
    const seenIds = new Set<string>();

    for (const p of member.paymentsHistory) {
      if (!seenIds.has(p.id)) {
        seenIds.add(p.id);
        list.push({ id: p.id, date: p.date, amount: p.amount, concept: p.concept || 'Aportación inicial (histórico)', isHistorical: true });
      }
    }

    for (const mp of syndicate.monthlyPayments) {
      if (mp.memberId === member.id && !seenIds.has(mp.id)) {
        seenIds.add(mp.id);
        list.push({ id: mp.id, date: mp.date, amount: mp.amount, concept: `Cuota mensual ${monthNameFromKey(mp.month)}`, isHistorical: !!mp.historical });
      }
    }

    const nameLower = member.name.trim().toLowerCase();
    for (const ec of syndicate.extraContributions) {
      if ((ec.memberOrConcept.trim().toLowerCase() === nameLower || ec.memberOrConcept === member.id) && !seenIds.has(ec.id)) {
        seenIds.add(ec.id);
        list.push({ id: ec.id, date: ec.date, amount: ec.amount, concept: ec.notes ? `Extra: ${ec.notes}` : 'Aportación extraordinaria', isHistorical: false });
      }
    }

    return list.sort((a, b) => b.date.localeCompare(a.date));
  }, [syndicate.monthlyPayments, syndicate.extraContributions]);

  const handleAddMonth = useCallback((event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const key = newMonthInput.trim();
    if (!/^\d{4}-\d{2}$/.test(key)) return;
    if (syndicate.months.includes(key)) return;
    onAddMonth(key);
    setNewMonthInput(todayISO().slice(0, 7));
  }, [isAdmin, newMonthInput, syndicate.months, onAddMonth]);

  const handleUpdateFee = useCallback((event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const fee = roundMoney(Number(feeInput));
    if (!Number.isFinite(fee) || fee <= 0) return;
    onUpdateFee(fee);
    setShowFeeModal(false);
  }, [isAdmin, feeInput, onUpdateFee]);

  const handleAddExtra = useCallback((event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const concept = extraForm.memberOrConcept.trim();
    const amount = roundMoney(Number(extraForm.amount));
    if (!concept || !Number.isFinite(amount) || amount <= 0) return;
    onAddExtra({ ...extraForm, memberOrConcept: concept, amount });
    setShowExtraModal(false);
    setExtraForm({ memberOrConcept: '', amount: 3, date: todayISO(), notes: '' });
  }, [isAdmin, extraForm, onAddExtra]);

  const handleAddMember = useCallback((event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const name = newMemberForm.name.trim();
    if (!name) return;
    if (syndicate.members.some((m) => m.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return;
    onAddMember({ name, notes: newMemberForm.notes.trim() });
    setShowMemberModal(false);
    setNewMemberForm({ name: '', notes: '' });
  }, [isAdmin, newMemberForm, syndicate.members, onAddMember]);

  return (
    <div className="space-y-6 min-w-0">
      <div className="relative flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        {/* Decoraciones navideñas */}
        <div className="absolute right-0 top-0 -translate-y-1/2 translate-x-1/2 opacity-20 pointer-events-none">
          <Gift className="w-10 h-10 text-rose-400/30" />
        </div>
        <div className="absolute left-0 bottom-0 -translate-y-1/2 -translate-x-1/2 opacity-15 pointer-events-none">
          <Snowflake className="w-8 h-8 text-blue-400/30" />
        </div>

        <div className="min-w-0 relative z-10">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white break-words flex items-center gap-2">
            {activeTab === 'socios' ? 'Alta, baja y detalle de socios' : 'Cuotas y aportaciones extras'}
            {activeTab === 'cuotas' && <Gift className="w-5 h-5 text-rose-400 animate-bounce-gentle" />}
            {activeTab === 'socios' && <Users className="w-5 h-5 text-emerald-400 animate-bounce-gentle" />}
          </h1>
          <p className="text-sm text-slate-400 break-words">
            {activeTab === 'socios'
              ? `${syndicate.members.length} socios · cuota de ${money(syndicate.monthlyFee)} · ${paidThisMonth.size} pagados en ${monthNameFromKey(activeMonth)}.`
              : `Tablero de ${monthNameFromKey(activeMonth)}: verde = pagada, rojo = pendiente. Cuota actual: `}
            {activeTab === 'cuotas' && <strong className="text-amber-300">{money(syndicate.monthlyFee)}</strong>}
            {activeTab === 'cuotas' && ' por socio.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={onShare} className="px-4 py-2 text-xs font-semibold text-emerald-300 bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-700/60 rounded-xl flex items-center gap-1.5 shrink-0">
            <Share2 className="w-4 h-4" /> Compartir
          </button>
          {isAdmin && (
            <>
              {activeTab === 'cuotas' && (
                <button onClick={() => { setFeeInput(syndicate.monthlyFee); setShowFeeModal(true); }} className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md flex items-center gap-1.5 shrink-0">
                  <Settings2 className="w-4 h-4" /> Modificar cuota
                </button>
              )}
              <button onClick={() => setShowExtraModal(true)} className="px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl shadow-md flex items-center gap-1.5 shrink-0">
                <Plus className="w-4 h-4" /> Aportación extra
              </button>
              <button onClick={() => setShowMemberModal(true)} className="px-4 py-2 text-xs font-semibold text-white bg-blue-500 hover:bg-blue-400 rounded-xl shadow-md flex items-center gap-1.5 shrink-0">
                <UserPlus className="w-4 h-4" /> Nuevo socio
              </button>
            </>
          )}
        </div>
      </div>

      {activeTab === 'cuotas' ? (
        <>
          {/* Selector de mes */}
          <div className="flex flex-wrap items-center gap-3">
        <select
          value={selectedMonth}
          onChange={(e) => onMonthChange(e.target.value)}
          className="px-3 py-2 text-sm bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500 flex-1 min-w-[180px]"
        >
          {syndicate.months.map((m) => (
            <option key={m} value={m}>{monthNameFromKey(m)}</option>
          ))}
        </select>
        {isAdmin && (
          <form onSubmit={handleAddMonth} className="flex items-center gap-2">
            <input
              type="month"
              value={newMonthInput}
              onChange={(e) => setNewMonthInput(e.target.value)}
              className="px-3 py-2 text-sm bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            <button type="submit" className="px-3 py-2 text-xs font-semibold text-white bg-emerald-500 hover:bg-emerald-400 rounded-lg flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Añadir mes
            </button>
          </form>
        )}
      </div>

      {/* Sub-navegación Cuotas / Socios */}
      <nav className="border-t border-slate-800/50 bg-slate-950/50 px-2 py-2">
        <div className="grid grid-cols-2 gap-2 max-w-7xl mx-auto">
          {['cuotas', 'socios'].map((tab) => {
            const active = activeTab === tab;
            const label = tab === 'cuotas' ? 'Cuotas' : 'Socios';
            const icon = tab === 'cuotas' ? <Calendar className="w-3.5 h-3.5" /> : <Users className="w-3.5 h-3.5" />;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => onTabChange(tab as 'cuotas' | 'socios')}
                className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-sm leading-tight text-center transition-colors ${
                  active
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 font-bold'
                    : 'bg-slate-900/70 text-slate-300 border-slate-800/80 font-medium hover:text-white'
                }`}
              >
                {icon}
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Resumen del mes */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Cuota del mes</div>
          <div className="text-2xl font-bold text-amber-300">{money(syndicate.monthlyFee)}</div>
        </div>
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Pagados</div>
          <div className="text-2xl font-bold text-emerald-300">{paidThisMonth.size} / {syndicate.members.length}</div>
        </div>
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Cuotas nuevas</div>
          <div className="text-2xl font-bold text-white">{money(freshMoneyThisMonth)}</div>
        </div>
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Extras este mes</div>
          <div className="text-2xl font-bold text-amber-300">{money(extrasThisMonth.reduce((s, e) => s + e.amount, 0))}</div>
        </div>
      </div>

      {/* Tabla de socios */}
      <div className="bg-slate-950/60 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left" role="table">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-900/50">
                <th className="px-4 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Socio</th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Estado</th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Importe</th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Fecha</th>
                {isAdmin && <th className="px-4 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Acción</th>}
              </tr>
            </thead>
            <tbody>
              {syndicate.members.map((member) => {
                const paid = paidThisMonth.has(member.id);
                const payment = syndicate.monthlyPayments.find((p) => p.month === activeMonth && p.memberId === member.id);
                const wasHistorical = initialHistoricalPayments.some((p) => p.month === activeMonth && p.memberId === member.id);
                return (
                  <tr key={member.id} className="border-b border-slate-800/50 hover:bg-slate-900/50 cursor-pointer">
                    <td className="px-4 py-3 font-medium text-white hover:text-amber-300" onClick={() => setSelectedMember(member)}>
                      <span className="flex items-center gap-1.5 underline-offset-2 hover:underline">
                        {member.name}
                        <span title="Ver histórico de aportaciones">
                          <History className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        </span>
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border whitespace-nowrap ${
                        paid ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      }`}>
                        {paid ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <Clock className="w-3.5 h-3.5 shrink-0" />}
                        {paid ? (wasHistorical ? 'Histórico' : `Pagado · ${money(payment?.amount ?? syndicate.monthlyFee)}`) : 'Pendiente'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-300 font-mono tabular-nums">{paid ? money(payment?.amount ?? syndicate.monthlyFee) : '—'}</td>
                    <td className="px-4 py-3 text-slate-400 text-sm">{paid ? formatDateShort(payment?.date ?? todayISO()) : '—'}</td>
                    {isAdmin && (
                      <td className="px-4 py-3">
                        <button
                          onClick={() => onTogglePayment(member.id)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1 ${
                            paid
                              ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25'
                              : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                          }`}
                        >
                          {paid ? <Clock className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                          {paid ? 'Marcar pendiente' : 'Marcar pagado'}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Aportaciones extras */}
      {(syndicate.extraContributions.length > 0 || isAdmin) && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-white">Aportaciones extras</h3>
            {isAdmin && <button onClick={() => setShowExtraModal(true)} className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Añadir</button>}
          </div>
          <div className="space-y-2">
            {syndicate.extraContributions
              .slice()
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((extra) => (
                <div key={extra.id} className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-white">{extra.memberOrConcept}</div>
                    <div className="text-xs text-slate-400">{formatDateShort(extra.date)} · {extra.notes || 'Sin notas'}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-amber-300 font-mono tabular-nums">+{money(extra.amount)}</span>
                    {isAdmin && (
                      <button onClick={() => onDeleteExtra(extra)} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-xl transition-colors" title="Eliminar" aria-label="Eliminar"><Trash2 className="w-4 h-4" /></button>
                    )}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

        </>
      ) : (
        <section className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {syndicate.members.map((member) => {
              const paid = paidThisMonth.has(member.id);
              const payments = getMemberPayments(member);
              return (
                <div key={member.id} className="min-w-0 bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-3 hover:border-slate-700 transition-colors">
                  <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-10 h-10 shrink-0 rounded-xl bg-gradient-to-br from-emerald-600/30 to-slate-800 border border-emerald-500/30 flex items-center justify-center font-bold text-white text-sm">
                        {member.name.slice(0, 2)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white break-words leading-tight">{member.name}</div>
                        <div className="text-xs text-slate-400 break-words">
                          {member.joinedDate > firstJoinedDate ? `Incorporación: ${formatDateShort(member.joinedDate)}` : 'Socio fundador'}
                        </div>
                      </div>
                    </div>
                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border shrink-0 ${
                      paid ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                    }`}>
                      {paid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                      {paid ? 'Al día' : 'Pendiente'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 bg-slate-900/60 rounded-xl p-3 text-xs">
                    <div>
                      <div className="text-slate-400">Total aportado</div>
                      <div className="text-base font-bold text-emerald-300 tabular-nums">{money(member.totalPaid)}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Movimientos</div>
                      <div className="text-base font-bold text-white tabular-nums">{payments.length}</div>
                    </div>
                  </div>
                  {member.notes && <p className="text-xs text-slate-400 break-words">{member.notes}</p>}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                    <button onClick={() => setSelectedMember(member)} className="px-2.5 py-1.5 text-xs font-medium text-slate-300 bg-slate-900 hover:bg-slate-800 hover:text-white rounded-lg border border-slate-800 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> Ver pagos ({payments.length})
                    </button>
                    {isAdmin && (
                      <button onClick={() => onDeleteMember(member)} className="px-2.5 py-1.5 text-xs font-medium text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 rounded-lg border border-rose-500/30 flex items-center gap-1.5">
                        <Trash2 className="w-3.5 h-3.5 shrink-0" /> Dar de baja
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {syndicate.members.length === 0 && (
            <p className="text-xs text-slate-500 italic">No hay socios registrados. Añade el primero con el botón «Nuevo socio».</p>
          )}
          <p className="text-[11px] text-slate-500">
            {memberCount} socios · cuota actual de {money(syndicate.monthlyFee)} · último mes controlado: {monthNameFromKey(latestMonth)}.
          </p>
        </section>
      )}

      {/* Modals */}
      {showFeeModal && (
        <Modal title="Modificar cuota mensual" subtitle={`Actual: ${money(syndicate.monthlyFee)} por socio`} onClose={() => setShowFeeModal(false)}>
          <form onSubmit={handleUpdateFee} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nueva cuota (€)</label>
              <input type="number" step="0.01" min="0" value={feeInput} onChange={(e) => setFeeInput(Number(e.target.value))} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowFeeModal(false)} className="px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg">Cancelar</button>
              <button type="submit" className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg">Guardar</button>
            </div>
          </form>
        </Modal>
      )}

      {showExtraModal && (
        <Modal title="Nueva aportación extra" onClose={() => setShowExtraModal(false)}>
          <form onSubmit={handleAddExtra} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Socio o concepto</label>
              <input type="text" value={extraForm.memberOrConcept} onChange={(e) => setExtraForm({ ...extraForm, memberOrConcept: e.target.value })} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" placeholder="Ej: LETI, reparación, etc." />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Importe (€)</label>
                <input type="number" step="0.01" min="0.01" value={extraForm.amount} onChange={(e) => setExtraForm({ ...extraForm, amount: Number(e.target.value) })} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Fecha</label>
                <input type="date" value={extraForm.date} onChange={(e) => setExtraForm({ ...extraForm, date: e.target.value })} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Notas</label>
              <textarea value={extraForm.notes} onChange={(e) => setExtraForm({ ...extraForm, notes: e.target.value })} rows={2} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" placeholder="Opcional" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowExtraModal(false)} className="px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg">Cancelar</button>
              <button type="submit" className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg">Guardar</button>
            </div>
          </form>
        </Modal>
      )}

      {showMemberModal && (
        <Modal title="Nuevo socio" onClose={() => setShowMemberModal(false)}>
          <form onSubmit={handleAddMember} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nombre</label>
              <input type="text" value={newMemberForm.name} onChange={(e) => setNewMemberForm({ ...newMemberForm, name: e.target.value })} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" placeholder="Nombre del socio" />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Notas</label>
              <textarea value={newMemberForm.notes} onChange={(e) => setNewMemberForm({ ...newMemberForm, notes: e.target.value })} rows={2} className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-amber-500" placeholder="Opcional" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowMemberModal(false)} className="px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg">Cancelar</button>
              <button type="submit" className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-500 hover:bg-blue-400 rounded-lg">Añadir</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal Detalle de Socio */}
      {selectedMember && (
        <Modal
          title={`Histórico de ${selectedMember.name}`}
          subtitle={`Se incorporó: ${formatDateShort(selectedMember.joinedDate)} · Total aportado: ${money(selectedMember.totalPaid)}`}
          icon={<Users className="w-5 h-5 text-blue-400" />}
          onClose={() => setSelectedMember(null)}
          width="max-w-xl"
        >
          <div className="space-y-3 max-h-[60vh] overflow-y-auto">
            {(() => {
              const payments = getMemberPayments(selectedMember);
              if (payments.length === 0) {
                return <p className="text-xs text-slate-400 text-center py-4">No hay movimientos registrados.</p>;
              }
              return (
                <>
                  <div className="hidden sm:flex items-center gap-2 text-xs font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800 pb-2">
                    <div className="flex-1">Concepto</div>
                    <div className="w-28 text-right">Importe</div>
                    <div className="w-24 text-right">Fecha</div>
                    <div className="w-20 text-center">Tipo</div>
                  </div>
                  {payments.map((p) => (
                    <div key={p.id} className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 text-sm border-b border-slate-800/50 py-2.5 last:border-0">
                      <div className="flex-1 min-w-0 text-white break-words leading-snug">{p.concept}</div>
                      <div className="flex items-center gap-3 sm:gap-2">
                        <div className="font-mono tabular-nums text-emerald-300 font-semibold sm:font-normal sm:w-28 sm:text-right">+{money(p.amount)}</div>
                        <div className="text-slate-400 text-xs sm:w-24 sm:text-right">{formatDateShort(p.date)}</div>
                        <div className="sm:w-20 sm:text-center ml-auto sm:ml-0">
                          <span className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            p.isHistorical
                              ? 'bg-slate-700/50 text-slate-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}>
                            {p.isHistorical ? 'Histórico' : 'Actual'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                  <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-400">Total aportado:</span>
                    <span className="font-bold text-emerald-300 font-mono tabular-nums">{money(selectedMember.totalPaid)}</span>
                  </div>
                </>
              );
            })()}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-800">
            {isAdmin ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => {
                    setExtraForm({ memberOrConcept: selectedMember.name, amount: 3, date: todayISO(), notes: '' });
                    setSelectedMember(null);
                    setShowExtraModal(true);
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Añadir extra
                </button>
                <button
                  onClick={() => {
                    const member = selectedMember;
                    setSelectedMember(null);
                    onDeleteMember(member);
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 rounded-xl flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Dar de baja
                </button>
              </div>
            ) : <div />}
            <button onClick={() => setSelectedMember(null)} className="px-4 py-2 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-xl">Cerrar</button>
          </div>
        </Modal>
      )}

      {/* Animaciones navideñas definidas globalmente en ChristmasIntro */}
    </div>
  );
}