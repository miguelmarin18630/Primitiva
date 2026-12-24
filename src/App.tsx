/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowDownRight, ArrowUpRight, Calendar, Camera, CheckCircle2, ChevronDown, Clock,
  DollarSign, Download, ExternalLink, Eye, Filter, History, PartyPopper, Plus, RefreshCw, Settings2, Share2, Shield,
  ShieldCheck, Sparkles, Trash2, Trophy, Unlock, Upload, UserPlus, Users, Wallet, X,
  Image as ImageIcon,
} from 'lucide-react';
import {
  createInitialSyndicateData,
  type BetLine,
  type DrawRecord,
  type ExtraContribution,
  type FixedQuery,
  type Member,
  type MonthlyPaymentRecord,
  type SyndicateData,
  type WinningCombination,
} from './data/initialSyndicateData';
import {
  apiFetch, AuthError, authenticateAdmin, authenticateSocio, changeAdminPin, clearAuth, loadAuth, saveAuth, type Auth,
} from './lib/api';
import {
  applyAutomaticDrawPrize, betLinesCost, computeMonthlyData, computeTotals, drawBetLines, evaluateDrawPrize,
  formatDateShort, isPrimitivaDrawDay, isValidWinningCombination, memberHistoricalPaid, memberTotalContributed,
  money, monthNameFromKey, nextDrawIndex, nextPrimitivaDrawDate, normalizeBetLines, normalizeSyndicate,
  paidMembersInMonth, roundMoney, sanitizeTicketExtraction, todayISO, upcomingPrimitivaDrawDates, weekdayFromDate,
} from './lib/finance';
import { dueDrawsWithoutOfficial, isDrawDueForOfficial, isDrawInPlay } from './lib/results';
import { useSyncedSyndicate } from './hooks/useSyncedSyndicate';
import { CombinationComparison, Modal, StatCard, ToastStack, type Toast } from './components/ui';
import { PwaInstallPrompt } from './components/PwaInstallPrompt';
import { DrawCard } from './components/DrawCard';
import { PrizeCelebrationModal } from './components/PrizeCelebrationModal';
import { ChristmasIntro } from './components/ChristmasIntro';
import { ChristmasSnowfall } from './components/ChristmasSnowfall';

export type Tab = 'resumen' | 'cuotas' | 'socios' | 'sorteos' | 'meses' | 'reparto' | 'ai';
export type BetStrategy = 'reduced' | 'gauss' | 'balanced' | 'highlow' | 'hot' | 'cold' | 'antidates';

const TABS: { id: Tab; label: string; short: string }[] = [
  { id: 'resumen', label: 'Resumen General', short: 'Resumen' },
  { id: 'cuotas', label: 'Cuotas y Extras', short: 'Cuotas' },
  { id: 'socios', label: 'Socios', short: 'Socios' },
  { id: 'sorteos', label: 'Sorteos y Boletos', short: 'Sorteos' },
  { id: 'meses', label: 'Arrastre de Meses', short: 'Meses' },
  { id: 'reparto', label: 'Reparto y Ganancias', short: 'Reparto' },
  { id: 'ai', label: 'Asistente IA', short: 'IA' },
];

const MAX_TICKET_BYTES = 16 * 1024 * 1024;
const LAST_CELEBRATED_PRIZE_KEY = 'penya_last_celebrated_prize_v2';
const emptyWinningForm = {
  n1: 1, n2: 2, n3: 3, n4: 4, n5: 5, n6: 6,
  complementario: 7, reintegro: 0, joker: '',
};

/** Traduce el fallo real de la lectura IA (sesión, configuración o red) a un mensaje útil. */
function describeAiError(error: unknown): string {
  if (error instanceof AuthError) {
    return 'Tu sesión ha caducado. Vuelve a identificarte y repite la foto; mientras tanto puedes introducir las apuestas a mano.';
  }
  const message = error instanceof Error ? error.message.trim() : '';
  if (/GEMINI_API_KEY|clave de Gemini/i.test(message)) {
    return 'La lectura IA no está configurada en el servidor (falta GEMINI_API_KEY). La foto queda guardada y puedes introducir las apuestas a mano.';
  }
  if (message && !/failed to fetch|networkerror|load failed|fetch failed/i.test(message)) {
    return `No se pudo leer el boleto con IA: ${message} La foto queda guardada y puedes introducir las apuestas a mano.`;
  }
  return 'No se pudo conectar con el servicio de IA. La foto queda guardada y puedes introducir las apuestas a mano.';
}

export default function App() {
  // ---------- Sesión: el rol lo decide el token firmado por el servidor ----------
  const [auth, setAuth] = useState<Auth | null>(() => loadAuth());
  const authRef = useRef(auth);

  const updateAuth = useCallback((next: Auth | null) => {
    authRef.current = next;
    setAuth(next);
    if (next) saveAuth(next);
    else clearAuth();
  }, []);

  const [toasts, setToasts] = useState<Toast[]>([]);
  const showToast = useCallback((type: Toast['type'], message: string, title?: string) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, message, title }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4500);
  }, []);
  const removeToast = useCallback((id: string) => setToasts((prev) => prev.filter((t) => t.id !== id)), []);

  const onAuthError = useCallback(() => {
    updateAuth(null);
    showToast('error', 'Tu sesión ha caducado. Vuelve a identificarte.', 'Sesión caducada');
  }, [showToast, updateAuth]);

  const getAuth = useCallback(() => authRef.current, []);
  const { syndicate, permissions, isSyncing, hasSyncedFromServer, lastSyncTime, serverError, addDraw, commit, updatePermissions, refresh } = useSyncedSyndicate({ getAuth, onAuthError });

  const isAdmin = auth?.role === 'admin';
  const canAddBets = isAdmin || permissions.sociosCanAddBets;
  const canDeleteDraw = (draw: DrawRecord) => isAdmin || (canAddBets && draw.createdBy === 'socio');
  const memberCount = Math.max(syndicate.members.length, 1);

  // Un socio necesita su propio token para las acciones que tiene permitidas.
  const ensureSocioAuth = useCallback(async (force = false): Promise<Auth | null> => {
    if (!force && authRef.current) return authRef.current;
    try {
      const socioAuth = await authenticateSocio();
      updateAuth(socioAuth);
      return socioAuth;
    } catch {
      showToast('error', 'No se pudo iniciar la sesión de socio.', 'Acceso');
      return null;
    }
  }, [showToast, updateAuth]);

  // ---------- Interfaces ----------
  const [activeTab, setActiveTab] = useState<Tab>('resumen');
  const [showAdminPinModal, setShowAdminPinModal] = useState(false);
  const [adminPinInput, setAdminPinInput] = useState('');
  const [adminPinError, setAdminPinError] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);

  const [showNewDrawModal, setShowNewDrawModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [selectedMemberForHistory, setSelectedMemberForHistory] = useState<Member | null>(null);
  const [showDistributeModal, setShowDistributeModal] = useState(false);
  const [copiedNotification, setCopiedNotification] = useState(false);
  const [viewingTicketDraw, setViewingTicketDraw] = useState<DrawRecord | null>(null);
  const [extractingDrawId, setExtractingDrawId] = useState<string | null>(null);
  const [editingWinningDraw, setEditingWinningDraw] = useState<DrawRecord | null>(null);
  const [editingCombinationKind, setEditingCombinationKind] = useState<'bet' | 'official'>('bet');
  const [editingBetLine, setEditingBetLine] = useState(1);
  const [betLinesDraft, setBetLinesDraft] = useState<BetLine[]>([]);
  const [isRefreshingResults, setIsRefreshingResults] = useState(false);
  const [newDrawAlert, setNewDrawAlert] = useState<DrawRecord | null>(null);
  const [highlightedDrawId, setHighlightedDrawId] = useState<string | null>(null);
  const [celebrationDraw, setCelebrationDraw] = useState<DrawRecord | null>(null);
  const [showChristmasIntro, setShowChristmasIntro] = useState(true);
  const [clockTick, setClockTick] = useState(0);
  const knownDrawIdsRef = useRef<Set<string> | null>(null);
  const celebratedDrawIdRef = useRef<string | null>(null);

  const [winningForm, setWinningForm] = useState({ ...emptyWinningForm });
  const [editingPrizeInput, setEditingPrizeInput] = useState<string>('');
  const [drawMonthFilter, setDrawMonthFilter] = useState('all');
  const [onlyPrizesFilter, setOnlyPrizesFilter] = useState(false);

  const [newDrawDate, setNewDrawDate] = useState(() => nextPrimitivaDrawDate());
  const [newDrawNumBets, setNewDrawNumBets] = useState(5);
  const [newDrawLines, setNewDrawLines] = useState<{ line: number; numbers: (number | '')[] }[]>(() =>
    Array.from({ length: 5 }, (_, i) => ({
      line: i + 1,
      numbers: ['', '', '', '', '', ''],
    }))
  );
  const [newDrawReintegro, setNewDrawReintegro] = useState<number | ''>(0);
  const [newDrawJoker, setNewDrawJoker] = useState('');
  const [newDrawTicketImage, setNewDrawTicketImage] = useState<string | null>(null);
  const [isExtractingTicket, setIsExtractingTicket] = useState(false);
  const [isSavingDraw, setIsSavingDraw] = useState(false);
  const savingDrawRef = useRef(false);
  const [extractionStatus, setExtractionStatus] = useState<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null);
  const [previewingNewTicket, setPreviewingNewTicket] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const [distributeType, setDistributeType] = useState<'premios' | 'caja' | 'custom'>('caja');
  const [customDistributeAmount, setCustomDistributeAmount] = useState(50);
  const [showCalculateBetModal, setShowCalculateBetModal] = useState(false);
  const [calcBetCount, setCalcBetCount] = useState(5);
  const [calcBetStrategy, setCalcBetStrategy] = useState<BetStrategy>('reduced');
  const [showReintegrosModal, setShowReintegrosModal] = useState(false);
  const [showStatsRangeModal, setShowStatsRangeModal] = useState(false);

  // ---------- Cuotas mensuales, extras y alta/baja de socios ----------
  const [selectedMonth, setSelectedMonth] = useState(() => todayISO().slice(0, 7));
  const [newMonthInput, setNewMonthInput] = useState(() => todayISO().slice(0, 7));
  const [showFeeModal, setShowFeeModal] = useState(false);
  const [feeInput, setFeeInput] = useState(5);
  const [showExtraModal, setShowExtraModal] = useState(false);
  const [extraForm, setExtraForm] = useState({
    memberOrConcept: '', amount: 3, date: todayISO(), notes: '',
  });
  const [showMemberModal, setShowMemberModal] = useState(false);
  const [newMemberForm, setNewMemberForm] = useState({ name: '', notes: '' });

  const [aiResponse, setAiResponse] = useState('');
  const [showFixedQueryModal, setShowFixedQueryModal] = useState(false);
  const [fixedQueryForm, setFixedQueryForm] = useState({ title: '', description: '', result: '' });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [targetDrawIdForUpload, setTargetDrawIdForUpload] = useState<string | null>(null);

  // ---------- Cálculos derivados ----------
  const totals = useMemo(() => computeTotals(syndicate), [syndicate]);
  const introMemberNames = useMemo(() => syndicate.members.map((m) => m.name), [syndicate.members]);
  const handleChristmasIntroComplete = useCallback(() => setShowChristmasIntro(false), []);
  const monthlyData = useMemo(() => computeMonthlyData(syndicate, totals), [syndicate, totals]);
  const availableMonths = useMemo(() => {
    const keys = new Set<string>();
    syndicate.draws.forEach((d) => keys.add(d.date.slice(0, 7)));
    syndicate.extraPrizes.forEach((p) => keys.add(p.date.slice(0, 7)));
    syndicate.extraContributions.forEach((e) => keys.add(e.date.slice(0, 7)));
    syndicate.monthlyPayments.forEach((p) => keys.add(p.date.slice(0, 7)));
    syndicate.distributions.forEach((d) => keys.add(d.date.slice(0, 7)));
    return [...keys].sort((a, b) => b.localeCompare(a));
  }, [syndicate]);

  // Mes visible en el tablero: el seleccionado si existe, si no el último controlado.
  const activeMonth = syndicate.months.includes(selectedMonth)
    ? selectedMonth
    : syndicate.months[syndicate.months.length - 1] ?? todayISO().slice(0, 7);
  const latestMonth = syndicate.months[syndicate.months.length - 1] ?? activeMonth;
  const paidThisMonth = useMemo(() => paidMembersInMonth(syndicate, activeMonth), [syndicate, activeMonth]);
  const paymentsThisMonth = useMemo(
    () => syndicate.monthlyPayments.filter((p) => p.month === activeMonth),
    [syndicate.monthlyPayments, activeMonth],
  );
  const freshMoneyThisMonth = roundMoney(
    paymentsThisMonth.filter((p) => !p.historical).reduce((acc, p) => acc + p.amount, 0),
  );
  const initialHistoricalPayments = useMemo(
    () => createInitialSyndicateData().monthlyPayments.filter((p) => p.historical),
    [],
  );

  const isPaidInMonth = (memberId: string, monthKey = activeMonth): boolean => {
    const paid = monthKey === activeMonth ? paidThisMonth : paidMembersInMonth(syndicate, monthKey);
    return paid.has(memberId);
  };

  /** Agrupa el histórico arrastrado y todas las cuotas y extras registrados con fecha e importe exactos. */
  const getMemberPayments = useCallback((member: Member) => {
    const list: { id: string; date: string; amount: number; concept: string; isHistorical?: boolean; includedInBaseHistorical?: boolean }[] = [];
    const seenIds = new Set<string>();

    // 1. Pagos históricos base del socio
    for (const p of member.paymentsHistory) {
      if (!seenIds.has(p.id)) {
        seenIds.add(p.id);
        list.push({
          id: p.id,
          date: p.date,
          amount: p.amount,
          concept: p.concept || 'Aportación inicial (histórico)',
          isHistorical: true,
        });
      }
    }

    // 2. Pagos de cuotas mensuales registrados en syndicate.monthlyPayments
    for (const mp of syndicate.monthlyPayments) {
      if (mp.memberId === member.id && !seenIds.has(mp.id)) {
        seenIds.add(mp.id);
        list.push({
          id: mp.id,
          date: mp.date,
          amount: mp.amount,
          concept: `Cuota mensual ${monthNameFromKey(mp.month)}`,
          isHistorical: !!mp.historical,
          includedInBaseHistorical: !!mp.historical,
        });
      }
    }

    // 3. Aportaciones extraordinarias de este socio en syndicate.extraContributions
    const nameLower = member.name.trim().toLowerCase();
    for (const ec of syndicate.extraContributions) {
      if (
        (ec.memberOrConcept.trim().toLowerCase() === nameLower || ec.memberOrConcept === member.id) &&
        !seenIds.has(ec.id)
      ) {
        seenIds.add(ec.id);
        list.push({
          id: ec.id,
          date: ec.date,
          amount: ec.amount,
          concept: ec.notes ? `Extra: ${ec.notes}` : 'Aportación extraordinaria',
          isHistorical: false,
        });
      }
    }

    return list.sort((a, b) => b.date.localeCompare(a.date));
  }, [syndicate.monthlyPayments, syndicate.extraContributions]);

  const filteredDraws = useMemo(
    () => syndicate.draws
      .filter((d) => {
        if (onlyPrizesFilter && d.prizeWon <= 0) return false;
        if (drawMonthFilter !== 'all' && !d.date.startsWith(drawMonthFilter)) return false;
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.index - a.index),
    [syndicate.draws, drawMonthFilter, onlyPrizesFilter],
  );

  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const inPlayDraws = useMemo(() => {
    void clockTick;
    return syndicate.draws
      .filter((draw) => isDrawInPlay(draw))
      .sort((a, b) => a.date.localeCompare(b.date) || a.index - b.index);
  }, [syndicate.draws, clockTick]);

  const duePendingDraws = useMemo(() => {
    void clockTick;
    return dueDrawsWithoutOfficial(syndicate);
  }, [syndicate, clockTick]);

  const prizeDraws = useMemo(
    () => syndicate.draws.filter((draw) => draw.prizeWon > 0).sort((a, b) => b.date.localeCompare(a.date) || b.index - a.index),
    [syndicate.draws],
  );

  const officialDraws = useMemo(
    () =>
      syndicate.draws
        .filter((draw) => draw.officialCombination || draw.prizeWon > 0)
        .sort((a, b) => b.date.localeCompare(a.date) || b.index - a.index),
    [syndicate.draws],
  );

  const celebratedCandidateDraws = useMemo(
    () =>
      officialDraws.filter(
        (draw) => draw.prizeWon > 0 || (draw.officialCombination && evaluateDrawPrize(draw).variableCategories.length > 0),
      ),
    [officialDraws],
  );

  const markCelebrationSeen = useCallback((draw: DrawRecord) => {
    celebratedDrawIdRef.current = draw.id;
    try {
      localStorage.setItem(LAST_CELEBRATED_PRIZE_KEY, JSON.stringify({ id: draw.id, date: draw.date }));
    } catch {
      // Ignorar si el almacenamiento local no está disponible.
    }
  }, []);

  /** Celebración festiva única por sorteo premiado: sólo se marca como vista cuando el socio la cierra o interactúa con ella. */
  useEffect(() => {
    if (!hasSyncedFromServer || showChristmasIntro) return;
    const latestWinning = celebratedCandidateDraws[0];
    if (!latestWinning) return;
    if (celebratedDrawIdRef.current === latestWinning.id) return;

    let saved: { id?: string; date?: string } | null = null;
    try {
      const raw = localStorage.getItem(LAST_CELEBRATED_PRIZE_KEY);
      if (raw) saved = JSON.parse(raw) as { id?: string; date?: string };
    } catch {
      saved = null;
    }

    if (!saved?.id) {
      // Primera apertura con esta función: celebra si el último sorteo celebrado tiene premio; si no, registra sin molestar.
      const latestOfficial = officialDraws[0];
      if (latestOfficial && latestOfficial.id === latestWinning.id) {
        celebratedDrawIdRef.current = latestWinning.id;
        setCelebrationDraw(latestWinning);
      } else {
        markCelebrationSeen(latestWinning);
      }
      return;
    }

    const savedDate = typeof saved.date === 'string' ? saved.date : '';
    if (latestWinning.id !== saved.id && latestWinning.date >= savedDate) {
      celebratedDrawIdRef.current = latestWinning.id;
      setCelebrationDraw(latestWinning);
    } else {
      celebratedDrawIdRef.current = latestWinning.id;
    }
  }, [hasSyncedFromServer, showChristmasIntro, celebratedCandidateDraws, officialDraws, markCelebrationSeen]);

  /** Aviso en pantalla para todos los jugadores cuando aparece un boleto nuevo. */
  useEffect(() => {
    const ids = new Set(syndicate.draws.map((draw) => draw.id));
    if (knownDrawIdsRef.current === null) {
      knownDrawIdsRef.current = ids;
      return;
    }
    const fresh = syndicate.draws.filter((draw) => !knownDrawIdsRef.current!.has(draw.id));
    knownDrawIdsRef.current = ids;
    if (fresh.length === 0) return;
    const latest = [...fresh].sort((a, b) => b.index - a.index)[0];
    if (!isDrawInPlay(latest)) return;
    setNewDrawAlert(latest);
    showToast(
      'info',
      `Nuevo boleto de la peña: sorteo #${latest.index} (${latest.displayDate}) por ${money(latest.betCost)}.`,
      'Aviso para los jugadores',
    );
  }, [syndicate.draws, showToast]);

  const visibleNewDrawAlert = useMemo(() => {
    void clockTick;
    if (!newDrawAlert) return null;
    const latestState = syndicate.draws.find((draw) => draw.id === newDrawAlert.id) ?? newDrawAlert;
    return isDrawInPlay(latestState) ? latestState : null;
  }, [newDrawAlert, syndicate.draws, clockTick]);

  const perMember = useCallback((amount: number) => roundMoney(amount / memberCount), [memberCount]);
  const firstJoinedDate = useMemo(
    () => syndicate.members.reduce((min, m) => (m.joinedDate < min ? m.joinedDate : min), syndicate.members[0]?.joinedDate || todayISO()),
    [syndicate.members],
  );

  // ---------- Acciones ----------
  const handleResetToRealData = async () => {
    if (!isAdmin || !confirm('¿Restablecer todos los datos a la configuración inicial de la peña?')) return;
    const ok = await commit(() => createInitialSyndicateData(), 'all', { replaceAll: true });
    if (ok) showToast('success', 'Datos restablecidos con éxito.', 'Datos Restaurados');
    else showToast('error', 'No se pudieron restablecer los datos en el servidor.');
  };

  const handleToggleSociosAddBets = async (value: boolean) => {
    if (!isAdmin) return;
    const ok = await updatePermissions({ sociosCanAddBets: value });
    showToast(
      ok ? 'success' : 'error',
      ok
        ? value
          ? 'Los socios ya pueden registrar apuestas y subir boletos.'
          : 'Solo el administrador puede registrar apuestas.'
        : 'No se pudo actualizar el permiso en el servidor.',
      'Permisos Actualizados',
    );
  };

  const handleChangeAdminPin = async (event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin || !auth) return;
    const newPin = newPinInput.trim();
    if (newPin.length < 4) {
      showToast('error', 'El nuevo PIN debe tener al menos 4 caracteres.', 'Error en PIN');
      return;
    }
    if (!currentPinInput.trim()) {
      showToast('error', 'Introduce el PIN actual para poder cambiarlo.', 'Error en PIN');
      return;
    }
    try {
      const nextAuth = await changeAdminPin(currentPinInput.trim(), newPin, auth);
      updateAuth(nextAuth || auth);
      setNewPinInput('');
      setCurrentPinInput('');
      showToast('success', 'PIN de administrador actualizado. Las sesiones anteriores han quedado cerradas.', 'Seguridad Actualizada');
    } catch (error: any) {
      showToast('error', error.message || 'No se pudo cambiar el PIN.', 'Error en PIN');
    }
  };

  const generateRandomBetNumbers = (): number[] => {
    const nums = new Set<number>();
    while (nums.size < 6) {
      nums.add(Math.floor(Math.random() * 49) + 1);
    }
    return [...nums].sort((a, b) => a - b);
  };

  const handleFillLineRandom = (lineIdx: number) => {
    const randoms = generateRandomBetNumbers();
    setNewDrawLines((prev) => {
      const next = [...prev];
      next[lineIdx] = { ...next[lineIdx], numbers: randoms };
      return next;
    });
  };

  const handleFillAllRandom = () => {
    setNewDrawLines((prev) =>
      prev.map((l) => ({ ...l, numbers: generateRandomBetNumbers() }))
    );
  };

  const handleClearLine = (lineIdx: number) => {
    setNewDrawLines((prev) => {
      const next = [...prev];
      next[lineIdx] = { ...next[lineIdx], numbers: ['', '', '', '', '', ''] };
      return next;
    });
  };

  const handleSetNumBets = (count: number) => {
    const target = Math.max(1, Math.min(8, count));
    setNewDrawNumBets(target);
    setNewDrawLines((prev) => {
      if (prev.length === target) return prev;
      if (prev.length < target) {
        const added = Array.from({ length: target - prev.length }, (_, i) => ({
          line: prev.length + i + 1,
          numbers: ['', '', '', '', '', ''] as (number | '')[],
        }));
        return [...prev, ...added];
      }
      return prev.slice(0, target);
    });
  };

  const handleLineNumberChange = (lineIdx: number, numIdx: number, val: string) => {
    const digits = val.replace(/\D/g, '');
    const nextLines = [...newDrawLines];
    const targetLine = { ...nextLines[lineIdx], numbers: [...nextLines[lineIdx].numbers] };

    if (digits === '') {
      targetLine.numbers[numIdx] = '';
      nextLines[lineIdx] = targetLine;
      setNewDrawLines(nextLines);
      return;
    }

    const num = parseInt(digits, 10);
    targetLine.numbers[numIdx] = num > 49 ? Math.min(49, num) : num;
    nextLines[lineIdx] = targetLine;
    setNewDrawLines(nextLines);

    if ((digits.length >= 2 || num >= 5) && numIdx < 5) {
      const nextInput = document.getElementById(`draw-line-${lineIdx}-num-${numIdx + 1}`);
      nextInput?.focus();
    }
  };

  const handleLineNumberKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, lineIdx: number, numIdx: number) => {
    if (e.key === 'Backspace' && newDrawLines[lineIdx]?.numbers[numIdx] === '' && numIdx > 0) {
      document.getElementById(`draw-line-${lineIdx}-num-${numIdx - 1}`)?.focus();
    } else if (e.key === 'ArrowRight' && numIdx < 5) {
      document.getElementById(`draw-line-${lineIdx}-num-${numIdx + 1}`)?.focus();
    } else if (e.key === 'ArrowLeft' && numIdx > 0) {
      document.getElementById(`draw-line-${lineIdx}-num-${numIdx - 1}`)?.focus();
    }
  };

  const processTicketWithAi = async (dataUrl: string) => {
    setIsExtractingTicket(true);
    setExtractionStatus({ type: 'warning', message: 'Leyendo boleto y extrayendo apuestas con IA...' });
    // La lectura IA exige sesión válida: si el socio aún no tiene token, se crea aquí.
    const session = await ensureSocioAuth();
    if (!session) {
      setIsExtractingTicket(false);
      setExtractionStatus({
        type: 'warning',
        message: 'No se pudo abrir una sesión para leer la foto. Vuelve a identificarte o introduce las apuestas a mano.',
      });
      return;
    }
    try {
      const response = await apiFetch(
        '/api/gemini/extract-ticket',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageBase64: dataUrl }),
        },
        session,
      );
      const result = await response.json();
      if (!result.success || !result.data) {
        setExtractionStatus({
          type: 'warning',
          message: result.error || 'Foto guardada. No se pudieron extraer las apuestas automáticamente. Puedes introducirlas manualmente abajo.',
        });
        return;
      }
      const extracted = sanitizeTicketExtraction(result.data);
      if (extracted.date) setNewDrawDate(extracted.date);
      if (extracted.reintegro !== undefined) setNewDrawReintegro(extracted.reintegro);
      if (extracted.jokerPlayed === true && extracted.joker) {
        setNewDrawJoker(extracted.joker);
      } else {
        setNewDrawJoker('');
      }

      if (extracted.lines && extracted.lines.length > 0) {
        const count = extracted.lines.length;
        setNewDrawNumBets(count);
        setNewDrawLines(extracted.lines.map((l, i) => ({
          line: i + 1,
          numbers: [...l.numbers],
        })));
        setExtractionStatus({
          type: 'success',
          message: `¡Lectura IA completada: ${count} apuesta${count > 1 ? 's' : ''}${extracted.reintegro !== undefined ? ` y reintegro ${extracted.reintegro}` : ''} identificados! Puedes revisar o corregir cualquier número abajo.`,
        });
        showToast('success', `Detectadas ${count} apuestas en el boleto.`, 'Boleto Leído con IA');
      } else if (extracted.winningCombination) {
        setNewDrawNumBets(1);
        setNewDrawLines([{ line: 1, numbers: [...extracted.winningCombination.numbers] }]);
        setExtractionStatus({
          type: 'warning',
          message: 'Se identificó 1 apuesta en el boleto. Comprueba los números o añade más líneas abajo.',
        });
      } else {
        setExtractionStatus({
          type: 'warning',
          message: 'Foto adjuntada. No se pudieron reconocer los números con suficiente nitidez. Rellena los números manualmente en las casillas.',
        });
      }
    } catch (err: any) {
      if (err instanceof AuthError) updateAuth(null);
      setExtractionStatus({
        type: 'warning',
        message: describeAiError(err),
      });
    } finally {
      setIsExtractingTicket(false);
    }
  };

  /** Comprime fotos grandes del móvil (~4-8 MB) a ~150 KB nítidos para IA y Cloudflare SQLite. */
  const compressImageToDataUrl = (source: File | string): Promise<string> =>
    new Promise((resolve, reject) => {
      const loadFromUrl = (url: string, revoke?: boolean) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            const maxDim = 1200;
            let { width, height } = img;
            if (width > maxDim || height > maxDim) {
              const scale = maxDim / Math.max(width, height);
              width = Math.round(width * scale);
              height = Math.round(height * scale);
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas no disponible');
            ctx.drawImage(img, 0, 0, width, height);
            const compressed = canvas.toDataURL('image/jpeg', 0.78);
            if (revoke) URL.revokeObjectURL(url);
            resolve(compressed);
          } catch {
            if (revoke) URL.revokeObjectURL(url);
            if (typeof source === 'string') {
              resolve(source);
            } else {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
              reader.readAsDataURL(source);
            }
          }
        };
        img.onerror = () => {
          if (revoke) URL.revokeObjectURL(url);
          if (typeof source === 'string' && source.startsWith('data:')) {
            resolve(source);
          } else {
            reject(new Error('No se pudo cargar la imagen del boleto.'));
          }
        };
        img.src = url;
      };

      if (typeof source === 'string') {
        loadFromUrl(source, false);
      } else {
        const objectUrl = URL.createObjectURL(source);
        loadFromUrl(objectUrl, true);
      }
    });

  const handleTicketPhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > MAX_TICKET_BYTES) {
      showToast('error', 'Selecciona una imagen de menos de 16 MB.');
      return;
    }
    try {
      const dataUrl = await compressImageToDataUrl(file);
      if (!dataUrl) return;
      setNewDrawTicketImage(dataUrl);
      setExtractionStatus(null);
      await processTicketWithAi(dataUrl);
    } catch {
      showToast('error', 'No se pudo procesar la foto del boleto.');
    }
  };

  const openNewDrawModal = (presetLines?: BetLine[] | unknown) => {
    const lines = Array.isArray(presetLines) ? (presetLines as BetLine[]) : undefined;
    const date = nextPrimitivaDrawDate();
    setNewDrawDate(date);
    const count = lines?.length ? lines.length : Math.min(8, Math.max(1, syndicate.costPerDraw || 5));
    setNewDrawNumBets(count);
    if (lines?.length) {
      setNewDrawLines(lines.map((l, i) => ({
        line: i + 1,
        numbers: [...l.numbers],
      })));
      if (lines[0]?.reintegro !== undefined) {
        setNewDrawReintegro(lines[0].reintegro);
      }
    } else {
      setNewDrawLines(
        Array.from({ length: count }, (_, i) => ({
          line: i + 1,
          numbers: ['', '', '', '', '', ''] as (number | '')[],
        }))
      );
      setNewDrawReintegro(0);
    }
    setNewDrawJoker('');
    setNewDrawTicketImage(null);
    setIsExtractingTicket(false);
    setExtractionStatus(null);
    setShowNewDrawModal(true);
  };

  const handleCreateDraw = async (event: FormEvent) => {
    event.preventDefault();
    if (savingDrawRef.current) return;
    if (!canAddBets) {
      showToast('error', 'El administrador no ha habilitado el permiso para añadir apuestas.');
      return;
    }

    const parsedLines: BetLine[] = [];
    for (const item of newDrawLines) {
      const validNums = item.numbers
        .map(Number)
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 49);
      const uniqueNums = [...new Set(validNums)].sort((a, b) => a - b);
      if (uniqueNums.length !== 6) {
        showToast(
          'error',
          `La apuesta #${item.line} debe tener exactamente 6 números distintos entre 1 y 49.`,
          'Apuesta incompleta',
        );
        return;
      }
      parsedLines.push({
        line: item.line,
        numbers: uniqueNums,
        reintegro: newDrawReintegro !== '' ? Number(newDrawReintegro) : undefined,
      });
    }

    if (parsedLines.length === 0) {
      showToast('error', 'Debe haber al menos una apuesta.', 'Sin apuestas');
      return;
    }

    const linesSignature = parsedLines.map((line) => line.numbers.join(',')).join('|');
    const identicalExisting = syndicate.draws.find((draw) => {
      if (draw.date !== newDrawDate) return false;
      const existingSig = drawBetLines(draw).map((line) => line.numbers.join(',')).join('|');
      return existingSig === linesSignature;
    });
    if (identicalExisting) {
      showToast(
        'info',
        `Este mismo boleto ya está guardado en el sorteo #${identicalExisting.index} (${identicalExisting.displayDate}).`,
        'Boleto ya registrado',
      );
      setShowNewDrawModal(false);
      setActiveTab('resumen');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    savingDrawRef.current = true;
    setIsSavingDraw(true);
    try {
      if (!isAdmin && !(await ensureSocioAuth())) return;

      const reintegroVal = newDrawReintegro !== '' ? Number(newDrawReintegro) : 0;
      const betCost = parsedLines.length;
      const cleanJoker = newDrawJoker.trim();
      const hasValidJoker = /^\d{7}$/.test(cleanJoker);

      const baseRecord: DrawRecord = {
        id: `d_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        index: nextDrawIndex(syndicate.draws),
        date: newDrawDate,
        displayDate: formatDateShort(newDrawDate),
        dayOfWeek: weekdayFromDate(newDrawDate),
        betCost: roundMoney(betCost),
        prizeWon: 0,
        lines: parsedLines,
        winningCombination: {
          numbers: parsedLines[0].numbers,
          complementario: 0,
          reintegro: reintegroVal,
          joker: hasValidJoker ? cleanJoker : undefined,
        },
        jokerPlayed: hasValidJoker,
        createdBy: isAdmin ? 'admin' : 'socio',
        ticketImage: newDrawTicketImage || undefined,
        status: 'pendiente',
      };

      const result = await addDraw(baseRecord);
      if (!result.ok || !result.draw) {
        showToast('error', result.error || 'No se pudo guardar el boleto en el servidor.', 'Error al Guardar');
        return;
      }
      setShowNewDrawModal(false);
      setActiveTab('resumen');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (result.duplicate) {
        showToast(
          'info',
          `Este mismo boleto ya está guardado en el sorteo #${result.draw.index} (${result.draw.displayDate}).`,
          'Boleto ya registrado',
        );
        return;
      }
      showToast(
        'success',
        `Boleto #${result.draw.index} guardado con ${parsedLines.length} apuestas (${money(betCost)}).`,
        'Boleto Registrado',
      );
    } finally {
      savingDrawRef.current = false;
      setIsSavingDraw(false);
    }
  };

  const handleDeleteDraw = async (draw: DrawRecord) => {
    if (!canDeleteDraw(draw)) {
      showToast('error', 'Sólo puedes eliminar las apuestas que has registrado tú.');
      return;
    }
    const message = `¿Eliminar la apuesta del sorteo #${draw.index} (${draw.displayDate})?\n\nSe descontarán ${money(draw.betCost)} del total jugado. Esta acción no se puede deshacer.`;
    if (!confirm(message)) return;
    const ok = await commit(
      (prev) => ({ ...prev, draws: prev.draws.filter((item) => item.id !== draw.id) }),
      'draws',
      { deletedDrawIds: [draw.id] },
    );
    showToast(
      ok ? 'info' : 'error',
      ok ? `Apuesta del ${draw.displayDate} eliminada del registro.` : 'No se pudo eliminar la apuesta.',
      'Apuesta Eliminada',
    );
  };

  /** Marca o desmarca la cuota de un socio en el mes visible del tablero. */
  const handleToggleMonthlyPayment = async (memberId: string) => {
    if (!isAdmin) {
      showToast('error', 'Solo el administrador puede marcar cuotas pagadas.');
      return;
    }
    const existing = syndicate.monthlyPayments.find((p) => p.month === activeMonth && p.memberId === memberId);
    const willPay = !existing;
    const wasHistorical = initialHistoricalPayments.some((p) => p.month === activeMonth && p.memberId === memberId);
    const memberName = syndicate.members.find((m) => m.id === memberId)?.name ?? 'el socio';
    const record: MonthlyPaymentRecord = {
      id: `mp_${activeMonth}_${memberId}_${Date.now()}`,
      month: activeMonth,
      memberId,
      amount: syndicate.monthlyFee,
      date: todayISO(),
      ...(wasHistorical ? { historical: true } : {}),
    };

    const ok = await commit((prev) => {
      const monthlyPayments = willPay
        ? [...prev.monthlyPayments, record]
        : prev.monthlyPayments.filter((p) => !(p.month === activeMonth && p.memberId === memberId));
      const paid = new Set(monthlyPayments.filter((p) => p.month === activeMonth).map((p) => p.memberId));
      return {
        ...prev,
        monthlyPayments,
        // El estado "al día" sigue al mes más reciente controlado y recalculamos totalPaid.
        members: prev.members.map((member) => ({
          ...member,
          isUpToDate: activeMonth === latestMonth && member.id === memberId ? paid.has(member.id) : member.isUpToDate,
          totalPaid: memberTotalContributed(member, monthlyPayments, prev.extraContributions),
        })),
      };
    });
    if (!ok) {
      showToast('error', 'No se pudo actualizar la cuota en el servidor.');
      return;
    }
    showToast(
      'success',
      willPay
        ? `${memberName} marcado como pagado en ${monthNameFromKey(activeMonth)} (${money(syndicate.monthlyFee)}).`
        : `${memberName} marcado como pendiente en ${monthNameFromKey(activeMonth)}.`,
      'Cuota Actualizada',
    );
  };

  const handleAddMonth = async (event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const key = newMonthInput.trim();
    if (!/^\d{4}-\d{2}$/.test(key)) {
      showToast('error', 'Selecciona un mes válido (AAAA-MM).', 'Error en mes');
      return;
    }
    if (syndicate.months.includes(key)) {
      showToast('info', 'Ese mes ya está en el tablero.', 'Mes existente');
      return;
    }
    const months = [...syndicate.months, key].sort((a, b) => a.localeCompare(b));
    const isNewLatest = key > latestMonth;
    const ok = await commit((prev) => ({
      ...prev,
      months,
      members: isNewLatest ? prev.members.map((member) => ({ ...member, isUpToDate: false })) : prev.members,
    }));
    if (!ok) {
      showToast('error', 'No se pudo añadir el mes.');
      return;
    }
    setSelectedMonth(key);
    setNewMonthInput(todayISO().slice(0, 7));
    showToast('success', `${monthNameFromKey(key)} añadido al tablero de cuotas.`, 'Mes Añadido');
  };

  const handleUpdateFee = async (event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const fee = roundMoney(Number(feeInput));
    if (!Number.isFinite(fee) || fee <= 0) {
      showToast('error', 'La cuota mensual debe ser superior a 0 €.', 'Error en cuota');
      return;
    }
    const ok = await commit((prev) => ({ ...prev, monthlyFee: fee }));
    if (!ok) {
      showToast('error', 'No se pudo actualizar la cuota mensual.');
      return;
    }
    setShowFeeModal(false);
    showToast('success', `Cuota mensual actualizada a ${money(fee)} por socio.`, 'Cuota Configurada');
  };

  const handleAddExtra = async (event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const concept = extraForm.memberOrConcept.trim();
    const amount = roundMoney(Number(extraForm.amount));
    if (!concept) {
      showToast('error', 'Indica el socio o el concepto de la aportación.', 'Error en extra');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('error', 'La aportación debe ser superior a 0 €.', 'Error en extra');
      return;
    }
    const record: ExtraContribution = {
      id: `ec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      memberOrConcept: concept,
      amount,
      date: extraForm.date || todayISO(),
      notes: extraForm.notes.trim(),
    };
    const ok = await commit((prev) => {
      const extraContributions = [...prev.extraContributions, record];
      return {
        ...prev,
        extraContributions,
        members: prev.members.map((member) => ({
          ...member,
          totalPaid: memberTotalContributed(member, prev.monthlyPayments, extraContributions),
        })),
      };
    });
    if (!ok) {
      showToast('error', 'No se pudo guardar la aportación extra.');
      return;
    }
    setShowExtraModal(false);
    setExtraForm({ memberOrConcept: '', amount: 3, date: todayISO(), notes: '' });
    showToast('success', `Aportación extra de ${money(amount)} registrada para ${concept}.`, 'Extra Añadido');
  };

  const handleDeleteExtra = async (extra: ExtraContribution) => {
    if (!isAdmin || !confirm(`¿Eliminar la aportación extra de ${extra.memberOrConcept} por ${money(extra.amount)}?`)) return;
    const ok = await commit((prev) => {
      const extraContributions = prev.extraContributions.filter((e) => e.id !== extra.id);
      return {
        ...prev,
        extraContributions,
        members: prev.members.map((member) => ({
          ...member,
          totalPaid: memberTotalContributed(member, prev.monthlyPayments, extraContributions),
        })),
      };
    });
    showToast(ok ? 'info' : 'error', ok ? 'Aportación extra eliminada. La caja se ha recalculado.' : 'No se pudo eliminar la aportación.', 'Extra Eliminado');
  };

  const handleAddMember = async (event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const name = newMemberForm.name.trim();
    if (!name) {
      showToast('error', 'Escribe el nombre del nuevo socio.', 'Error al añadir socio');
      return;
    }
    if (syndicate.members.some((m) => m.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showToast('error', 'Ya existe un socio con ese nombre.', 'Socio duplicado');
      return;
    }
    const record: Member = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      totalPaid: 0,
      joinedDate: todayISO(),
      isUpToDate: false,
      balance: 0,
      notes: newMemberForm.notes.trim() || undefined,
      paymentsHistory: [],
    };
    const ok = await commit((prev) => ({ ...prev, members: [...prev.members, record] }));
    if (!ok) {
      showToast('error', 'No se pudo añadir el socio.');
      return;
    }
    setShowMemberModal(false);
    setNewMemberForm({ name: '', notes: '' });
    showToast('success', `${name} añadido a la peña. Su cuota queda pendiente en ${monthNameFromKey(latestMonth)}.`, 'Socio Añadido');
  };

  const handleDeleteMember = async (member: Member) => {
    if (!isAdmin) return;
    const carried = roundMoney(
      memberHistoricalPaid(member)
      + syndicate.monthlyPayments
        .filter((p) => p.memberId === member.id && !p.historical)
        .reduce((acc, p) => acc + p.amount, 0),
    );
    const warning = carried > 0
      ? ` Su importe histórico (${money(carried)}) se conservará en Extras para no alterar la caja.`
      : '';
    if (!confirm(`¿Dar de baja a ${member.name} de la peña?${warning}`)) return;

    const ok = await commit((prev) => ({
      ...prev,
      members: prev.members.filter((m) => m.id !== member.id),
      monthlyPayments: prev.monthlyPayments.filter((p) => p.memberId !== member.id),
      extraContributions: carried > 0
        ? [...prev.extraContributions, {
            id: `ec_baja_${member.id}_${Date.now()}`,
            memberOrConcept: member.name,
            amount: carried,
            date: todayISO(),
            notes: `Importe histórico conservado al dar de baja a ${member.name}`,
          }]
        : prev.extraContributions,
    }));
    showToast(ok ? 'info' : 'error', ok ? `${member.name} dado de baja.` : 'No se pudo dar de baja al socio.', 'Socio Eliminado');
  };

  const handleExecuteDistribution = async (event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const rawAmount = distributeType === 'premios'
      ? totals.totalPremios
      : distributeType === 'caja'
        ? totals.totalCaja
        : Number(customDistributeAmount);

    if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > totals.totalCaja) {
      showToast('error', `La cantidad a repartir debe estar entre 0,01 € y ${money(totals.totalCaja)}.`, 'Error en reparto');
      return;
    }
    const amount = roundMoney(rawAmount);
    const share = perMember(amount);
    if (share <= 0) {
      showToast('error', 'El importe por socio debe ser superior a 0 €.');
      return;
    }

    const ok = await commit((prev) => ({
      ...prev,
      members: prev.members.map((member) => ({ ...member, balance: roundMoney(member.balance + share) })),
      distributions: [
        ...prev.distributions,
        { id: `dist_${Date.now()}`, date: todayISO(), type: distributeType, amount, perMember: share },
      ],
    }));
    if (!ok) {
      showToast('error', 'No se pudo ejecutar el reparto.');
      return;
    }
    setShowDistributeModal(false);
    showToast('success', `Reparto completado: ${money(share)} por socio (total ${money(amount)}). La caja ya refleja el pago.`, 'Reparto Exitoso');
  };

  const handleUploadTicketPhoto = async (drawId: string) => {
    if (!canAddBets) {
      showToast('error', 'Solo usuarios autorizados pueden subir fotos de boletos.');
      return;
    }
    if (!isAdmin && !(await ensureSocioAuth())) return;
    setTargetDrawIdForUpload(drawId);
    fileInputRef.current?.click();
  };

  const handleAiExtractAndAutoFill = async (drawId: string, dataUrl: string) => {
    setExtractingDrawId(drawId);
    showToast('info', 'Leyendo boleto y recuperando los números jugados por la peña...', 'IA Procesando');
    const session = await ensureSocioAuth();
    if (!session) {
      setExtractingDrawId(null);
      showToast('error', 'No se pudo abrir una sesión para leer la foto. Vuelve a identificarte.');
      return;
    }
    try {
      const response = await apiFetch(
        '/api/gemini/extract-ticket',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageBase64: dataUrl }),
        },
        session,
      );
      const result = await response.json();
      if (!result.success || !result.data) {
        showToast('error', result.error || 'No se pudo extraer información del boleto.');
        return;
      }
      const extracted = sanitizeTicketExtraction(result.data);
      const extractedCount = extracted.lines?.length ?? (extracted.winningCombination ? 1 : 0);
      if (extractedCount === 0) {
        showToast(
          'info',
          'Foto guardada. La IA no pudo leer los números jugados con claridad; puedes introducirlos pulsando el lápiz de editar apuestas.',
          'Lectura IA',
        );
        return;
      }

      const ok = await commit((prev) => ({
        ...prev,
        draws: prev.draws.map((draw) => draw.id !== drawId ? draw : {
          ...draw,
          ticketImage: dataUrl,
          // Conserva la fecha y día del sorteo ya creado (clave en boletos de lunes, jueves y sábado).
          betCost: extracted.lines ? betLinesCost(extracted.lines) : (extracted.betCost ?? draw.betCost),
          lines: extracted.lines ?? draw.lines,
          jokerPlayed: extracted.jokerPlayed === true,
          notes: extracted.notes ?? draw.notes,
          winningCombination: extracted.winningCombination ?? draw.winningCombination,
        }),
      }), 'draws');
      showToast(
        ok ? 'success' : 'error',
        ok
          ? `Boleto leído: ${extractedCount} apuesta${extractedCount > 1 ? 's' : ''} guardada${extractedCount > 1 ? 's' : ''}.`
          : 'No se pudo guardar la información extraída en el servidor.',
        ok ? 'Apuestas Guardadas' : 'Error',
      );
    } catch (error: any) {
      if (error instanceof AuthError) updateAuth(null);
      showToast('error', describeAiError(error));
    } finally {
      setExtractingDrawId(null);
    }
  };

  const handleReExtractDrawTicket = async (draw: DrawRecord) => {
    if (!draw.ticketImage) return;
    if (!canAddBets) {
      showToast('error', 'Solo usuarios autorizados pueden leer apuestas con IA.');
      return;
    }
    if (!isAdmin && !(await ensureSocioAuth())) return;
    try {
      const dataUrl = await compressImageToDataUrl(draw.ticketImage);
      await handleAiExtractAndAutoFill(draw.id, dataUrl);
    } catch {
      showToast('error', 'No se pudo preparar la foto del boleto para su lectura.');
    }
  };

  const handleFileInputChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const drawId = targetDrawIdForUpload;
    event.target.value = ''; // permite volver a seleccionar el mismo archivo
    if (!file || !drawId) return;
    if (!file.type.startsWith('image/') || file.size > MAX_TICKET_BYTES) {
      showToast('error', 'Selecciona una imagen de menos de 16 MB.');
      return;
    }

    try {
      const dataUrl = await compressImageToDataUrl(file);
      if (!dataUrl) return;
      const ok = await commit((prev) => ({
        ...prev,
        draws: prev.draws.map((draw) => (draw.id === drawId ? { ...draw, ticketImage: dataUrl } : draw)),
      }), 'draws');
      if (!ok) {
        showToast('error', 'No se pudo guardar la foto del boleto.');
        return;
      }
      showToast('success', 'Foto del boleto guardada. Iniciando lectura automática...', 'Boleto Adjuntado');
      await handleAiExtractAndAutoFill(drawId, dataUrl);
    } catch {
      showToast('error', 'No se pudo procesar la foto del boleto.');
    }
  };

  const handleDeleteTicketPhoto = async (drawId: string) => {
    if (!isAdmin || !confirm('¿Eliminar la foto del boleto de este sorteo?')) return;
    const ok = await commit((prev) => ({
      ...prev,
      draws: prev.draws.map((draw) => (draw.id === drawId ? { ...draw, ticketImage: undefined } : draw)),
    }));
    if (ok) {
      setViewingTicketDraw(null);
      showToast('info', 'Foto del boleto eliminada.', 'Boleto Eliminado');
    }
  };

  const formToCombination = (): WinningCombination => ({
    numbers: [winningForm.n1, winningForm.n2, winningForm.n3, winningForm.n4, winningForm.n5, winningForm.n6].sort((a, b) => a - b),
    complementario: Number(winningForm.complementario),
    reintegro: Number(winningForm.reintegro),
    joker: winningForm.joker.trim() || undefined,
  });

  const handleOpenWinningModal = (draw: DrawRecord, kind: 'bet' | 'official' = 'bet', line = 1) => {
    setEditingWinningDraw(draw);
    setEditingCombinationKind(kind);
    setEditingPrizeInput('');
    if (kind === 'bet') {
      const lines = drawBetLines(draw);
      const draft = lines.length ? lines : [{ line: 1, numbers: [1, 2, 3, 4, 5, 6] }];
      setBetLinesDraft(draft);
      const index = Math.min(Math.max(1, line), draft.length);
      setEditingBetLine(index);
      const bet = draft[index - 1];
      const numbers = bet?.numbers ?? [];
      setWinningForm({
        n1: numbers[0] ?? 1, n2: numbers[1] ?? 2, n3: numbers[2] ?? 3,
        n4: numbers[3] ?? 4, n5: numbers[4] ?? 5, n6: numbers[5] ?? 6,
        complementario: 7, reintegro: bet?.reintegro ?? 0, joker: '',
      });
      return;
    }
    const combination = draw.officialCombination;
    setWinningForm(combination ? {
      n1: combination.numbers[0] ?? 1, n2: combination.numbers[1] ?? 2, n3: combination.numbers[2] ?? 3,
      n4: combination.numbers[3] ?? 4, n5: combination.numbers[4] ?? 5, n6: combination.numbers[5] ?? 6,
      complementario: combination.complementario, reintegro: combination.reintegro, joker: combination.joker || '',
    } : { ...emptyWinningForm });
  };

  /** Guarda la línea que se está editando en el borrador antes de cambiar de línea. */
  const stashCurrentBetLine = (): BetLine[] => {
    const numbers = formToCombination().numbers;
    const current: BetLine = {
      line: editingBetLine,
      numbers,
      reintegro: formToCombination().reintegro,
    };
    const exists = betLinesDraft.some((item) => item.line === editingBetLine);
    return exists
      ? betLinesDraft.map((item) => (item.line === editingBetLine ? current : item))
      : [...betLinesDraft, current].sort((a, b) => a.line - b.line);
  };

  const handleSwitchBetLine = (line: number) => {
    const draft = stashCurrentBetLine();
    setBetLinesDraft(draft);
    setEditingBetLine(line);
    const bet = draft.find((item) => item.line === line);
    const numbers = bet?.numbers ?? [];
    setWinningForm({
      n1: numbers[0] ?? 1, n2: numbers[1] ?? 2, n3: numbers[2] ?? 3,
      n4: numbers[3] ?? 4, n5: numbers[4] ?? 5, n6: numbers[5] ?? 6,
      complementario: 7, reintegro: bet?.reintegro ?? 0, joker: '',
    });
  };

  const handleAddBetLine = () => {
    if (betLinesDraft.length >= 5) {
      showToast('error', 'Un boleto puede tener como máximo 5 apuestas.');
      return;
    }
    const draft = stashCurrentBetLine();
    const next = Math.max(...draft.map((item) => item.line), 0) + 1;
    setBetLinesDraft([...draft, { line: next, numbers: [1, 2, 3, 4, 5, 6] }]);
    setEditingBetLine(next);
    setWinningForm({ n1: 1, n2: 2, n3: 3, n4: 4, n5: 5, n6: 6, complementario: 7, reintegro: 0, joker: '' });
  };

  const handleRemoveBetLine = () => {
    if (betLinesDraft.length <= 1) {
      showToast('error', 'El boleto debe tener al menos una apuesta.');
      return;
    }
    const draft = betLinesDraft.filter((item) => item.line !== editingBetLine).map((item, index) => ({ ...item, line: index + 1 }));
    setBetLinesDraft(draft);
    setEditingBetLine(1);
    const numbers = draft[0]?.numbers ?? [];
    setWinningForm({
      n1: numbers[0] ?? 1, n2: numbers[1] ?? 2, n3: numbers[2] ?? 3,
      n4: numbers[3] ?? 4, n5: numbers[4] ?? 5, n6: numbers[5] ?? 6,
      complementario: 7, reintegro: draft[0]?.reintegro ?? 0, joker: '',
    });
  };

  const handleSaveWinningNumbers = async (event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin || !editingWinningDraw) {
      showToast('error', 'Solo el administrador puede guardar combinaciones ganadoras.');
      return;
    }

    if (editingCombinationKind === 'bet') {
      const numbers = formToCombination().numbers;
      if (numbers.length !== 6 || new Set(numbers).size !== 6 || numbers.some((n) => n < 1 || n > 49)) {
        showToast('error', 'Revisa la apuesta: 6 valores distintos del 1 al 49.', 'Apuesta no válida');
        return;
      }
      const lines = stashCurrentBetLine()
        .map((bet) => ({ ...bet, numbers: bet.numbers.sort((a, b) => a - b) }))
        .map((bet, index) => ({ ...bet, line: index + 1 }));
      const ok = await commit((prev) => ({
        ...prev,
        draws: prev.draws.map((draw) => (draw.id === editingWinningDraw.id
          ? applyAutomaticDrawPrize({ ...draw, lines, betCost: betLinesCost(lines), winningCombination: undefined }, false)
          : draw)),
      }));
      if (!ok) {
        showToast('error', 'No se pudo guardar la apuesta.');
        return;
      }
      setEditingWinningDraw(null);
      showToast('success', `${lines.length} apuestas guardadas y comprobadas para el sorteo #${editingWinningDraw.index}.`, 'Apuestas Guardadas');
      return;
    }

    const combination = formToCombination();
    if (!isValidWinningCombination(combination)) {
      showToast('error', 'Revisa los números: 6 valores distintos del 1 al 49, complementario distinto y reintegro del 0 al 9.', 'Combinación no válida');
      return;
    }
    const parsedManualPrize = editingPrizeInput.trim() !== '' ? roundMoney(Math.max(0, Number(editingPrizeInput))) : null;
    const hasManualPrize = parsedManualPrize !== null && Number.isFinite(parsedManualPrize);
    const ok = await commit((prev) => ({
      ...prev,
      draws: prev.draws.map((draw) => {
        if (draw.id !== editingWinningDraw.id) return draw;
        const updated = applyAutomaticDrawPrize({
          ...draw,
          status: 'jugado' as const,
          officialCombination: draw.jokerPlayed ? combination : { ...combination, joker: undefined },
        }, false);
        return hasManualPrize ? { ...updated, prizeWon: parsedManualPrize } : updated;
      }),
    }));
    if (!ok) {
      showToast('error', 'No se pudo guardar la combinación.');
      return;
    }
    setEditingWinningDraw(null);
    showToast('success', `Combinación oficial y premio comprobados para el sorteo #${editingWinningDraw.index}.`, 'Combinación Guardada');
  };

  const handleRefreshResults = async () => {
    const session = isAdmin ? authRef.current : await ensureSocioAuth();
    if (!session) {
      showToast('error', 'No se pudo iniciar la comprobación de resultados.');
      return;
    }
    setIsRefreshingResults(true);
    try {
      const response = await apiFetch('/api/results/refresh', { method: 'POST' }, session);
      const data = await response.json();
      await refresh();
      const message = data.updated
        ? `Se actualizaron ${data.updated} sorteo${data.updated === 1 ? '' : 's'} con resultados y premios oficiales.`
        : data.pending > 0
          ? `Queda${data.pending === 1 ? '' : 'n'} ${data.pending} boleto${data.pending === 1 ? '' : 's'} pendiente${data.pending === 1 ? '' : 's'} de publicación oficial.`
          : 'Todas las combinaciones oficiales y premios ya estaban al día.';
      showToast(data.updated ? 'success' : 'info', message, 'Comprobación de Resultados');
    } catch (error: any) {
      if (error instanceof AuthError) updateAuth(null);
      showToast('error', error.message || 'No se pudieron recuperar los resultados.', 'Error');
    } finally {
      setIsRefreshingResults(false);
    }
  };

  const copyToClipboard = async (text: string, title: string, successMessage: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand('copy');
        document.body.removeChild(textarea);
        if (!copied) throw new Error('Portapapeles no disponible');
      }
      showToast('success', successMessage, title);
      return true;
    } catch {
      showToast('error', 'No se pudo copiar al portapapeles. Revisa los permisos del navegador.', 'Portapapeles');
      return false;
    }
  };

  const getShareTabTitle = (tab: Tab): string => {
    switch (tab) {
      case 'resumen': return 'Resumen General';
      case 'cuotas': return `Cuotas de ${monthNameFromKey(activeMonth)}`;
      case 'socios': return 'Socios';
      case 'sorteos': return 'Sorteos y Boletos';
      case 'meses': return 'Arrastre de Meses';
      case 'reparto': return 'Reparto y Ganancias';
      case 'ai': return 'Herramientas e IA';
    }
  };

  const buildShareMessageForTab = (tab: Tab, statsForAi: OfficialStats | null = officialStats): string => {
    const appLink = `📲 Consulta la app en tiempo real aquí:\n${window.location.origin}`;
    const pad2 = (n: number) => String(n).padStart(2, '0');

    if (tab === 'cuotas') {
      const paidList = syndicate.members.filter((m) => isPaidInMonth(m.id, activeMonth)).map((m) => m.name);
      const pendingList = syndicate.members.filter((m) => !isPaidInMonth(m.id, activeMonth)).map((m) => m.name);
      const extrasLines = syndicate.extraContributions
        .slice(-5)
        .reverse()
        .map((e) => `• ${e.memberOrConcept}: +${money(e.amount)} (${formatDateShort(e.date)}${e.notes ? ` · ${e.notes}` : ''})`);
      return (
        `💳 *CUOTAS Y EXTRAS (${syndicate.name})* 🎰\n` +
        `📅 *Mes del tablero:* ${monthNameFromKey(activeMonth)} (cuota ${money(syndicate.monthlyFee)})\n\n` +
        `✅ *Pagados (${paidList.length}/${syndicate.members.length}):* ${paidList.length ? paidList.join(', ') : 'Ninguno'}\n` +
        `⏳ *Pendientes (${pendingList.length}):* ${pendingList.length ? pendingList.join(', ') : 'Todos al día 🎉'}\n` +
        `💶 *Cuotas nuevas del mes:* ${money(freshMoneyThisMonth)}\n` +
        `➕ *Total extras:* ${money(totals.totalExtras)}` +
        (extrasLines.length ? `\n\n*Últimas aportaciones extras:*\n${extrasLines.join('\n')}` : '') +
        `\n\n🏦 *Caja disponible:* ${money(totals.totalCaja)}\n\n${appLink}`
      );
    }

    if (tab === 'socios') {
      const memberLines = syndicate.members.map(
        (m) => `• *${m.name}:* ${money(m.totalPaid)} aportados · ${isPaidInMonth(m.id, activeMonth) ? '✅ Al corriente' : '⏳ Pendiente'} (${monthNameFromKey(activeMonth)})`,
      );
      return (
        `👥 *SOCIOS DE ${syndicate.name}* (${syndicate.members.length}) 🎰\n` +
        `📅 *Cuota ${monthNameFromKey(activeMonth)}:* ${money(syndicate.monthlyFee)} (${paidThisMonth.size}/${syndicate.members.length} pagados)\n\n` +
        `${memberLines.join('\n')}\n\n` +
        `🏦 *Caja disponible:* ${money(totals.totalCaja)}\n\n${appLink}`
      );
    }

    if (tab === 'sorteos') {
      const filterDesc =
        `${drawMonthFilter === 'all' ? 'Todos los meses' : monthNameFromKey(drawMonthFilter)}` +
        `${onlyPrizesFilter ? ' · Solo premiados' : ''}`;
      const filteredCost = filteredDraws.reduce((sum, d) => sum + d.betCost, 0);
      const filteredPrizes = filteredDraws.reduce((sum, d) => sum + d.prizeWon, 0);
      const recentList = filteredDraws.slice(0, 8).map((d) => {
        const betsCount = drawBetLines(d).length;
        const officialText = d.officialCombination
          ? `Oficial: ${d.officialCombination.numbers.map(pad2).join('-')} (C:${pad2(d.officialCombination.complementario)} R:${d.officialCombination.reintegro})`
          : '⏳ Pendiente de resultado';
        const prizeText = d.prizeWon > 0 ? ` · 🏆 *+${money(d.prizeWon)}*` : '';
        return `• #${d.index} (${d.displayDate} ${d.dayOfWeek}) · ${betsCount} ap. (${money(d.betCost)})${prizeText}\n  ${officialText}`;
      });
      return (
        `🎟️ *SORTEOS Y BOLETOS (${syndicate.name})* 🎰\n` +
        `🔎 *Filtro:* ${filterDesc} (${filteredDraws.length} sorteos)\n` +
        `💶 *Jugado:* ${money(filteredCost)} · 🏆 *Premios:* ${money(filteredPrizes)}\n\n` +
        (recentList.length
          ? `${recentList.join('\n')}${filteredDraws.length > recentList.length ? `\n…y ${filteredDraws.length - recentList.length} sorteos más en la app.` : ''}\n\n`
          : 'No hay sorteos con este filtro.\n\n') +
        appLink
      );
    }

    if (tab === 'meses') {
      const monthLines = monthlyData.map(
        (m) =>
          `• *${m.monthName}:* ${m.drawsCount} sorteos · Aport. ${money(m.contributions)} · Gasto ${money(m.cost)} · Premios ${money(m.prizes)} · Caja *${money(m.carriedBalance)}*`,
      );
      return (
        `📊 *ARRASTRE DE MESES (${syndicate.name})* 🎰\n\n` +
        `${monthLines.join('\n')}\n\n` +
        `🏦 *Caja actual acumulada:* *${money(totals.totalCaja)}*\n` +
        `✨ Cubiertos los próximos *${totals.futureDrawsPossible} sorteos* (~${Math.floor(totals.futureDrawsPossible / 3)} semanas jugando lunes, jueves y sábado).\n\n` +
        appLink
      );
    }

    if (tab === 'reparto') {
      const distLines = syndicate.distributions
        .slice(-4)
        .reverse()
        .map((d) => `• ${formatDateShort(d.date)}: ${money(d.amount)} (${money(d.perMember)}/socio)`);
      return (
        `💸 *REPARTO Y GANANCIAS (${syndicate.name})* 🎰\n` +
        `👥 *Socios con derecho a reparto:* ${syndicate.members.length}\n\n` +
        `🏆 *Opción A (Repartir solo premios):* ${money(totals.totalPremios)} → *${money(perMember(totals.totalPremios))}* por socio (quedan ${money(totals.totalCaja - totals.totalPremios)} en caja)\n` +
        `🍻 *Opción B (Liquidar toda la caja):* ${money(totals.totalCaja)} → *${money(perMember(totals.totalCaja))}* por socio (caja a 0 €)` +
        (distLines.length ? `\n\n*Repartos ejecutados:*\n${distLines.join('\n')}` : '') +
        `\n\n${appLink}`
      );
    }

    if (tab === 'ai') {
      const stats = statsForAi ?? localStatsForRange(statsFromDate, statsToDate);
      return `${buildAiTabShareMessage(stats)}\n\n${appLink}`;
    }

    const nextPending = inPlayDraws[0];
    const upcomingLine = nextPending
      ? `\n🎫 *Próximo sorteo pendiente:* ${nextPending.dayOfWeek} ${nextPending.displayDate} (${drawBetLines(nextPending).length} apuestas · ${money(nextPending.betCost)})\n`
      : '';

    return (
      `📢 *RESUMEN DE NUESTRA PEÑA (${syndicate.name})* 🎰\n` +
      `📅 *Fecha:* ${new Date().toLocaleDateString('es-ES')}\n\n` +
      `👥 *Socios:* ${syndicate.members.length} (${paidThisMonth.size} con la cuota de ${monthNameFromKey(activeMonth)} pagada, de ${money(syndicate.monthlyFee)} por socio)\n` +
      `💰 *Total aportado:* ${money(totals.totalPagado)} (histórico ${money(totals.totalHistórico)} + cuotas ${money(totals.totalCuotas)} + extras ${money(totals.totalExtras)})\n` +
      `🎟️ *Total jugado:* ${money(totals.totalJugado)} (${syndicate.draws.reduce((acc, draw) => acc + drawBetLines(draw).length, 0)} apuestas de 1 €)\n` +
      `🏆 *Premios ganados:* ${money(totals.totalPremios)}\n` +
      `💸 *Ya repartido:* ${money(totals.totalDistribuido)}\n` +
      `🏦 *CAJA ACTUAL DISPONIBLE:* *${money(totals.totalCaja)}*\n` +
      upcomingLine +
      `\n✨ Con ${money(totals.totalCaja)} en caja tenemos cubiertos los próximos *${totals.futureDrawsPossible} sorteos* sin poner más dinero.\n\n` +
      `${appLink}\n\n` +
      `¡A por el bote! 🍀`
    );
  };

  const handleShareCurrentTab = async () => {
    const tabTitle = getShareTabTitle(activeTab);
    let statsForAi = officialStats;
    if (activeTab === 'ai' && (!statsForAi || statsForAi.fromDate !== statsFromDate || statsForAi.toDate !== statsToDate)) {
      statsForAi = await loadOfficialStatsRange(statsFromDate, statsToDate);
    }
    const ok = await copyToClipboard(
      buildShareMessageForTab(activeTab, statsForAi),
      'Copiado',
      `Información completa de «${tabTitle}» copiada al portapapeles, lista para WhatsApp.`,
    );
    if (ok) {
      setCopiedNotification(true);
      window.setTimeout(() => setCopiedNotification(false), 3000);
    }
  };

  const handleExportData = () => {
    const blob = new Blob([JSON.stringify(syndicate, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `penya-${todayISO()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('success', 'Copia de seguridad de la peña descargada.', 'Exportación');
  };

  const handleImportData = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !isAdmin) return;
    try {
      const parsed = normalizeSyndicate(JSON.parse(await file.text()));
      if (!confirm(`Se sustituirán los datos actuales por ${parsed.draws.length} sorteos y ${parsed.members.length} socios. ¿Continuar?`)) return;
      const ok = await commit(() => parsed, 'all', { replaceAll: true });
      showToast(ok ? 'success' : 'error', ok ? 'Datos importados y sincronizados.' : 'No se pudieron importar los datos.');
    } catch {
      showToast('error', 'El archivo no contiene un estado válido de la peña.');
    }
  };

  interface OfficialStats {
    totalDraws: number;
    fromDate: string;
    toDate: string;
    source: 'official' | 'local';
    numberCounts: Map<number, number>;
    complementCounts: Map<number, number>;
    reintegroCounts: Map<number, number>;
  }

  // Rango de fechas para el análisis de frecuencia de números
  const [statsFromDate, setStatsFromDate] = useState(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 1);
    return d.toISOString().slice(0, 10);
  });
  const [statsToDate, setStatsToDate] = useState(() => todayISO());
  const [officialStats, setOfficialStats] = useState<OfficialStats | null>(null);
  const [isLoadingStats, setIsLoadingStats] = useState(false);

  /** Fallback local si el servidor o laprimitiva.info no responden. */
  const localStatsForRange = useCallback((from: string, to: string): OfficialStats => {
    const recentDraws = syndicate.draws.filter((draw) => draw.date >= from && draw.date <= to && draw.officialCombination);
    const numberCounts = new Map<number, number>();
    const complementCounts = new Map<number, number>();
    const reintegroCounts = new Map<number, number>();
    recentDraws.forEach((draw) => {
      const comb = draw.officialCombination;
      if (!comb) return;
      comb.numbers.forEach((number) => {
        numberCounts.set(number, (numberCounts.get(number) ?? 0) + 1);
      });
      complementCounts.set(comb.complementario, (complementCounts.get(comb.complementario) ?? 0) + 1);
      reintegroCounts.set(comb.reintegro, (reintegroCounts.get(comb.reintegro) ?? 0) + 1);
    });
    return {
      totalDraws: recentDraws.length,
      fromDate: from,
      toDate: to,
      source: 'local',
      numberCounts,
      complementCounts,
      reintegroCounts,
    };
  }, [syndicate.draws]);

  const loadOfficialStatsRange = useCallback(async (from: string, to: string, force = false): Promise<OfficialStats> => {
    if (!force && officialStats && officialStats.fromDate === from && officialStats.toDate === to && officialStats.source === 'official') {
      return officialStats;
    }
    setIsLoadingStats(true);
    try {
      const params = new URLSearchParams({ from, to });
      const response = await fetch(`/api/results/range?${params.toString()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      const stats: OfficialStats = {
        totalDraws: Number(payload.totalDraws) || 0,
        fromDate: String(payload.fromDate || from),
        toDate: String(payload.toDate || to),
        source: payload.source === 'official' ? 'official' : 'local',
        numberCounts: new Map<number, number>(Array.isArray(payload.numberCounts) ? payload.numberCounts : []),
        complementCounts: new Map<number, number>(Array.isArray(payload.complementCounts) ? payload.complementCounts : []),
        reintegroCounts: new Map<number, number>(Array.isArray(payload.reintegroCounts) ? payload.reintegroCounts : []),
      };
      if (stats.totalDraws > 0) {
        setOfficialStats(stats);
        return stats;
      }
    } catch {
      // Usa el histórico local si falla la conexión
    } finally {
      setIsLoadingStats(false);
    }
    const localStats = localStatsForRange(from, to);
    setOfficialStats(localStats);
    return localStats;
  }, [localStatsForRange, officialStats]);

  useEffect(() => {
    if (activeTab === 'ai' && !officialStats) {
      void loadOfficialStatsRange(statsFromDate, statsToDate);
    }
  }, [activeTab, loadOfficialStatsRange, officialStats, statsFromDate, statsToDate]);

  /** Calcula N apuestas (1..8) según la estrategia matemática o estadística elegida. */
  const computeBetsByStrategy = useCallback((
    stats: OfficialStats | null,
    numBets: number,
    strategy: BetStrategy = 'reduced',
  ): { lines: BetLine[]; reintegro: number } => {
    const count = Math.max(1, Math.min(8, numBets));
    if (!stats || stats.totalDraws === 0) {
      const lines: BetLine[] = Array.from({ length: count }, (_, i) => ({
        line: i + 1,
        numbers: generateRandomBetNumbers(),
        reintegro: 0,
      }));
      return { lines, reintegro: 0 };
    }

    const bestReintegro = Array.from({ length: 10 }, (_, i) => i)
      .sort((a, b) => (stats.reintegroCounts.get(b) ?? 0) - (stats.reintegroCounts.get(a) ?? 0) || a - b)[0] ?? 0;

    const sortedHot = Array.from({ length: 49 }, (_, i) => i + 1)
      .sort((a, b) => (stats.numberCounts.get(b) ?? 0) - (stats.numberCounts.get(a) ?? 0) || a - b);

    if (strategy === 'reduced') {
      const poolSize = Math.min(14, Math.max(8, 7 + count));
      const pool = sortedHot.slice(0, poolSize);
      const combos: number[][] = [];
      for (let a = 0; a < pool.length - 5; a++) {
        for (let b = a + 1; b < pool.length - 4; b++) {
          for (let c = b + 1; c < pool.length - 3; c++) {
            for (let d = c + 1; d < pool.length - 2; d++) {
              for (let e = d + 1; e < pool.length - 1; e++) {
                for (let f = e + 1; f < pool.length; f++) {
                  combos.push([pool[a], pool[b], pool[c], pool[d], pool[e], pool[f]]);
                }
              }
            }
          }
        }
      }

      const usedSingles = new Map<number, number>();
      const usedPairs = new Map<string, number>();
      const chosenKeys = new Set<string>();
      const lines: BetLine[] = [];

      for (let lineIdx = 0; lineIdx < count; lineIdx++) {
        let bestCombo = combos[0];
        let bestScore = Number.POSITIVE_INFINITY;
        for (const combo of combos) {
          const sorted = [...combo].sort((x, y) => x - y);
          const key = sorted.join(',');
          if (chosenKeys.has(key)) continue;

          let pairPenalty = 0;
          for (let i = 0; i < 6; i++) {
            for (let j = i + 1; j < 6; j++) {
              pairPenalty += usedPairs.get(`${sorted[i]}-${sorted[j]}`) ?? 0;
            }
          }
          let singlePenalty = 0;
          let rankPenalty = 0;
          for (const n of combo) {
            singlePenalty += usedSingles.get(n) ?? 0;
            rankPenalty += pool.indexOf(n);
          }

          const score = pairPenalty * 1000 + singlePenalty * 40 + rankPenalty;
          if (score < bestScore) {
            bestScore = score;
            bestCombo = sorted;
          }
        }

        const key = bestCombo.join(',');
        chosenKeys.add(key);
        for (let i = 0; i < 6; i++) {
          usedSingles.set(bestCombo[i], (usedSingles.get(bestCombo[i]) ?? 0) + 1);
          for (let j = i + 1; j < 6; j++) {
            const pk = `${bestCombo[i]}-${bestCombo[j]}`;
            usedPairs.set(pk, (usedPairs.get(pk) ?? 0) + 1);
          }
        }
        lines.push({
          line: lineIdx + 1,
          numbers: bestCombo,
          reintegro: bestReintegro,
        });
      }
      return { lines, reintegro: bestReintegro };
    }

    if (strategy === 'gauss') {
      const targetMin = 115;
      const targetMax = 185;
      const idealSum = 150;
      const usedCount = new Map<number, number>();
      const chosenKeys = new Set<string>();
      const lines: BetLine[] = [];
      const candidates = sortedHot.slice(0, 26);

      for (let lineIdx = 0; lineIdx < count; lineIdx++) {
        const picked: number[] = [];
        const pickedSet = new Set<number>();

        // Semilla rotada para asegurar combinaciones distintas en la zona óptima
        const seedNum = candidates[(lineIdx * 2) % candidates.length];
        picked.push(seedNum);
        pickedSet.add(seedNum);

        while (picked.length < 6) {
          const remainingSlots = 6 - picked.length;
          const currentSum = picked.reduce((acc, v) => acc + v, 0);
          const neededAvg = (idealSum - currentSum) / remainingSlots;

          let bestNum = -1;
          let bestScore = Number.POSITIVE_INFINITY;
          for (let idx = 0; idx < sortedHot.length; idx++) {
            const n = sortedHot[idx];
            if (pickedSet.has(n)) continue;
            if (remainingSlots === 1) {
              const total = currentSum + n;
              if (total < targetMin || total > targetMax) continue;
            }
            const reuse = usedCount.get(n) ?? 0;
            const distToTarget = Math.abs(n - neededAvg);
            const score = reuse * 65 + distToTarget * 1.4 + idx * 0.9;
            if (score < bestScore) {
              bestScore = score;
              bestNum = n;
            }
          }

          if (bestNum === -1) {
            bestNum = sortedHot.find((n) => !pickedSet.has(n)) ?? 1;
          }
          picked.push(bestNum);
          pickedSet.add(bestNum);
        }

        let finalNums = [...picked].sort((a, b) => a - b);
        const key = finalNums.join(',');
        if (chosenKeys.has(key)) {
          for (const alt of sortedHot) {
            if (pickedSet.has(alt)) continue;
            const trial = [...finalNums.slice(0, 5), alt].sort((a, b) => a - b);
            const s = trial.reduce((acc, v) => acc + v, 0);
            if (s >= targetMin && s <= targetMax && !chosenKeys.has(trial.join(','))) {
              finalNums = trial;
              break;
            }
          }
        }
        chosenKeys.add(finalNums.join(','));
        for (const n of finalNums) usedCount.set(n, (usedCount.get(n) ?? 0) + 1);

        lines.push({
          line: lineIdx + 1,
          numbers: finalNums,
          reintegro: bestReintegro,
        });
      }
      return { lines, reintegro: bestReintegro };
    }

    if (strategy === 'balanced') {
      const evens = sortedHot.filter((n) => n % 2 === 0);
      const odds = sortedHot.filter((n) => n % 2 !== 0);

      const lines: BetLine[] = [];
      for (let lineIdx = 0; lineIdx < count; lineIdx++) {
        const start = lineIdx * 3;
        const pickedEvens = start + 3 <= evens.length ? evens.slice(start, start + 3) : evens.slice(0, 3);
        const pickedOdds = start + 3 <= odds.length ? odds.slice(start, start + 3) : odds.slice(0, 3);
        lines.push({
          line: lineIdx + 1,
          numbers: [...pickedEvens, ...pickedOdds].sort((a, b) => a - b),
          reintegro: bestReintegro,
        });
      }
      return { lines, reintegro: bestReintegro };
    }

    if (strategy === 'highlow') {
      const lows = sortedHot.filter((n) => n <= 24);
      const highs = sortedHot.filter((n) => n >= 25);
      const usedCount = new Map<number, number>();
      const lines: BetLine[] = [];

      const pickBucket = (bucket: number[], qty: number, tensUsed: Set<number>) => {
        const out: number[] = [];
        const pickedSet = new Set<number>();
        for (let step = 0; step < qty; step++) {
          let best = bucket[0];
          let bestScore = Number.POSITIVE_INFINITY;
          for (let i = 0; i < bucket.length; i++) {
            const n = bucket[i];
            if (pickedSet.has(n)) continue;
            const ten = Math.floor(n / 10);
            const sameTenPenalty = tensUsed.has(ten) ? 18 : 0;
            const reusePenalty = (usedCount.get(n) ?? 0) * 55;
            const score = reusePenalty + sameTenPenalty + i * 1.1;
            if (score < bestScore) {
              bestScore = score;
              best = n;
            }
          }
          pickedSet.add(best);
          tensUsed.add(Math.floor(best / 10));
          usedCount.set(best, (usedCount.get(best) ?? 0) + 1);
          out.push(best);
        }
        return out;
      };

      for (let lineIdx = 0; lineIdx < count; lineIdx++) {
        const tensUsed = new Set<number>();
        const pickedLows = pickBucket(lows, 3, tensUsed);
        const pickedHighs = pickBucket(highs, 3, tensUsed);
        lines.push({
          line: lineIdx + 1,
          numbers: [...pickedLows, ...pickedHighs].sort((a, b) => a - b),
          reintegro: bestReintegro,
        });
      }
      return { lines, reintegro: bestReintegro };
    }

    if (strategy === 'antidates') {
      const antiZone = sortedHot.filter((n) => n >= 32);
      const midZone = sortedHot.filter((n) => n < 32);
      const usedCount = new Map<number, number>();
      const lines: BetLine[] = [];

      for (let lineIdx = 0; lineIdx < count; lineIdx++) {
        const picked: number[] = [];
        const pickedSet = new Set<number>();
        // Las 3 primeras líneas usan solo zona 32-49; si piden 4..8, combinan 5 de 32-49 + 1 alta de apoyo
        const targetAnti = count <= 3 || lineIdx < 3 ? 6 : 5;
        if (lineIdx < 3 && (lineIdx + 1) * 6 <= antiZone.length) {
          const slice = antiZone.slice(lineIdx * 6, lineIdx * 6 + 6);
          slice.forEach((n) => {
            picked.push(n);
            pickedSet.add(n);
            usedCount.set(n, (usedCount.get(n) ?? 0) + 1);
          });
        } else {
          while (picked.length < targetAnti) {
            let best = antiZone[0];
            let bestScore = Number.POSITIVE_INFINITY;
            for (let i = 0; i < antiZone.length; i++) {
              const n = antiZone[i];
              if (pickedSet.has(n)) continue;
              const score = (usedCount.get(n) ?? 0) * 60 + i * 1.2;
              if (score < bestScore) {
                bestScore = score;
                best = n;
              }
            }
            picked.push(best);
            pickedSet.add(best);
            usedCount.set(best, (usedCount.get(best) ?? 0) + 1);
          }
          while (picked.length < 6) {
            const support = midZone.find((n) => !pickedSet.has(n) && (usedCount.get(n) ?? 0) === 0)
              ?? midZone.find((n) => !pickedSet.has(n))
              ?? 31;
            picked.push(support);
            pickedSet.add(support);
            usedCount.set(support, (usedCount.get(support) ?? 0) + 1);
          }
        }
        lines.push({
          line: lineIdx + 1,
          numbers: picked.sort((a, b) => a - b),
          reintegro: bestReintegro,
        });
      }
      return { lines, reintegro: bestReintegro };
    }

    const sortedNumbers = Array.from({ length: 49 }, (_, i) => i + 1)
      .sort((a, b) => {
        const freqA = stats.numberCounts.get(a) ?? 0;
        const freqB = stats.numberCounts.get(b) ?? 0;
        return strategy === 'cold' ? freqA - freqB || a - b : freqB - freqA || a - b;
      });

    const lines: BetLine[] = [];
    for (let lineIdx = 0; lineIdx < count; lineIdx++) {
      const startIdx = lineIdx * 6;
      const betNums = startIdx + 6 <= sortedNumbers.length
        ? sortedNumbers.slice(startIdx, startIdx + 6).sort((a, b) => a - b)
        : sortedNumbers.slice(0, 6).sort((a, b) => a - b);
      lines.push({
        line: lineIdx + 1,
        numbers: betNums,
        reintegro: bestReintegro,
      });
    }

    return { lines, reintegro: bestReintegro };
  }, []);

  const buildFrequentNumbersMessage = (stats: OfficialStats) => {
    if (stats.totalDraws === 0) {
      return `No se encontraron resultados oficiales en el periodo del ${formatDateShort(stats.fromDate)} al ${formatDateShort(stats.toDate)}.`;
    }
    const allNumbersSorted = Array.from({ length: 49 }, (_, index) => [index + 1, stats.numberCounts.get(index + 1) ?? 0] as [number, number])
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const hotNumbers = allNumbersSorted.slice(0, 25);
    const coldNumbers = [...allNumbersSorted].reverse().slice(0, 24);
    const allComplements = [...stats.complementCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const allReintegros = Array.from({ length: 10 }, (_, r) => [r, stats.reintegroCounts.get(r) ?? 0] as [number, number])
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const sourceText = stats.source === 'official'
      ? 'Histórico oficial completo de La Primitiva (lunes, jueves y sábados).'
      : 'Calculado con los sorteos registrados en la app.';

    return `📈 *ESTADÍSTICA COMPLETA DE LA PRIMITIVA (01–49)*\n` +
      `📅 *Periodo seleccionado:* ${formatDateShort(stats.fromDate)} al ${formatDateShort(stats.toDate)}\n` +
      `🎰 *Sorteos analizados:* ${stats.totalDraws}\n\n` +
      `🔥 *Mitad superior (más frecuentes, 1.º al 25.º):*\n` +
      `${hotNumbers.map(([number, times]) => `${pad2(number)} (${times}v)`).join(' · ')}\n\n` +
      `❄️ *Mitad inferior (menos frecuentes/frías, 49.º al 26.º):*\n` +
      `${coldNumbers.map(([number, times]) => `${pad2(number)} (${times}v)`).join(' · ')}\n\n` +
      `➕ *Complementarios salidos (${allComplements.length}):*\n` +
      `${allComplements.length ? allComplements.map(([number, times]) => `${pad2(number)} (${times}v)`).join(' · ') : 'Sin datos'}\n\n` +
      `🎯 *Todos los reintegros (0–9):*\n` +
      `${allReintegros.map(([number, times]) => `R${number} (${times}v)`).join(' · ')}\n\n` +
      sourceText;
  };

  const buildAiTabShareMessage = (stats: OfficialStats) => {
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const strategySections: { id: BetStrategy; heading: string }[] = [
      { id: 'reduced', heading: '1. Sistema Reducido de Peña (Cobertura Matemática)' },
      { id: 'gauss', heading: '2. Suma Óptima (Campana de Gauss: 115–185)' },
      { id: 'balanced', heading: '3. Fórmula de Oro (3 Pares / 3 Impares)' },
      { id: 'highlow', heading: '4. Equilibrio Altos / Bajos y Decenas (3B + 3A)' },
      { id: 'hot', heading: '5. Bolas Más Frecuentes' },
      { id: 'cold', heading: '6. Números Fríos (Atrasados)' },
      { id: 'antidates', heading: '7. Antifechas / Premios Menos Compartidos (32–49)' },
    ];

    const strategiesText = strategySections.map(({ id, heading }) => {
      const { lines, reintegro } = computeBetsByStrategy(stats, calcBetCount, id);
      const formattedLines = lines
        .map((l) => `  • #${l.line}: ${l.numbers.map(pad2).join('-')} (Suma ${l.numbers.reduce((a, b) => a + b, 0)})`)
        .join('\n');
      return `*${heading}* (R${reintegro})\n${formattedLines}`;
    }).join('\n\n');

    const reintegrosRanking = Array.from({ length: 10 }, (_, r) => ({
      reintegro: r,
      count: stats.reintegroCounts.get(r) ?? 0,
    })).sort((a, b) => b.count - a.count || a.reintegro - b.reintegro);
    const reintegrosText = reintegrosRanking
      .map((item, idx) => `${idx + 1}.º R${item.reintegro}: ${item.count}v (${((item.count / (stats.totalDraws || 1)) * 100).toFixed(1)}%)`)
      .join(' · ');

    const allNumbersSorted = Array.from({ length: 49 }, (_, i) => [i + 1, stats.numberCounts.get(i + 1) ?? 0] as [number, number])
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const allComplements = [...stats.complementCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);

    const fixedQueriesText = syndicate.fixedQueries.length > 0
      ? `\n\n📌 *Consultas fijas guardadas (${syndicate.fixedQueries.length}):*\n` +
        syndicate.fixedQueries.map((q) => `• *${q.title}:* ${q.result}`).join('\n')
      : '';

    return `🤖 *HERRAMIENTAS E IA (${syndicate.name})* 🎰\n` +
      `📅 *9. Rango analizado:* ${formatDateShort(stats.fromDate)} al ${formatDateShort(stats.toDate)} (${stats.totalDraws} sorteos · ${calcBetCount} apuestas por estrategia)\n\n` +
      `${strategiesText}\n\n` +
      `*8. Estudio de Reintegros y Rentabilidad (0–9):*\n` +
      `${reintegrosText}\n\n` +
      `📊 *Ranking completo de los 49 números (01–49):*\n` +
      `${allNumbersSorted.map(([n, times]) => `${pad2(n)}(${times})`).join(' · ')}\n\n` +
      `➕ *Complementarios:* ${allComplements.length ? allComplements.map(([n, times]) => `${pad2(n)}(${times})`).join(' · ') : 'Sin datos'}` +
      fixedQueriesText;
  };

  const buildCalculatedBetsMessage = (stats: OfficialStats, count: number, strategy: BetStrategy = 'reduced') => {
    const { lines, reintegro } = computeBetsByStrategy(stats, count, strategy);
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const linesText = lines
      .map(
        (l) =>
          `Apuesta #${l.line}: ${l.numbers.map(pad2).join(' - ')}` +
          `  (Suma: ${l.numbers.reduce((a, b) => a + b, 0)} · Apariciones: ${l.numbers.map((n) => stats.numberCounts.get(n) ?? 0).join('/')})`
      )
      .join('\n');

    const titleByStrategy: Record<BetStrategy, string> = {
      reduced: `🧮 *${count} APUESTAS EN SISTEMA REDUCIDO DE PEÑA* 🎯`,
      gauss: `📊 *${count} APUESTAS POR SUMA ÓPTIMA (GAUSS 115–185)* 🎰`,
      balanced: `⚖️ *${count} APUESTAS FÓRMULA 3 PARES / 3 IMPARES* 🎱`,
      highlow: `🔀 *${count} APUESTAS EQUILIBRIO ALTOS/BAJOS Y DECENAS* 🧩`,
      hot: `🎯 *${count} APUESTAS CALCULADAS POR MAYOR FRECUENCIA* 🎰`,
      cold: `❄️ *${count} APUESTAS DE NÚMEROS FRÍOS (BOLAS ATRASADAS)* 🎲`,
      antidates: `💎 *${count} APUESTAS ANTIFECHAS (ZONA 32–49)* 🏆`,
    };

    const criteriaByStrategy: Record<BetStrategy, string> = {
      reduced: `Criterio: sistema reducido matemático sobre las bolas más repetidas del periodo para maximizar la cobertura de premios de 3 y 4 aciertos.`,
      gauss: `Criterio: más del 70% de los sorteos oficiales suman entre 115 y 185 (campana de Gauss centrada en 150).`,
      balanced: `Criterio: combina los números más frecuentes respetando la simetría 3 pares / 3 impares presente en más del 65% de los sorteos.`,
      highlow: `Criterio: combina 3 bolas bajas (1–24) y 3 altas (25–49) repartidas en varias decenas (~63% de los sorteos).`,
      hot: `Criterio: cada apuesta selecciona los 6 números que más veces han salido en La Primitiva en el periodo seleccionado.`,
      cold: `Criterio: selecciona las bolas más atrasadas (menos frecuentes) buscando la corrección estadística hacia la media.`,
      antidates: `Criterio: prioriza bolas entre el 32 y el 49 evitando fechas de cumpleaños (1–31) para reducir premios compartidos.`,
    };

    return `${titleByStrategy[strategy]}\n` +
      `📅 *Rango analizado:* ${formatDateShort(stats.fromDate)} – ${formatDateShort(stats.toDate)} (${stats.totalDraws} sorteos oficiales)\n` +
      `💰 *Coste total:* ${count} € (${count} apuestas × 1 €)\n\n` +
      `${linesText}\n\n` +
      `🎯 *Reintegro más repetido:* R${reintegro} (con ${stats.reintegroCounts.get(reintegro) ?? 0} apariciones)\n\n` +
      criteriaByStrategy[strategy];
  };

  const buildReintegrosReportMessage = (stats: OfficialStats) => {
    const ranking = Array.from({ length: 10 }, (_, i) => i)
      .map((r) => ({ reintegro: r, count: stats.reintegroCounts.get(r) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.reintegro - b.reintegro);
    return `🎯 *ESTUDIO DE REINTEGROS Y RENTABILIDAD* 💰\n` +
      `📅 *Periodo:* ${formatDateShort(stats.fromDate)} – ${formatDateShort(stats.toDate)} (${stats.totalDraws} sorteos analizados)\n\n` +
      `Ranking de reintegros oficiales:\n` +
      ranking.map((item, idx) => `${idx + 1}º -> Reintegro ${item.reintegro}: ${item.count} veces (${((item.count / (stats.totalDraws || 1)) * 100).toFixed(1)}%)`).join('\n') +
      `\n\n💡 En La Primitiva, el reintegro devuelve el 100% de la apuesta (1 € por cada línea jugada). Jugar con el reintegro de mayor frecuencia maximiza las semanas en que el boleto de la peña sale gratis.`;
  };

  const openBetCalculator = (strategy: BetStrategy) => {
    setCalcBetStrategy(strategy);
    setShowCalculateBetModal(true);
    if (!officialStats || officialStats.fromDate !== statsFromDate || officialStats.toDate !== statsToDate) {
      void loadOfficialStatsRange(statsFromDate, statsToDate);
    }
  };

  const openReintegrosStudy = () => {
    setShowReintegrosModal(true);
    if (!officialStats || officialStats.fromDate !== statsFromDate || officialStats.toDate !== statsToDate) {
      void loadOfficialStatsRange(statsFromDate, statsToDate);
    }
  };

  const handleShowFrequentNumbers = async () => {
    const stats = await loadOfficialStatsRange(statsFromDate, statsToDate);
    await showFixedResult(buildFrequentNumbersMessage(stats), 'Estadística de números más frecuentes copiada.');
  };

  const handleShowCalculatedBets = async (count = calcBetCount, strategy = calcBetStrategy) => {
    const stats = await loadOfficialStatsRange(statsFromDate, statsToDate);
    const labelMap: Record<BetStrategy, string> = {
      reduced: 'de sistema reducido',
      gauss: 'por suma óptima',
      balanced: 'equilibradas 3P/3I',
      highlow: 'altos/bajos y decenas',
      hot: 'por frecuencia',
      cold: 'de números fríos',
      antidates: 'antifechas (32–49)',
    };
    await showFixedResult(buildCalculatedBetsMessage(stats, count, strategy), `${count} apuestas ${labelMap[strategy]} copiadas al portapapeles.`);
  };

  const handleShowReintegrosReport = async () => {
    const stats = await loadOfficialStatsRange(statsFromDate, statsToDate);
    await showFixedResult(buildReintegrosReportMessage(stats), 'Informe de reintegros copiado al portapapeles.');
  };

  const showFixedResult = async (text: string, copiedMessage: string) => {
    setAiResponse(text);
    await copyToClipboard(text, 'Copiado', copiedMessage);
  };

  const handleRunFixedQuery = async (query: FixedQuery) => {
    await showFixedResult(query.result, 'Resultado copiado al portapapeles.');
  };

  const handleAddFixedQuery = async (event: FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const title = fixedQueryForm.title.trim();
    const result = fixedQueryForm.result.trim();
    if (!title || !result) return;
    const query: FixedQuery = {
      id: `fq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      description: fixedQueryForm.description.trim(),
      result,
    };
    const ok = await commit((prev) => ({ ...prev, fixedQueries: [...prev.fixedQueries, query] }));
    if (ok) {
      setFixedQueryForm({ title: '', description: '', result: '' });
      setShowFixedQueryModal(false);
      showToast('success', 'Opción fija añadida y sincronizada con todos los socios.', 'Opción añadida');
    } else {
      showToast('error', 'No se pudo guardar la opción fija.', 'Error');
    }
  };

  const handleDeleteFixedQuery = async (id: string) => {
    if (!isAdmin) return;
    const ok = await commit((prev) => ({ ...prev, fixedQueries: prev.fixedQueries.filter((query) => query.id !== id) }));
    showToast(ok ? 'success' : 'error', ok ? 'Opción fija eliminada.' : 'No se pudo eliminar la opción.', 'Opciones fijas');
  };

  const handleToggleAdminMode = async () => {
    if (isAdmin) {
      await ensureSocioAuth(true);
      showToast('info', 'Has cambiado a Modo Consulta (vista de socio).', 'Modo Consulta Activado');
    } else {
      setShowAdminPinModal(true);
      setAdminPinInput('');
      setAdminPinError(false);
    }
  };

  const handleVerifyAdminPin = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const adminAuth = await authenticateAdmin(adminPinInput);
      updateAuth(adminAuth);
      setShowAdminPinModal(false);
      showToast('success', 'Modo administrador activado. Ya tienes acceso completo de gestión.', 'Administrador Autenticado');
    } catch {
      setAdminPinError(true);
      showToast('error', 'PIN incorrecto o demasiados intentos.', 'Acceso Denegado');
    }
  };

  const handleViewDrawDetails = useCallback((draw: DrawRecord) => {
    setNewDrawAlert(null);
    setDrawMonthFilter('all');
    setOnlyPrizesFilter(false);
    setActiveTab('sorteos');
    setHighlightedDrawId(draw.id);
    if (draw.ticketImage) {
      setViewingTicketDraw(draw);
    }
    window.setTimeout(() => {
      document.getElementById(`draw-card-${draw.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    window.setTimeout(() => {
      setHighlightedDrawId((curr) => (curr === draw.id ? null : curr));
    }, 4500);
  }, []);

  const renderDrawCard = (draw: DrawRecord, compact = false) => (
    <DrawCard
      key={draw.id}
      draw={draw}
      compact={compact}
      highlighted={highlightedDrawId === draw.id}
      canUploadTicket={canAddBets}
      isAdmin={isAdmin}
      canDelete={canDeleteDraw(draw)}
      isExtracting={extractingDrawId === draw.id}
      onViewTicket={() => setViewingTicketDraw(draw)}
      onUploadTicket={() => void handleUploadTicketPhoto(draw.id)}
      onExtractFromTicket={() => void handleReExtractDrawTicket(draw)}
      onEditCombination={(kind, line) => handleOpenWinningModal(draw, kind, line)}
      onDelete={() => void handleDeleteDraw(draw)}
    />
  );

  const renderPaymentPill = (member: Member, monthKey = activeMonth, compact = false) => {
    const paid = isPaidInMonth(member.id, monthKey);
    const payment = syndicate.monthlyPayments.find((p) => p.month === monthKey && p.memberId === member.id);
    return (
      <span
        className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-semibold border whitespace-nowrap shrink-0 max-w-full ${
          paid
            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
            : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
        }`}
      >
        {paid ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <Clock className="w-3.5 h-3.5 shrink-0" />}
        {paid ? (compact ? 'Pagado' : `Pagado · ${money(payment?.amount ?? syndicate.monthlyFee)}`) : 'Pendiente'}
      </span>
    );
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-slate-900 text-slate-100 flex flex-col font-sans">
      {showChristmasIntro && (
        <ChristmasIntro memberNames={introMemberNames} onComplete={handleChristmasIntroComplete} />
      )}
      <ChristmasSnowfall enabled={!showChristmasIntro} intensity="light" />
      <input type="file" ref={fileInputRef} accept="image/*" className="hidden" onChange={handleFileInputChange} />
      <input type="file" ref={importInputRef} accept="application/json" className="hidden" onChange={handleImportData} />

      {/* ---------- CABECERA FIJA ---------- */}
      <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/95 backdrop-blur pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        <div className="max-w-7xl mx-auto px-3 py-2 sm:px-6 sm:py-3 flex flex-col gap-1.5 sm:gap-2.5">
          {/* Fila principal: Logo + Nombre completo de la peña + Acciones (en tablet/escritorio) */}
          <div className="flex items-center justify-between gap-3 min-w-0">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
              <img
                src="/icons/icon-192.png"
                alt={syndicate.name}
                className="w-9 h-9 sm:w-11 sm:h-11 shrink-0 rounded-xl object-cover border border-amber-500/40 shadow-md shadow-amber-500/15"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[15px] sm:text-lg font-extrabold tracking-tight text-white leading-tight break-words">
                  {syndicate.name}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                  <span className="hidden sm:inline text-xs text-slate-400">Control Oficial de Lotería Primitiva</span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-400 font-medium">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 sm:hidden ${serverError ? 'bg-rose-400' : isSyncing || !hasSyncedFromServer ? 'bg-amber-400 animate-ping' : 'bg-emerald-400'}`}
                      title={serverError ? 'Sin conexión' : isSyncing || !hasSyncedFromServer ? 'Sincronizando...' : 'En vivo'}
                    />
                    <span className="sm:px-2 sm:py-0.5 sm:rounded sm:bg-emerald-500/10 sm:border sm:border-emerald-500/30">
                      {!hasSyncedFromServer && !serverError
                        ? 'Sincronizando cifras...'
                        : `${paidThisMonth.size}/${syndicate.members.length} pagados · ${monthNameFromKey(activeMonth)}`}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            {/* Botones de acción en tablet/escritorio */}
            <div className="hidden sm:flex items-center justify-end gap-2 shrink-0">
              <div
                className="hidden md:flex items-center gap-1.5 px-2.5 py-1 text-[11px] rounded-lg bg-slate-900 border border-slate-800 text-slate-400 shrink-0"
                title={serverError ? 'El servidor no responde: se muestran los datos guardados localmente' : `Sincronizado. Última actualización: ${lastSyncTime || 'Conectado'}`}
              >
                <span className={`w-2 h-2 rounded-full ${serverError ? 'bg-rose-400' : isSyncing || !hasSyncedFromServer ? 'bg-amber-400 animate-ping' : 'bg-emerald-400 animate-pulse'}`} />
                <span>{serverError ? 'Sin conexión' : isSyncing || !hasSyncedFromServer ? 'Sincronizando...' : 'En vivo'}</span>
              </div>

              <button
                onClick={() => void handleToggleAdminMode()}
                className={`h-9 px-3 text-xs font-semibold rounded-lg transition-all border shrink-0 whitespace-nowrap flex items-center justify-center gap-1.5 ${isAdmin ? 'bg-amber-500/10 text-amber-400 border-amber-500/30 hover:bg-amber-500/20' : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'}`}
                title={isAdmin ? 'Cambiar a vista de socio' : 'Identificarse como administrador'}
              >
                {isAdmin ? <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> : <Eye className="w-3.5 h-3.5 shrink-0" />}
                <span className="hidden xl:inline">{isAdmin ? 'Modo Administrador' : 'Modo Consulta (Socio)'}</span>
                <span className="xl:hidden">{isAdmin ? 'Admin' : 'Socio'}</span>
              </button>

              {isAdmin && (
                <button onClick={() => setShowPermissionsModal(true)} className="h-9 px-2.5 text-xs font-semibold text-amber-300 bg-amber-950/70 hover:bg-amber-900 border border-amber-500/40 rounded-lg shrink-0 whitespace-nowrap flex items-center justify-center gap-1" title="Gestión de permisos y PIN">
                  <Shield className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden md:inline">Permisos</span>
                </button>
              )}

              <button onClick={() => void handleExportData()} className="flex h-9 p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg shrink-0 items-center justify-center" title="Descargar copia de seguridad (JSON)">
                <Download className="w-4 h-4 shrink-0" />
              </button>
              {isAdmin && (
                <button onClick={() => importInputRef.current?.click()} className="flex h-9 p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg shrink-0 items-center justify-center" title="Importar copia de seguridad (JSON)">
                  <Upload className="w-4 h-4 shrink-0" />
                </button>
              )}

              <button onClick={() => void handleShareCurrentTab()} className="h-9 px-3 text-xs font-medium text-emerald-300 bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-700/60 rounded-lg shrink-0 whitespace-nowrap flex items-center justify-center gap-1.5" title={`Copiar datos de «${getShareTabTitle(activeTab)}» para WhatsApp`}>
                <Share2 className="w-3.5 h-3.5 shrink-0" />
                <span>{copiedNotification ? '¡Copiado!' : 'Compartir'}</span>
              </button>

              {canAddBets && (
                <button onClick={() => openNewDrawModal()} className="h-9 px-3.5 border border-amber-400/80 text-xs font-semibold text-slate-950 bg-gradient-to-r from-amber-400 to-amber-500 rounded-lg hover:from-amber-300 hover:to-amber-400 transition-colors whitespace-nowrap shrink-0 shadow-md flex items-center justify-center gap-1.5" title={isAdmin ? 'Nuevo Boleto' : 'Añadir Mi Boleto'}>
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>{isAdmin ? 'Nuevo Boleto' : 'Añadir Mi Boleto'}</span>
                </button>
              )}

            </div>
          </div>

          {/* Fila de acciones en móvil: deja la fila superior 100% libre para el nombre de la peña */}
          <div className="flex sm:hidden items-center gap-1.5">
            <button
              onClick={() => void handleToggleAdminMode()}
              className={`h-9 px-2.5 text-[11px] font-semibold rounded-lg transition-all border shrink-0 whitespace-nowrap flex items-center justify-center gap-1 ${isAdmin ? 'bg-amber-500/10 text-amber-400 border-amber-500/30' : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'}`}
              title={isAdmin ? 'Cambiar a vista de socio' : 'Identificarse como administrador'}
            >
              {isAdmin ? <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> : <Eye className="w-3.5 h-3.5 shrink-0" />}
              <span>{isAdmin ? 'Admin' : 'Socio'}</span>
            </button>

            {isAdmin && (
              <button
                onClick={() => setShowPermissionsModal(true)}
                className="h-9 w-9 text-amber-300 bg-amber-950/70 hover:bg-amber-900 border border-amber-500/40 rounded-lg flex items-center justify-center shrink-0"
                title="Gestión de permisos y PIN"
                aria-label="Permisos"
              >
                <Shield className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              onClick={() => void handleShareCurrentTab()}
              className="h-9 flex-1 px-2 text-[11px] font-semibold text-emerald-300 bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-700/60 rounded-lg whitespace-nowrap flex items-center justify-center gap-1 min-w-0"
              title={`Copiar datos de «${getShareTabTitle(activeTab)}» para WhatsApp`}
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{copiedNotification ? '¡Copiado!' : 'Compartir'}</span>
            </button>

            {canAddBets && (
              <button
                onClick={() => openNewDrawModal()}
                className="h-9 flex-1 px-2 border border-amber-400/80 text-[11px] font-bold text-slate-950 bg-gradient-to-r from-amber-400 to-amber-500 rounded-lg hover:from-amber-300 hover:to-amber-400 transition-colors whitespace-nowrap shadow-md flex items-center justify-center gap-1 min-w-0"
                title={isAdmin ? 'Nuevo Boleto' : 'Añadir Mi Boleto'}
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{isAdmin ? 'Boleto' : 'Boleto'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Navegación de escritorio en barra propia: nunca pisa ni comprime el nombre de la peña */}
        <nav className="hidden lg:block border-t border-slate-800/70 bg-slate-950/70">
          <div className="max-w-7xl mx-auto px-6 flex items-center gap-6 text-sm font-medium text-slate-400">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`transition-colors whitespace-nowrap shrink-0 py-2.5 flex items-center gap-1.5 border-b-2 ${
                  activeTab === tab.id
                    ? 'text-amber-400 font-semibold border-amber-400'
                    : 'border-transparent hover:text-white'
                }`}
              >
                {tab.id === 'ai' && <Sparkles className="w-3.5 h-3.5 text-amber-400" />}
                {tab.label}
                {tab.id === 'sorteos' ? ` (${syndicate.draws.length})` : ''}
                {tab.id === 'cuotas' && syndicate.members.length > paidThisMonth.size ? ` (${syndicate.members.length - paidThisMonth.size})` : ''}
              </button>
            ))}
          </div>
        </nav>
        {/* Pestañas móviles y tablet integradas dentro de la cabecera fija (sin scroll lateral) */}
        <nav
          aria-label="Secciones principales"
          className="border-t border-slate-800/70 bg-slate-950/80 px-2.5 py-1.5 lg:hidden"
        >
          {/* Móvil: 2 filas equilibradas (4 arriba + 3 abajo) para ver todas las pestañas a la vez */}
          <div className="space-y-1 sm:hidden">
            <div className="grid grid-cols-4 gap-1">
              {TABS.slice(0, 4).map((tab) => {
                const active = activeTab === tab.id;
                const pendingCount = tab.id === 'cuotas' ? Math.max(syndicate.members.length - paidThisMonth.size, 0) : 0;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-1 py-1.5 rounded-lg border text-[11px] leading-tight text-center transition-colors flex items-center justify-center gap-1 min-w-0 ${
                      active
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 font-bold shadow-sm'
                        : 'bg-slate-900/70 text-slate-300 border-slate-800/80 font-medium hover:text-white'
                    }`}
                  >
                    <span className="truncate">{tab.short}</span>
                    {tab.id === 'sorteos' && (
                      <span className={`text-[10px] font-mono ${active ? 'text-amber-200' : 'text-slate-400'}`}>
                        {syndicate.draws.length}
                      </span>
                    )}
                    {pendingCount > 0 && (
                      <span className="text-[10px] px-1 rounded bg-rose-500/20 text-rose-300 font-bold">
                        {pendingCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-3 gap-1">
              {TABS.slice(4).map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-1.5 py-1.5 rounded-lg border text-[11px] leading-tight text-center transition-colors flex items-center justify-center gap-1 min-w-0 ${
                      active
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 font-bold shadow-sm'
                        : 'bg-slate-900/70 text-slate-300 border-slate-800/80 font-medium hover:text-white'
                    }`}
                  >
                    {tab.id === 'ai' && <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />}
                    <span className="truncate">{tab.short}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tablet (sm a md): las 7 pestañas en una sola fila sin scroll */}
          <div className="hidden sm:grid grid-cols-7 gap-1.5 max-w-7xl mx-auto">
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              const pendingCount = tab.id === 'cuotas' ? Math.max(syndicate.members.length - paidThisMonth.size, 0) : 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2 py-1.5 rounded-lg border text-xs leading-tight text-center transition-colors flex items-center justify-center gap-1 min-w-0 ${
                    active
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 font-bold'
                      : 'bg-slate-900/70 text-slate-300 border-slate-800/80 font-medium hover:text-white'
                  }`}
                >
                  {tab.id === 'ai' && <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                  <span className="truncate">{tab.short}</span>
                  {tab.id === 'sorteos' && (
                    <span className="text-[11px] font-mono opacity-80">({syndicate.draws.length})</span>
                  )}
                  {pendingCount > 0 && (
                    <span className="text-[10px] px-1 rounded bg-rose-500/20 text-rose-300 font-bold">
                      {pendingCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      {visibleNewDrawAlert && (
        <div className="relative overflow-hidden border-b-2 border-amber-400/70 bg-gradient-to-r from-emerald-950/90 via-amber-950/85 to-emerald-950/90 px-3 sm:px-6 py-3 shadow-lg shadow-amber-500/15 animate-partyPop">
          <div aria-hidden="true" className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 h-24 w-72 rounded-full bg-amber-400/20 blur-2xl" />
          <div className="relative max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-300 via-amber-400 to-emerald-400 text-slate-950 flex items-center justify-center shadow-lg shadow-amber-500/30 ring-2 ring-amber-300/50 shrink-0">
                <PartyPopper className="w-5 h-5 animate-bounce" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/50 text-amber-200 text-[10px] font-black uppercase tracking-wider">
                    <Sparkles className="w-3 h-3 text-amber-300" />
                    ¡Boleto en juego!
                  </span>
                  <span className="text-[11px] font-bold text-emerald-300">¡Mucha suerte, peña! 🍀</span>
                </div>
                <p className="text-xs sm:text-sm font-bold text-white leading-snug break-words">
                  Sorteo #{visibleNewDrawAlert.index} · {visibleNewDrawAlert.dayOfWeek} {visibleNewDrawAlert.displayDate} ·{' '}
                  <span className="text-amber-300">{money(visibleNewDrawAlert.betCost)}</span>
                  {drawBetLines(visibleNewDrawAlert).length > 0 && (
                    <span className="text-slate-300 font-medium"> ({drawBetLines(visibleNewDrawAlert).length} apuestas)</span>
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <button
                type="button"
                onClick={() => handleViewDrawDetails(visibleNewDrawAlert)}
                className="px-3.5 py-2 text-xs font-extrabold text-slate-950 bg-gradient-to-r from-amber-300 via-amber-400 to-emerald-300 hover:from-amber-200 hover:to-emerald-200 rounded-xl shadow-md shadow-amber-500/25 flex items-center gap-1.5 transition-all active:scale-[0.97]"
              >
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span>Ver boleto</span>
              </button>
              <button
                type="button"
                onClick={() => setNewDrawAlert(null)}
                className="p-2 rounded-xl text-amber-200/80 hover:text-white hover:bg-slate-900/60 transition-colors"
                aria-label="Cerrar aviso"
                title="Cerrar aviso"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full min-w-0 mx-auto py-4 sm:py-6 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] space-y-6 sm:space-y-8 overflow-x-clip">
        {!hasSyncedFromServer && !serverError ? (
          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-8 sm:p-12 flex flex-col items-center justify-center text-center gap-3 shadow-xl">
            <RefreshCw className="w-7 h-7 text-amber-400 animate-spin" />
            <div className="text-base font-bold text-white">Cargando datos actualizados de la peña…</div>
            <p className="text-xs text-slate-400 max-w-sm">
              Sincronizando la caja disponible, cuotas y sorteos con el servidor para mostrar siempre las cifras exactas.
            </p>
          </div>
        ) : (
        <>
        {!auth && (
          <div className="bg-emerald-950/40 border border-emerald-500/30 rounded-xl px-3.5 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-200">
            <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
              <Eye className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
              <p className="leading-relaxed break-words">
                Estás en <strong className="text-white font-semibold">vista de consulta</strong>. Los datos se actualizan en tiempo real según los gestiona el administrador.
              </p>
            </div>
            <button
              onClick={() => setShowAdminPinModal(true)}
              className="self-start sm:self-center shrink-0 text-amber-300 hover:text-amber-200 hover:underline font-semibold"
            >
              ¿Eres administrador? Entrar
            </button>
          </div>
        )}

        {/* ================= RESUMEN ================= */}
        {activeTab === 'resumen' && (
          <div className="space-y-5 sm:space-y-8 min-w-0">
            {inPlayDraws.length > 0 && (
              <section className="bg-gradient-to-br from-amber-950/40 via-slate-950/90 to-slate-950 border border-amber-500/45 rounded-2xl p-3.5 sm:p-5 space-y-3.5 shadow-xl min-w-0 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-amber-500/20 pb-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
                        <Calendar className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 shrink-0" />
                        <span>
                          {inPlayDraws.length === 1
                            ? 'Boleto pendiente en juego'
                            : `Boletos pendientes en juego (${inPlayDraws.length})`}
                        </span>
                      </h2>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border bg-amber-500/15 text-amber-300 border-amber-500/30">
                        En juego · Lunes, Jueves y Sábado
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 mt-1">
                      Boleto ya registrado para el próximo sorteo de La Primitiva (lunes, jueves o sábado). El resultado se comprobará automáticamente a partir de las 22:00.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => { setActiveTab('sorteos'); setDrawMonthFilter('all'); setOnlyPrizesFilter(false); }}
                      className="px-3 py-1.5 text-xs font-semibold text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg transition-colors shrink-0"
                    >
                      Ver todos los sorteos
                    </button>
                  </div>
                </div>
                <div className="space-y-3">
                  {inPlayDraws.map((draw) => renderDrawCard(draw, false))}
                </div>
              </section>
            )}

            <div className="relative rounded-2xl bg-gradient-to-r from-emerald-950/70 via-slate-900 to-amber-950/50 border border-emerald-500/20 p-4 overflow-hidden shadow-2xl sm:p-8">
              <div className="absolute right-0 top-0 w-96 h-96 bg-emerald-500/5 rounded-full blur-3xl pointer-events-none" />
              <div className="relative z-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 sm:gap-6 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-medium text-emerald-400 mb-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" /> Control Oficial Centralizado de la Peña
                  </div>
                  <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight text-white mb-2 break-words">{syndicate.name}</h1>
                  <p className="text-slate-300 max-w-2xl text-sm leading-relaxed break-words">
                    Cuota mensual de <strong className="text-amber-300">{money(syndicate.monthlyFee)}</strong> por socio. En <strong>{monthNameFromKey(activeMonth)}</strong> hay {paidThisMonth.size} de {syndicate.members.length} pagados. Hemos jugado {syndicate.draws.length} sorteos y disponemos de <strong className="text-emerald-300">{money(totals.totalCaja)} en CAJA</strong> para seguir jugando o repartir.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-4">
              <StatCard label="Caja disponible" value={money(totals.totalCaja)} hint={`${totals.futureDrawsPossible} sorteos futuros`} icon={<Wallet className="w-3.5 h-3.5" />} highlighted />
              <StatCard label="Cuota mensual" value={money(syndicate.monthlyFee)} hint="Por socio y mes" icon={<Settings2 className="w-3.5 h-3.5" />} tone="amber" />
              <StatCard label={`Pagados en ${monthNameFromKey(activeMonth)}`} value={`${paidThisMonth.size} / ${syndicate.members.length}`} hint="Cuotas marcadas en verde" icon={<CheckCircle2 className="w-3.5 h-3.5" />} tone="emerald" />
              <StatCard label="Pendientes" value={String(Math.max(syndicate.members.length - paidThisMonth.size, 0))} hint="Cuotas marcadas en rojo" icon={<Clock className="w-3.5 h-3.5" />} tone="rose" />
              <StatCard label="Extras y premios" value={money(totals.totalExtras + totals.totalPremios)} hint={`Extras ${money(totals.totalExtras)} · premios ${money(totals.totalPremios)}`} icon={<Trophy className="w-3.5 h-3.5" />} tone="amber" />
              <StatCard label="Total aportado" value={money(totals.totalPagado)} hint={`Histórico ${money(totals.totalHistórico)} + cuotas ${money(totals.totalCuotas)} + extras ${money(totals.totalExtras)}`} icon={<ArrowDownRight className="w-3.5 h-3.5" />} tone="slate" />
            </div>

            {/* QUICK NAVIGATION / ACCESS CARDS TO OTHER TABS */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
              <button 
                onClick={() => setActiveTab('sorteos')}
                className="bg-slate-950/60 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 text-left transition-all space-y-2 group shadow-sm"
              >
                <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 group-hover:scale-110 transition-transform">
                  <Calendar className="w-4 h-4" />
                </div>
                <div className="text-base font-bold text-white">Sorteos y Boletos ({syndicate.draws.length})</div>
                <div className="text-xs text-slate-400">Ver todas las apuestas jugadas, fotos de boletos y combinaciones oficiales.</div>
              </button>

              <button 
                onClick={() => setActiveTab('cuotas')}
                className="bg-slate-950/60 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 text-left transition-all space-y-2 group shadow-sm"
              >
                <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 group-hover:scale-110 transition-transform">
                  <Users className="w-4 h-4" />
                </div>
                <div className="text-base font-bold text-white">Cuotas y Socios ({syndicate.members.length})</div>
                <div className="text-xs text-slate-400">Control mensual de pagos por socio, registro de cuotas y aportaciones extras.</div>
              </button>

              <button 
                onClick={() => setActiveTab('meses')}
                className="bg-slate-950/60 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 text-left transition-all space-y-2 group shadow-sm"
              >
                <div className="w-9 h-9 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 group-hover:scale-110 transition-transform">
                  <Clock className="w-4 h-4" />
                </div>
                <div className="text-base font-bold text-white">Arrastre de Meses</div>
                <div className="text-xs text-slate-400">Evolución mes a mes del saldo acumulado, gastos e ingresos de la peña.</div>
              </button>

              <button 
                onClick={() => setActiveTab('reparto')}
                className="bg-slate-950/60 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 text-left transition-all space-y-2 group shadow-sm"
              >
                <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 group-hover:scale-110 transition-transform">
                  <DollarSign className="w-4 h-4" />
                </div>
                <div className="text-base font-bold text-white">Reparto y Ganancias</div>
                <div className="text-xs text-slate-400">Simulación y ejecución de reparto de premios o caja entre los socios.</div>
              </button>

              <button 
                onClick={() => setActiveTab('ai')}
                className="bg-slate-950/60 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 text-left transition-all space-y-2 group shadow-sm"
              >
                <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 group-hover:scale-110 transition-transform">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="text-base font-bold text-white">Asistente IA y Estadísticas</div>
                <div className="text-xs text-slate-400">Generador de comunicados para WhatsApp, consultas inteligentes y estadísticas.</div>
              </button>
            </div>
          </div>
        )}

        {/* ================= CUOTAS Y EXTRAS ================= */}
        {activeTab === 'cuotas' && (
          <div className="space-y-6 min-w-0">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-extrabold text-white break-words">Cuotas Mensuales y Aportaciones Extras</h1>
                <p className="text-sm text-slate-400 break-words">
                  Tablero de {monthNameFromKey(activeMonth)}: verde = cuota pagada, rojo = pendiente. Cuota actual: <strong className="text-amber-300">{money(syndicate.monthlyFee)}</strong> por socio.
                </p>
              </div>
              {isAdmin && (
                <button
                  onClick={() => { setFeeInput(syndicate.monthlyFee); setShowFeeModal(true); }}
                  className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md flex items-center gap-1.5 shrink-0"
                >
                  <Settings2 className="w-4 h-4" /> Modificar cuota
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <StatCard label="Pagados" value={`${paidThisMonth.size} / ${syndicate.members.length}`} hint={monthNameFromKey(activeMonth)} icon={<CheckCircle2 className="w-3.5 h-3.5" />} tone="emerald" />
              <StatCard label="Pendientes" value={String(Math.max(syndicate.members.length - paidThisMonth.size, 0))} icon={<Clock className="w-3.5 h-3.5" />} tone="rose" hint="Marcados en rojo" />
              <StatCard label="Cuotas nuevas del mes" value={money(freshMoneyThisMonth)} hint="Dinero añadido a la caja" icon={<ArrowDownRight className="w-3.5 h-3.5" />} tone="blue" />
              <StatCard label="Aportaciones extras" value={money(totals.totalExtras)} hint={`${syndicate.extraContributions.length} registros`} icon={<Wallet className="w-3.5 h-3.5" />} tone="amber" />
            </div>

            <div className="bg-amber-500/10 border border-amber-400/35 rounded-2xl p-3.5 sm:p-5 shadow-md flex flex-wrap items-center justify-between gap-3 sm:gap-4 min-w-0 overflow-hidden">
              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3.5 min-w-0 w-full sm:w-auto">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center shrink-0">
                  <Calendar className="w-5 h-5 text-amber-300" />
                </div>
                <span className="text-sm sm:text-lg font-bold text-amber-100 tracking-tight">Mes del tablero:</span>
                <div className="relative inline-flex items-center max-w-full min-w-0">
                  <select
                    aria-label="Mes del tablero"
                    value={activeMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="appearance-none cursor-pointer max-w-full bg-amber-300/20 hover:bg-amber-300/30 text-amber-100 border border-amber-300/60 rounded-xl pl-3.5 pr-10 py-2 sm:py-2.5 text-sm sm:text-base font-bold shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-amber-300/50"
                  >
                    {syndicate.months.map((key) => (
                      <option key={key} value={key} className="bg-slate-900 text-white font-semibold">
                        {monthNameFromKey(key)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 w-5 h-5 text-amber-200 stroke-[2.25]" />
                </div>
              </div>
              {isAdmin && (
                <form onSubmit={handleAddMonth} className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
                  <input
                    type="month"
                    value={newMonthInput}
                    onChange={(e) => setNewMonthInput(e.target.value)}
                    className="min-w-0 flex-1 sm:flex-none max-w-full bg-slate-900 border border-emerald-400/40 text-xs sm:text-sm font-semibold text-white rounded-xl px-3 py-2 focus:outline-none focus:border-emerald-300"
                  />
                  <button type="submit" className="px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl shadow-md flex items-center gap-1.5 shrink-0">
                    <Plus className="w-4 h-4" /> Añadir mes
                  </button>
                </form>
              )}
            </div>

            <div className="bg-slate-950/60 border border-slate-800 rounded-2xl overflow-hidden min-w-0">
              <div className="px-3.5 py-3.5 sm:px-6 sm:py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-white flex items-center gap-2"><Users className="w-4 h-4 text-emerald-400 shrink-0" /> <span className="break-words">Control de cuotas · {monthNameFromKey(activeMonth)}</span></h2>
                  <p className="text-[11px] text-slate-400">Pulsa «Marcar pagado» o «Marcar pendiente» para actualizar el color de cada socio.</p>
                </div>
                <div className="flex items-center gap-3 text-[11px] shrink-0">
                  <span className="flex items-center gap-1.5 text-emerald-300"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Pagado</span>
                  <span className="flex items-center gap-1.5 text-rose-300"><span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> Pendiente</span>
                </div>
              </div>
              <div className="divide-y divide-slate-800/70">
                {syndicate.members.map((member) => {
                  const paid = isPaidInMonth(member.id);
                  return (
                    <div
                      key={member.id}
                      className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3 py-3 transition-colors sm:gap-3 sm:px-6 ${paid ? 'bg-emerald-950/20' : 'bg-rose-950/10'}`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
                        <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center font-bold text-white text-xs border shrink-0 ${paid ? 'bg-emerald-600/30 border-emerald-500/40' : 'bg-rose-600/20 border-rose-500/40'}`}>
                          {member.name.slice(0, 2)}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white leading-tight break-words">{member.name}</div>
                          <div className="text-[11px] text-slate-400">Cuota: {money(paymentsThisMonth.find((p) => p.memberId === member.id)?.amount ?? syndicate.monthlyFee)}</div>
                        </div>
                      </div>
                      <div className="flex flex-wrap sm:flex-nowrap items-center justify-end gap-1.5 sm:gap-3 ml-auto max-w-full">
                        <span className="shrink-0">{renderPaymentPill(member, activeMonth, true)}</span>
                        {isAdmin && (
                          <button
                            onClick={() => void handleToggleMonthlyPayment(member.id)}
                            className={`whitespace-nowrap px-2.5 sm:px-3 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors ${paid ? 'bg-rose-500/10 text-rose-300 border-rose-500/30 hover:bg-rose-500/20' : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'}`}
                          >
                            {paid ? 'Marcar pendiente' : 'Marcar pagado'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {syndicate.members.length === 0 && (
                  <p className="px-4 sm:px-6 py-6 text-xs text-slate-500 italic">No hay socios. Añádelos desde la pestaña «Socios».</p>
                )}
              </div>
            </div>

            <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2"><Wallet className="w-4 h-4 text-amber-400" /> Aportaciones Extras</h2>
                  <p className="text-xs text-slate-400">Aportaciones fuera de la cuota mensual. Total: <strong className="text-amber-300">{money(totals.totalExtras)}</strong>.</p>
                </div>
                {isAdmin && (
                  <button
                    onClick={() => setShowExtraModal(true)}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Añadir extra
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {syndicate.extraContributions.map((extra) => (
                  <div key={extra.id} className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0"><ArrowDownRight className="w-4 h-4" /></div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white leading-tight break-words">{extra.memberOrConcept}</div>
                        <div className="text-[11px] text-slate-400">{extra.date}{extra.notes ? ` · ${extra.notes}` : ''}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 ml-auto">
                      <span className="text-sm font-extrabold text-emerald-400 tabular-nums">+{money(extra.amount)}</span>
                      {isAdmin && (
                        <button onClick={() => void handleDeleteExtra(extra)} title="Eliminar extra" className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-950/30 rounded-lg">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {syndicate.extraContributions.length === 0 && <p className="text-xs text-slate-500 italic">No hay aportaciones extras registradas.</p>}
              </div>
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Los cuadros marcados como «histórico» ya estaban incluidos en el importe total de los socios, por eso no suman dinero dos veces a la caja. Noviembre de 2026 se creó con los 10 socios pagados; los meses que añadas empiezan con todos pendientes.
            </p>
          </div>
        )}

        {/* ================= SORTEOS ================= */}
        {activeTab === 'sorteos' && (
          <div className="space-y-6 min-w-0">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-extrabold text-white break-words">Sorteos Jugados, Combinaciones y Boletos</h1>
                <p className="text-sm text-slate-400 break-words">Todas nuestras apuestas jugadas por fecha: cada línea del boleto es una apuesta de 1 € (boletos de 4 o 5 apuestas). Lo que coincide con la oficial aparece en verde. Los sorteos de lunes, jueves y sábado se comprueban automáticamente desde las 22:00.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(isAdmin || inPlayDraws.length > 0 || duePendingDraws.length > 0) && (
                  <button
                    onClick={() => void handleRefreshResults()}
                    disabled={isRefreshingResults}
                    className="px-3 py-2 text-xs font-semibold text-sky-300 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 rounded-xl flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingResults ? 'animate-spin' : ''}`} />
                    {isRefreshingResults ? 'Comprobando...' : 'Comprobar resultados'}
                  </button>
                )}
                {canAddBets && (
                  <button onClick={() => openNewDrawModal()} className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md flex items-center gap-1.5">
                    <Plus className="w-4 h-4" /> {isAdmin ? 'Registrar Nuevo Boleto' : 'Añadir Mi Boleto'}
                  </button>
                )}
              </div>
            </div>

            {duePendingDraws.length > 0 && (
              <div className="bg-sky-950/35 border border-sky-500/35 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-sky-200 leading-relaxed">
                  Hay <strong className="text-white">{duePendingDraws.length}</strong> sorteo{duePendingDraws.length === 1 ? '' : 's'} ya celebrado{duePendingDraws.length === 1 ? '' : 's'} pendiente{duePendingDraws.length === 1 ? '' : 's'} de combinación oficial.
                </p>
                <button
                  type="button"
                  disabled={isRefreshingResults}
                  onClick={() => void handleRefreshResults()}
                  className="px-3 py-1.5 text-xs font-semibold text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-60 border border-sky-500/35 rounded-lg transition-colors flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingResults ? 'animate-spin' : ''}`} />
                  <span>{isRefreshingResults ? 'Comprobando...' : 'Comprobar ahora'}</span>
                </button>
              </div>
            )}

            <div className="min-w-0 overflow-hidden bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 min-w-0 w-full sm:w-auto">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-300"><Filter className="w-3.5 h-3.5 text-amber-400 shrink-0" /><span>Filtrar por mes:</span></div>
                <div className="relative inline-flex items-center max-w-full min-w-0">
                  <select
                    aria-label="Filtrar por mes"
                    value={drawMonthFilter}
                    onChange={(e) => setDrawMonthFilter(e.target.value)}
                    className="appearance-none cursor-pointer max-w-full bg-amber-300/15 hover:bg-amber-300/25 text-amber-100 border border-amber-300/50 rounded-xl pl-3.5 pr-10 py-2 text-xs sm:text-sm font-bold shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-amber-300/50"
                  >
                    <option value="all" className="bg-slate-900 text-white font-semibold">Todos los meses ({availableMonths.length})</option>
                    {availableMonths.map((key) => (
                      <option key={key} value={key} className="bg-slate-900 text-white font-semibold">
                        {monthNameFromKey(key)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 w-4 h-4 text-amber-200 stroke-[2.25]" />
                </div>
                <button
                  onClick={() => setOnlyPrizesFilter((value) => !value)}
                  className={`px-3 py-1.5 text-xs rounded-lg border transition-colors ${onlyPrizesFilter ? 'bg-amber-400 text-slate-950 font-bold border-amber-400' : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'}`}
                >
                  {onlyPrizesFilter ? '★ Mostrando sólo con premio' : 'Mostrar sólo sorteos premiados'}
                </button>
              </div>
              <div className="text-xs text-slate-400 font-medium">Mostrando {filteredDraws.length} de {syndicate.draws.length} sorteos</div>
            </div>

            <div className="space-y-3">
              {filteredDraws.map((draw) => renderDrawCard(draw))}
              {filteredDraws.length === 0 && <p className="text-sm text-slate-500 italic">No hay sorteos que coincidan con los filtros.</p>}
            </div>
          </div>
        )}

        {/* ================= SOCIOS ================= */}
        {activeTab === 'socios' && (
          <div className="space-y-6 min-w-0">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-extrabold text-white break-words">Alta, Baja y Detalle de Socios</h1>
                <p className="text-sm text-slate-400 break-words">
                  {syndicate.members.length} socios · cuota de {money(syndicate.monthlyFee)} · {paidThisMonth.size} pagados en {monthNameFromKey(activeMonth)}. Para cambiar el estado de la cuota, usa la pestaña «Cuotas».
                </p>
              </div>
              {isAdmin && (
                <button onClick={() => setShowMemberModal(true)} className="px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl shadow-md flex items-center gap-1.5 shrink-0">
                  <UserPlus className="w-4 h-4" /> Añadir socio
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4 min-w-0">
              {syndicate.members.map((member) => (
                <div key={member.id} className="min-w-0 w-full overflow-hidden bg-slate-950/60 border border-slate-800 rounded-2xl p-3.5 sm:p-5 space-y-3.5 sm:space-y-4 hover:border-slate-700 transition-colors">
                  <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                      <div className="w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-xl bg-gradient-to-br from-emerald-600/30 to-slate-800 border border-emerald-500/30 flex items-center justify-center font-bold text-white text-sm">{member.name.slice(0, 2)}</div>
                      <div className="min-w-0">
                        <div className="text-sm sm:text-base font-bold text-white break-words leading-tight">{member.name}</div>
                        <div className="text-xs text-slate-400 break-words">
                          {member.joinedDate > firstJoinedDate ? `Incorporación: ${formatDateShort(member.joinedDate)}` : 'Socio fundador'}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0">{renderPaymentPill(member)}</div>
                  </div>
                  <div className="bg-slate-900/60 rounded-xl p-3 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-400">Total aportado:</span>
                    <span className="text-base font-bold text-emerald-400 tabular-nums">{money(member.totalPaid)}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                    <button onClick={() => { setSelectedMemberForHistory(member); setShowHistoryModal(true); }} className="px-2.5 py-1.5 text-xs font-medium text-slate-300 bg-slate-900 hover:bg-slate-800 hover:text-white rounded-lg border border-slate-800 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> Ver Pagos ({getMemberPayments(member).length})
                    </button>
                    {isAdmin && (
                      <button onClick={() => void handleDeleteMember(member)} className="px-2.5 py-1.5 text-xs font-medium text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 rounded-lg border border-rose-500/30 flex items-center gap-1.5">
                        <Trash2 className="w-3.5 h-3.5 shrink-0" /> Dar de baja
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================= ARRASTRE DE MESES ================= */}
        {activeTab === 'meses' && (
          <div className="space-y-6 min-w-0">
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-extrabold text-white break-words">Evolución y Arrastre de Meses</h1>
              <p className="text-sm text-slate-400 break-words">Detalle mensual de aportaciones (cuotas y extras), apuestas, premios, repartos y saldo de caja arrastrado de forma transparente.</p>
            </div>
            <div className="space-y-4 min-w-0">
              <div className="hidden overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/60 md:block">
                <div className="w-full overflow-x-auto">
                  <table className="w-full table-auto text-left text-xs lg:text-sm">
                    <thead className="bg-slate-900/90 text-slate-400 text-xs uppercase tracking-wider border-b border-slate-800">
                      <tr>
                        <th className="px-2.5 lg:px-4 py-3.5 font-semibold">Mes</th>
                        <th className="px-2.5 lg:px-4 py-3.5 text-center font-semibold">Sorteos</th>
                        <th className="px-2.5 lg:px-4 py-3.5 text-right font-semibold">Aportaciones</th>
                        <th className="px-2.5 lg:px-4 py-3.5 text-right font-semibold">Gasto</th>
                        <th className="px-2.5 lg:px-4 py-3.5 text-right font-semibold">Premios</th>
                        <th className="px-2.5 lg:px-4 py-3.5 text-right font-semibold">Resultado neto</th>
                        <th className="px-2.5 lg:px-4 py-3.5 text-right font-semibold">Caja arrastrada</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {monthlyData.map((month) => (
                        <tr key={month.monthKey} className="hover:bg-slate-900/40">
                          <td className="px-2.5 lg:px-4 py-3 font-semibold text-white">{month.monthName}</td>
                          <td className="px-2.5 lg:px-4 py-3 text-center text-slate-300">{month.drawsCount}</td>
                          <td className="px-2.5 lg:px-4 py-3 text-right tabular-nums text-emerald-400 font-medium">{month.contributions > 0 ? `+${money(month.contributions)}` : '—'}</td>
                          <td className="px-2.5 lg:px-4 py-3 text-right text-slate-300 tabular-nums">{money(month.cost)}</td>
                          <td className="px-2.5 lg:px-4 py-3 text-right tabular-nums text-amber-400 font-bold">+{money(month.prizes)}</td>
                          <td className={`px-2.5 lg:px-4 py-3 text-right tabular-nums ${month.netResult >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400'}`}>{month.netResult >= 0 ? '+' : ''}{money(month.netResult)}</td>
                          <td className="px-2.5 lg:px-4 py-3 text-right font-extrabold text-emerald-400 tabular-nums">{money(month.carriedBalance)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-900 font-bold text-xs uppercase border-t-2 border-slate-800 text-white">
                      <tr>
                        <td className="px-2.5 lg:px-4 py-3.5">Total acumulado</td>
                        <td className="px-2.5 lg:px-4 py-3.5 text-center">{syndicate.draws.length}</td>
                        <td className="px-2.5 lg:px-4 py-3.5 text-right text-emerald-400 tabular-nums">{money(totals.totalPagado)}</td>
                        <td className="px-2.5 lg:px-4 py-3.5 text-right tabular-nums">{money(totals.totalJugado)}</td>
                        <td className="px-2.5 lg:px-4 py-3.5 text-right text-amber-400 tabular-nums">{money(totals.totalPremios)}</td>
                        <td className="px-2.5 lg:px-4 py-3.5 text-right tabular-nums">{money(totals.totalCaja)}</td>
                        <td className="px-2.5 lg:px-4 py-3.5 text-right text-emerald-400 tabular-nums">{money(totals.totalCaja)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              <div className="space-y-3 md:hidden">
                {monthlyData.map((month) => {
                  const cells = [
                    { label: 'Sorteos', value: String(month.drawsCount), tone: 'text-slate-300' },
                    { label: 'Aportaciones', value: month.contributions > 0 ? `+${money(month.contributions)}` : '—', tone: 'text-emerald-400' },
                    { label: 'Gasto', value: money(month.cost), tone: 'text-slate-300' },
                    { label: 'Premios', value: `+${money(month.prizes)}`, tone: 'text-amber-400' },
                    { label: 'Resultado neto', value: `${month.netResult >= 0 ? '+' : ''}${money(month.netResult)}`, tone: month.netResult >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400' },
                    { label: 'Caja arrastrada', value: money(month.carriedBalance), tone: 'text-emerald-400 font-bold' },
                  ];
                  return (
                    <div key={month.monthKey} className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-white break-words">{month.monthName}</h3>
                        <span className="text-[11px] text-slate-400">Detalle mensual</span>
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                        {cells.map((cell) => (
                          <div key={cell.label} className="min-w-0">
                            <div className="text-[11px] text-slate-400">{cell.label}</div>
                            <div className={`font-semibold tabular-nums break-words ${cell.tone}`}>{cell.value}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
                <div className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-950/30 p-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">Total acumulado</div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    {[
                      { label: 'Sorteos', value: String(syndicate.draws.length), tone: 'text-white' },
                      { label: 'Aportaciones', value: money(totals.totalPagado), tone: 'text-emerald-400' },
                      { label: 'Gasto', value: money(totals.totalJugado), tone: 'text-white' },
                      { label: 'Premios', value: money(totals.totalPremios), tone: 'text-amber-400' },
                      { label: 'Resultado neto', value: money(totals.totalCaja), tone: 'text-white' },
                      { label: 'Caja arrastrada', value: money(totals.totalCaja), tone: 'text-emerald-400 font-bold' },
                    ].map((cell) => (
                      <div key={cell.label} className="min-w-0">
                        <div className="text-[11px] text-slate-400">{cell.label}</div>
                        <div className={`font-semibold tabular-nums break-words ${cell.tone}`}>{cell.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-3 sm:p-6">
              <h3 className="text-base font-bold text-white flex items-center gap-2"><Clock className="w-4 h-4 text-amber-400" /> Previsión de Caja para Próximos Sorteos</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Con {money(totals.totalCaja)} en caja y un coste de {money(syndicate.costPerDraw)} por sorteo (5 apuestas × 1 €), la peña puede jugar <strong>{totals.futureDrawsPossible} sorteos</strong> sin aportaciones adicionales. Jugando los tres sorteos semanales (lunes, jueves y sábado), eso equivale aproximadamente a <strong>{Math.floor(totals.futureDrawsPossible / 3)} semanas</strong>.
              </p>
            </div>
          </div>
        )}

        {/* ================= REPARTO ================= */}
        {activeTab === 'reparto' && (
          <div className="space-y-6 min-w-0">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-extrabold text-white break-words">Reparto Automático de Ganancias</h1>
                <p className="text-sm text-slate-400 break-words">Simula o ejecuta un reparto equitativo entre los {syndicate.members.length} socios. Los importes ya abonados se descuentan de la caja.</p>
              </div>
              {isAdmin && (
                <button onClick={() => setShowDistributeModal(true)} className="px-5 py-2.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md flex items-center gap-2 shrink-0">
                  <DollarSign className="w-4 h-4" /> Ejecutar Reparto Ahora
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 min-w-0">
              <div className="min-w-0 overflow-hidden bg-slate-950/60 border border-slate-800 rounded-2xl p-3.5 space-y-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 min-w-0"><Trophy className="w-5 h-5 text-amber-400 shrink-0" /> <span className="break-words">Opción A: Repartir Premios ({money(totals.totalPremios)})</span></h3>
                  <span className="text-xs bg-slate-800 text-slate-400 px-2 py-0.5 rounded border border-slate-700 whitespace-nowrap">Seguir jugando</span>
                </div>
                <p className="text-xs text-slate-300">Conserva las aportaciones en caja para seguir jugando y reparte íntegramente los premios.</p>
                <div className="bg-slate-900 rounded-xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
                  <div><div className="text-xs text-slate-400">Cada socio recibe:</div><div className="text-xl sm:text-2xl font-black text-amber-400 tabular-nums">{money(perMember(totals.totalPremios))}</div></div>
                  <div className="text-right"><div className="text-xs text-slate-400">Caja restante:</div><div className="text-base sm:text-lg font-bold text-white tabular-nums">{money(totals.totalCaja - totals.totalPremios)}</div></div>
                </div>
              </div>
              <div className="min-w-0 overflow-hidden bg-slate-950/60 border border-emerald-500/30 bg-emerald-950/10 rounded-2xl p-3.5 space-y-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 min-w-0"><Wallet className="w-5 h-5 text-emerald-400 shrink-0" /> <span className="break-words">Opción B: Liquidar la Caja ({money(totals.totalCaja)})</span></h3>
                  <span className="text-xs bg-emerald-500/20 text-emerald-300 px-2.5 py-0.5 rounded border border-emerald-500/40 font-bold whitespace-nowrap">★ Recomendada</span>
                </div>
                <p className="text-xs text-emerald-200/90 font-medium">Se liquida la caja en cervezas. Reparte todos los fondos disponibles para celebrarlo juntos y deja la caja a cero.</p>
                <div className="bg-slate-900 rounded-xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
                  <div><div className="text-xs text-slate-400">Cada socio recibe:</div><div className="text-xl sm:text-2xl font-black text-emerald-400 tabular-nums">{money(perMember(totals.totalCaja))}</div></div>
                  <div className="text-right"><div className="text-xs text-slate-400">Caja restante:</div><div className="text-base sm:text-lg font-bold text-slate-400 tabular-nums">{money(0)}</div></div>
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/60 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 p-3.5 sm:p-5">
                <h3 className="text-base font-bold text-white">Desglose de Reparto Equitativo por Socio</h3>
                <span className="text-xs text-slate-400">{syndicate.members.length} socios con derecho a reparto</span>
              </div>
              <div className="hidden md:block">
                <div className="w-full overflow-x-auto">
                  <table className="w-full table-auto text-left text-xs lg:text-sm">
                    <thead className="bg-slate-900/90 text-slate-400 text-xs uppercase tracking-wider border-b border-slate-800">
                      <tr>
                        <th className="px-3 lg:px-5 py-3.5">Socio</th>
                        <th className="px-3 lg:px-5 py-3.5 text-center">Cuota {monthNameFromKey(activeMonth)}</th>
                        <th className="px-3 lg:px-5 py-3.5 text-right">Aportado</th>
                        <th className="px-3 lg:px-5 py-3.5 text-right">Parte premios</th>
                        <th className="px-3 lg:px-5 py-3.5 text-right">Parte caja</th>
                        <th className="px-3 lg:px-5 py-3.5 text-right">Saldo individual</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {syndicate.members.map((member) => (
                        <tr key={member.id} className="hover:bg-slate-900/40">
                          <td className="px-3 lg:px-5 py-3.5 font-semibold text-white">{member.name}</td>
                          <td className="px-3 lg:px-5 py-3.5 text-center">{renderPaymentPill(member, activeMonth, true)}</td>
                          <td className="px-3 lg:px-5 py-3.5 text-right text-slate-300 tabular-nums">{money(member.totalPaid)}</td>
                          <td className="px-3 lg:px-5 py-3.5 text-right font-bold text-amber-400 tabular-nums">+{money(perMember(totals.totalPremios))}</td>
                          <td className="px-3 lg:px-5 py-3.5 text-right font-bold text-emerald-400 tabular-nums">+{money(perMember(totals.totalCaja))}</td>
                          <td className="px-3 lg:px-5 py-3.5 text-right font-bold text-white tabular-nums">{money(member.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="space-y-3 p-3.5 md:hidden">
                {syndicate.members.map((member) => (
                  <div key={member.id} className="min-w-0 overflow-hidden space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-sm font-bold text-white break-words">{member.name}</h4>
                        <div className="text-[11px] text-slate-400">Cuota {monthNameFromKey(activeMonth)}</div>
                      </div>
                      {renderPaymentPill(member, activeMonth, true)}
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                      {[
                        { label: 'Aportado', value: money(member.totalPaid), tone: 'text-slate-300' },
                        { label: 'Parte premios', value: `+${money(perMember(totals.totalPremios))}`, tone: 'text-amber-400 font-bold' },
                        { label: 'Parte caja', value: `+${money(perMember(totals.totalCaja))}`, tone: 'text-emerald-400 font-bold' },
                        { label: 'Saldo individual', value: money(member.balance), tone: 'text-white font-bold' },
                      ].map((cell) => (
                        <div key={cell.label} className="min-w-0">
                          <div className="text-[11px] text-slate-400">{cell.label}</div>
                          <div className={`font-semibold tabular-nums break-words ${cell.tone}`}>{cell.value}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {syndicate.distributions.length > 0 && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-3 sm:p-6">
                <h3 className="text-base font-bold text-white flex items-center gap-2"><History className="w-4 h-4 text-amber-400" /> Repartos ya ejecutados</h3>
                <div className="space-y-2">
                  {[...syndicate.distributions].reverse().map((distribution) => (
                    <div key={distribution.id} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-900/60 border border-slate-800 rounded-lg p-3">
                      <span className="text-slate-300">{formatDateShort(distribution.date)} · {distribution.type === 'premios' ? 'Premios' : distribution.type === 'caja' ? 'Liquidación de caja' : 'Importe personalizado'}</span>
                      <span className="font-semibold text-white">{money(distribution.amount)} ({money(distribution.perMember)} / socio)</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= HERRAMIENTAS FIJAS (SIN CONSULTAS LIBRES) ================= */}
        {activeTab === 'ai' && (
          <div className="space-y-6 w-full min-w-0 max-w-4xl mx-auto">
            <div className="text-center space-y-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs"><Sparkles className="w-3.5 h-3.5 shrink-0" /> Opciones fijas, sin consultas libres</div>
              <h1 className="text-xl sm:text-3xl font-extrabold text-white break-words">Herramientas e IA de {syndicate.name}</h1>
              <p className="text-sm text-slate-400">Estrategias ordenadas de mayor a menor probabilidad matemática y estadísticas oficiales.</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                onClick={() => openBetCalculator('reduced')}
                disabled={isLoadingStats}
                className="min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1"
              >
                <div className="text-sm font-semibold text-white">1. Sistema Reducido de Peña (Cobertura Matemática)</div>
                <div className="text-xs text-slate-400">
                  Maximiza la probabilidad de premios de 3 y 4 aciertos cubriendo combinaciones clave con 1 a 8 apuestas reducidas.
                </div>
              </button>
              <button
                onClick={() => openBetCalculator('gauss')}
                disabled={isLoadingStats}
                className="min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1"
              >
                <div className="text-sm font-semibold text-white">2. Suma Óptima (Campana de Gauss: 115–185)</div>
                <div className="text-xs text-slate-400">
                  Más del 70% de los sorteos suman entre 115 y 185. Genera apuestas dentro de la zona central de probabilidad.
                </div>
              </button>
              <button
                onClick={() => openBetCalculator('balanced')}
                disabled={isLoadingStats}
                className="min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1"
              >
                <div className="text-sm font-semibold text-white">3. Fórmula de Oro (3 Pares / 3 Impares)</div>
                <div className="text-xs text-slate-400">
                  Genera de 1 a 8 apuestas con los números más frecuentes respetando la simetría 3 pares y 3 impares (+65% de sorteos).
                </div>
              </button>
              <button
                onClick={() => openBetCalculator('highlow')}
                disabled={isLoadingStats}
                className="min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1"
              >
                <div className="text-sm font-semibold text-white">4. Equilibrio Altos / Bajos y Decenas (3B + 3A)</div>
                <div className="text-xs text-slate-400">
                  Combina 3 bolas bajas (1–24) y 3 altas (25–49) repartidas en 4 o más decenas distintas (~63% de sorteos).
                </div>
              </button>
              <button
                onClick={() => openBetCalculator('hot')}
                disabled={isLoadingStats}
                className="min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1"
              >
                <div className="text-sm font-semibold text-white">5. Calcula tu apuesta (Bolas Más Frecuentes)</div>
                <div className="text-xs text-slate-400">
                  Elige de 1 a 8 apuestas y calcula cada línea con los 6 números que más veces han salido en el periodo.
                </div>
              </button>
              <button
                onClick={() => openBetCalculator('cold')}
                disabled={isLoadingStats}
                className="min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1"
              >
                <div className="text-sm font-semibold text-white">6. Estrategia de Números Fríos (Atrasados)</div>
                <div className="text-xs text-slate-400">
                  Calcula de 1 a 8 apuestas con las bolas que menos han salido en el periodo buscando la corrección hacia la media.
                </div>
              </button>
              <button
                onClick={() => openBetCalculator('antidates')}
                disabled={isLoadingStats}
                className="min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1"
              >
                <div className="text-sm font-semibold text-white">7. Antifechas / Premios Menos Compartidos (32–49)</div>
                <div className="text-xs text-slate-400">
                  Prioriza bolas por encima del 31 para evitar combinaciones de cumpleaños (1–31) y repartir menos los premios.
                </div>
              </button>
              <button
                onClick={() => openReintegrosStudy()}
                disabled={isLoadingStats}
                className="min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1"
              >
                <div className="text-sm font-semibold text-white">8. Estudio de Reintegros y Rentabilidad (0–9)</div>
                <div className="text-xs text-slate-400">
                  Gráfica comparativa de reintegros (10% de recuperar el boleto) para maximizar las semanas en que sale gratis.
                </div>
              </button>
              <button
                onClick={() => setShowStatsRangeModal(true)}
                disabled={isLoadingStats}
                className={`min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 disabled:opacity-60 rounded-xl p-4 text-left transition-colors space-y-1 ${!isAdmin ? 'sm:col-span-2' : ''}`}
              >
                <div className="text-sm font-semibold text-white">9. Rango de fechas para estadísticas de números</div>
                <div className="text-xs text-slate-400">
                  Periodo activo: {formatDateShort(statsFromDate)} al {formatDateShort(statsToDate)} ({officialStats?.totalDraws ?? 0} sorteos). Pulsa para cambiar fechas y ver el Top 12.
                </div>
              </button>
              {isAdmin && (
                <button
                  onClick={() => setShowFixedQueryModal(true)}
                  className="min-w-0 bg-slate-950/70 border border-slate-800 hover:border-amber-500/50 rounded-xl p-4 text-left transition-colors space-y-1"
                >
                  <div className="text-sm font-semibold text-white">10. Añadir consulta personalizada</div>
                  <div className="text-xs text-slate-400">Añadir otra opción fija solo por el administrador. Se guarda para todos los socios.</div>
                </button>
              )}
            </div>

            {aiResponse && (
              <div className="min-w-0 overflow-hidden bg-slate-950/80 border border-slate-800 rounded-2xl p-3.5 sm:p-5 space-y-3 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-amber-400 flex items-center gap-1.5"><Sparkles className="w-4 h-4 shrink-0" /> Resultado (también copiado al portapapeles)</div>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(aiResponse)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-emerald-200 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" /> Abrir en WhatsApp
                  </a>
                </div>
                <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3.5 sm:p-4 text-sm text-slate-200 leading-relaxed whitespace-pre-line break-words [overflow-wrap:anywhere] font-sans">{aiResponse}</div>
              </div>
            )}

            {syndicate.fixedQueries.length > 0 && (
              <div className="min-w-0 overflow-hidden bg-slate-950/80 border border-slate-800 rounded-2xl p-3.5 sm:p-5 shadow-xl">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {syndicate.fixedQueries.map((query) => (
                    <div key={query.id} className="bg-slate-900/70 border border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-semibold text-white break-words">{query.title}</div>
                        {query.description && <div className="text-xs text-slate-400 break-words">{query.description}</div>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button onClick={() => void handleRunFixedQuery(query)} className="px-2.5 py-1 text-[11px] font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg">Ejecutar</button>
                        {isAdmin && (
                          <button onClick={() => void handleDeleteFixedQuery(query.id)} className="px-2 py-1 text-[11px] text-rose-400 hover:text-rose-300 border border-rose-500/30 rounded-lg">Eliminar</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        </>
        )}
      </main>

      {/* ---------- MODALES ---------- */}
      {viewingTicketDraw && (
        <Modal title={`Boleto Jugado · Sorteo #${viewingTicketDraw.index}`} subtitle={`${viewingTicketDraw.dayOfWeek} ${viewingTicketDraw.displayDate} · Importe: ${money(viewingTicketDraw.betCost)}`} icon={<ImageIcon className="w-5 h-5 text-emerald-400" />} onClose={() => setViewingTicketDraw(null)} width="max-w-2xl">
          <div className="overflow-y-auto flex-1 rounded-xl border border-slate-800 bg-slate-900/60 p-2 flex items-center justify-center min-h-[300px]">
            {viewingTicketDraw.ticketImage ? (
              <img src={viewingTicketDraw.ticketImage} alt={`Boleto sorteo #${viewingTicketDraw.index}`} className="max-w-full max-h-[60vh] object-contain rounded-lg shadow-lg" />
            ) : <div className="text-xs text-slate-400">No hay foto disponible para este boleto.</div>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 pt-2 border-t border-slate-800">
            <div>{viewingTicketDraw.prizeWon > 0 && <span className="text-amber-400 font-bold">¡Premio: {money(viewingTicketDraw.prizeWon)}!</span>}</div>
            <div className="flex flex-wrap items-center gap-2">
              {canAddBets && viewingTicketDraw.ticketImage && (
                <button
                  type="button"
                  disabled={extractingDrawId === viewingTicketDraw.id}
                  onClick={() => void handleReExtractDrawTicket(viewingTicketDraw)}
                  className="px-3 py-1.5 text-xs font-semibold text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-60 rounded-lg border border-amber-500/40 flex items-center gap-1.5"
                >
                  <Sparkles className={`w-3.5 h-3.5 text-amber-400 ${extractingDrawId === viewingTicketDraw.id ? 'animate-spin' : ''}`} />
                  <span>{extractingDrawId === viewingTicketDraw.id ? 'Leyendo...' : 'Leer apuestas IA'}</span>
                </button>
              )}
              {isAdmin && viewingTicketDraw.ticketImage && (
                <button onClick={() => void handleDeleteTicketPhoto(viewingTicketDraw.id)} className="px-3 py-1.5 text-xs text-red-400 hover:text-red-300 hover:bg-red-950/40 rounded-lg border border-red-500/20">Eliminar Foto</button>
              )}
              <button onClick={() => setViewingTicketDraw(null)} className="px-4 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 rounded-xl">Cerrar</button>
            </div>
          </div>
        </Modal>
      )}

      {editingWinningDraw && (
        <Modal
          title={editingCombinationKind === 'bet' ? 'Editar Nuestras Apuestas' : 'Editar Combinación Ganadora Oficial'}
          subtitle={`Sorteo #${editingWinningDraw.index} · ${editingWinningDraw.displayDate}`}
          onClose={() => setEditingWinningDraw(null)}
        >
          <form onSubmit={handleSaveWinningNumbers} className="space-y-4">
            <p className="text-[11px] text-slate-400">
              {editingCombinationKind === 'bet'
                ? 'Cada línea del boleto es una apuesta de 1 €. Puedes editar, añadir o quitar líneas (entre 1 y 5).'
                : 'Combinación oficial publicada para esta fecha. Normalmente se recupera automáticamente los lunes, jueves y sábados desde las 22:00.'}
            </p>
            {editingCombinationKind === 'bet' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 mr-1">Apuestas:</span>
                {betLinesDraft.map((bet) => (
                  <button
                    key={bet.line}
                    type="button"
                    onClick={() => handleSwitchBetLine(bet.line)}
                    className={`w-7 h-7 rounded-lg text-xs font-bold border transition-colors ${
                      editingBetLine === bet.line
                        ? 'bg-amber-400 text-slate-950 border-amber-400'
                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    {bet.line}
                  </button>
                ))}
                {betLinesDraft.length < 5 && (
                  <button type="button" onClick={handleAddBetLine} className="w-7 h-7 rounded-lg text-sm font-bold bg-slate-900 text-emerald-400 border border-slate-700 hover:bg-slate-800" title="Añadir apuesta">+</button>
                )}
                {betLinesDraft.length > 1 && (
                  <button type="button" onClick={handleRemoveBetLine} className="w-7 h-7 rounded-lg text-sm font-bold bg-slate-900 text-rose-400 border border-slate-700 hover:bg-slate-800" title="Quitar apuesta">−</button>
                )}
              </div>
            )}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">{editingCombinationKind === 'bet' ? `Números de la apuesta ${editingBetLine} (1 - 49):` : 'Los 6 números (1 - 49):'}</label>
              <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
                {(['n1', 'n2', 'n3', 'n4', 'n5', 'n6'] as const).map((field) => (
                  <input key={field} type="number" min="1" max="49" required value={winningForm[field]}
                    onChange={(e) => setWinningForm({ ...winningForm, [field]: Number(e.target.value) })}
                    className="w-full min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-0 py-2 text-center text-white font-bold text-sm tabular-nums" />
                ))}
              </div>
            </div>
            <div className={`grid gap-3 ${editingCombinationKind === 'bet' ? 'grid-cols-1' : 'grid-cols-3'}`}>
              {editingCombinationKind === 'official' && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-400">Complementario</label>
                  <input type="number" min="1" max="49" required value={winningForm.complementario} onChange={(e) => setWinningForm({ ...winningForm, complementario: Number(e.target.value) })} className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-center text-blue-400 font-bold" />
                </div>
              )}
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-400">Reintegro (0-9)</label>
                <input type="number" min="0" max="9" required value={winningForm.reintegro} onChange={(e) => setWinningForm({ ...winningForm, reintegro: Number(e.target.value) })} className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-center text-emerald-400 font-bold" />
              </div>
              {editingCombinationKind === 'official' && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-400">Joker (solo si se jugó)</label>
                  <input type="text" value={winningForm.joker} onChange={(e) => setWinningForm({ ...winningForm, joker: e.target.value.replace(/\D/g, '').slice(0, 7) })} placeholder="NO (sin Joker)" className="w-full min-w-0 bg-slate-900 border border-slate-700 rounded-lg p-2 text-center text-white font-mono text-xs" />
                </div>
              )}
            </div>
            {editingCombinationKind === 'official' && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-400">
                  Premio manual (€, opcional — déjalo vacío para cálculo automático de Reintegro y 3 aciertos)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editingPrizeInput}
                  onChange={(e) => setEditingPrizeInput(e.target.value)}
                  placeholder={`Automático (actual: ${money(editingWinningDraw.prizeWon)})`}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-amber-300 font-bold placeholder:text-slate-500 placeholder:font-normal"
                />
              </div>
            )}
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
              <button type="button" onClick={() => setEditingWinningDraw(null)} className="px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl">Cancelar</button>
              <button type="submit" className="px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md">{editingCombinationKind === 'bet' ? 'Guardar Apuestas' : 'Guardar Combinación'}</button>
            </div>
          </form>
        </Modal>
      )}

      {showAdminPinModal && (
        <Modal title="Acceso de Administrador" icon={<Shield className="w-5 h-5 text-amber-400" />} onClose={() => setShowAdminPinModal(false)}>
          <p className="text-xs text-slate-300 leading-relaxed">Introduce el PIN para activar el modo de gestión (registrar sorteos, pagos, repartos y boletos).</p>
          <form onSubmit={handleVerifyAdminPin} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="admin-pin" className="text-xs font-medium text-slate-400">PIN de administrador:</label>
              <input id="admin-pin" type="password" autoFocus value={adminPinInput} onChange={(e) => { setAdminPinInput(e.target.value); setAdminPinError(false); }} placeholder="Introduce tu PIN" className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-center text-white tracking-widest focus:outline-none focus:border-amber-400" />
              {adminPinError && <div className="text-[11px] text-rose-400 font-medium">PIN incorrecto o demasiados intentos.</div>}
            </div>
            <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
              <button type="button" onClick={() => setShowAdminPinModal(false)} className="px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl">Cancelar</button>
              <button type="submit" className="px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md flex items-center gap-1.5"><Unlock className="w-3.5 h-3.5" /> Entrar como Admin</button>
            </div>
          </form>
        </Modal>
      )}

      {showNewDrawModal && canAddBets && (
        <Modal
          title={`Registrar Boleto para el Sorteo #${nextDrawIndex(syndicate.draws)}`}
          subtitle="Toma o sube una foto para lectura automática o introduce las apuestas a mano"
          onClose={() => setShowNewDrawModal(false)}
          width="max-w-xl"
        >
          <form onSubmit={handleCreateDraw} className="space-y-4">
            {/* OPCIÓN FOTO: TOMAR O AGREGAR FOTO */}
            <div className="space-y-2.5 p-3.5 bg-slate-900/80 border border-slate-700/80 rounded-2xl">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-amber-400" />
                  <span>Foto del Boleto (Lectura de apuestas con IA)</span>
                </div>
                {isExtractingTicket && (
                  <span className="text-[11px] text-amber-400 flex items-center gap-1 font-medium animate-pulse">
                    <Sparkles className="w-3.5 h-3.5 animate-spin" />
                    Leyendo con IA...
                  </span>
                )}
              </div>

              {/* Inputs invisibles para captura de cámara o selector de archivos */}
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={handleTicketPhotoChange}
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleTicketPhotoChange}
              />

              {!newDrawTicketImage ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    disabled={isExtractingTicket}
                    className="flex items-center justify-center gap-2.5 p-3 bg-gradient-to-r from-amber-500/10 to-amber-500/20 hover:from-amber-500/20 hover:to-amber-500/30 border border-amber-500/40 hover:border-amber-400 rounded-xl text-amber-300 font-medium text-xs transition-all shadow-sm active:scale-[0.98]"
                  >
                    <Camera className="w-4 h-4 text-amber-400 shrink-0" />
                    <div className="text-left">
                      <div className="font-semibold text-white">Tomar una foto</div>
                      <div className="text-[10px] text-amber-200/70">Abrir cámara del móvil</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    disabled={isExtractingTicket}
                    className="flex items-center justify-center gap-2.5 p-3 bg-slate-800/80 hover:bg-slate-800 border border-slate-700 hover:border-slate-600 rounded-xl text-slate-200 font-medium text-xs transition-all shadow-sm active:scale-[0.98]"
                  >
                    <Upload className="w-4 h-4 text-sky-400 shrink-0" />
                    <div className="text-left">
                      <div className="font-semibold text-white">Agregar foto</div>
                      <div className="text-[10px] text-slate-400">Subir desde la galería o archivo</div>
                    </div>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between p-2.5 bg-slate-950/70 border border-slate-800 rounded-xl gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={newDrawTicketImage}
                        alt="Foto del boleto"
                        className="w-12 h-12 object-cover rounded-lg border border-slate-700 shrink-0 cursor-pointer hover:opacity-85"
                        onClick={() => setPreviewingNewTicket(true)}
                        title="Ver imagen completa"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">Foto del boleto adjuntada</div>
                        <div className="text-[11px] text-slate-400">Toca la miniatura para verla en grande</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void processTicketWithAi(newDrawTicketImage)}
                        disabled={isExtractingTicket}
                        className="px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 rounded-lg text-[11px] font-medium flex items-center gap-1"
                        title="Volver a leer las apuestas con IA"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Releer IA</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => cameraInputRef.current?.click()}
                        className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg"
                        title="Tomar otra foto con la cámara"
                      >
                        <Camera className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg"
                        title="Elegir otra imagen de la galería"
                      >
                        <Upload className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNewDrawTicketImage(null);
                          setExtractionStatus(null);
                        }}
                        className="p-1.5 bg-slate-800 hover:bg-red-950/80 text-slate-400 hover:text-red-400 rounded-lg"
                        title="Quitar foto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {extractionStatus && (
                    <div
                      className={`p-2.5 rounded-xl text-xs flex items-start gap-2 border ${
                        extractionStatus.type === 'success'
                          ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-300'
                          : extractionStatus.type === 'error'
                            ? 'bg-red-950/40 border-red-700/50 text-red-300'
                            : 'bg-amber-950/40 border-amber-700/50 text-amber-300'
                      }`}
                    >
                      {extractionStatus.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <Sparkles className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      )}
                      <span className="leading-relaxed">{extractionStatus.message}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* FECHA Y DÍA */}
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="draw-date" className="text-xs font-medium text-slate-300">Fecha del sorteo:</label>
                  <input
                    id="draw-date"
                    type="date"
                    required
                    value={newDrawDate}
                    onChange={(e) => setNewDrawDate(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:border-amber-400"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">Día de la semana:</label>
                  <input
                    type="text"
                    readOnly
                    value={weekdayFromDate(newDrawDate)}
                    className="w-full bg-slate-900/60 border border-slate-800 rounded-xl px-3.5 py-2 text-sm text-slate-400"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400 mr-1">Próximos sorteos (L · J · S):</span>
                {upcomingPrimitivaDrawDates(3).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setNewDrawDate(d)}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                      newDrawDate === d
                        ? 'bg-amber-400/20 text-amber-300 border-amber-400/60'
                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'
                    }`}
                  >
                    {weekdayFromDate(d).slice(0, 3)} {formatDateShort(d).slice(0, 5)}
                  </button>
                ))}
              </div>
              {newDrawDate && !isPrimitivaDrawDay(newDrawDate) && (
                <p className="text-[11px] text-amber-300/90">
                  La Primitiva se sortea los lunes, jueves y sábados (esta fecha cae en {weekdayFromDate(newDrawDate).toLowerCase()}).
                </p>
              )}
            </div>

            {/* NÚMERO DE APUESTAS JUGADAS */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-300">
                  Número de apuestas (1 € cada una):
                </label>
                <span className="text-xs font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20">
                  {newDrawNumBets} apuesta{newDrawNumBets > 1 ? 's' : ''} = {money(newDrawNumBets)}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => handleSetNumBets(n)}
                    className={`flex-1 min-w-[34px] py-1.5 rounded-xl text-xs font-bold transition-all border ${
                      newDrawNumBets === n
                        ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm'
                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-600 hover:bg-slate-800'
                    }`}
                  >
                    {n}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleFillAllRandom}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 flex items-center gap-1 shrink-0"
                  title="Rellenar todas las apuestas con números al azar"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Rellenar azar</span>
                </button>
              </div>
            </div>

            {/* TANTAS LÍNEAS COMO APUESTAS CON INTRODUCCIÓN MANUAL */}
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                <span>Líneas de Apuestas (6 números del 1 al 49 por apuesta):</span>
              </div>

              {newDrawLines.map((lineItem, lineIdx) => {
                const rawNumbers = lineItem.numbers;
                const nums = rawNumbers.filter(
                  (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 49,
                );
                const hasDuplicates = new Set(nums).size !== nums.length;
                const isComplete = nums.length === 6 && !hasDuplicates;

                return (
                  <div
                    key={lineItem.line}
                    className={`p-2.5 sm:p-3 rounded-2xl border transition-all ${
                      hasDuplicates
                        ? 'bg-rose-950/20 border-rose-500/40'
                        : isComplete
                          ? 'bg-slate-900/90 border-slate-700 hover:border-slate-600'
                          : 'bg-slate-900/60 border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 mb-2">
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <span className="text-xs font-bold text-white whitespace-nowrap">Apuesta #{lineItem.line}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono shrink-0">1 €</span>
                        {isComplete ? (
                          <span className="text-[10px] text-emerald-400 flex items-center gap-0.5 font-medium whitespace-nowrap">
                            <CheckCircle2 className="w-3 h-3 shrink-0" /> Completa
                          </span>
                        ) : hasDuplicates ? (
                          <span className="text-[10px] text-rose-400 font-medium whitespace-nowrap">Repetidos</span>
                        ) : (
                          <span className="text-[10px] text-slate-500 whitespace-nowrap">{nums.length}/6</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleFillLineRandom(lineIdx)}
                          className="text-[10px] text-amber-300/80 hover:text-amber-300 px-2 py-0.5 bg-amber-500/10 hover:bg-amber-500/20 rounded-lg border border-amber-500/20 flex items-center gap-1"
                          title="Generar 6 números al azar para esta línea"
                        >
                          <span>🎲 Azar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleClearLine(lineIdx)}
                          className="text-[10px] text-slate-400 hover:text-red-400 px-1.5 py-0.5 hover:bg-slate-800 rounded-lg"
                          title="Borrar números de esta línea"
                        >
                          Borrar
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
                      {lineItem.numbers.map((numVal, numIdx) => {
                        const isDup = typeof numVal === 'number' && rawNumbers.filter((v) => v === numVal).length > 1;
                        const isFilled = typeof numVal === 'number' && numVal >= 1 && numVal <= 49;
                        return (
                          <input
                            key={numIdx}
                            id={`draw-line-${lineIdx}-num-${numIdx}`}
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={2}
                            autoComplete="off"
                            placeholder="—"
                            value={numVal === '' ? '' : String(numVal)}
                            onChange={(e) => handleLineNumberChange(lineIdx, numIdx, e.target.value)}
                            onKeyDown={(e) => handleLineNumberKeyDown(e, lineIdx, numIdx)}
                            className={`h-10 sm:h-11 w-full min-w-0 px-0 text-center font-bold text-sm sm:text-base tabular-nums rounded-xl transition-all border outline-none ${
                              isDup
                                ? 'bg-rose-950/40 border-rose-500 text-rose-300 ring-1 ring-rose-500'
                                : isFilled
                                  ? 'bg-slate-950 border-amber-400/80 text-amber-300 shadow-sm'
                                  : 'bg-slate-950/60 border-slate-700/80 text-slate-400 placeholder:text-slate-600 focus:border-amber-400 focus:bg-slate-950'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* REINTEGRO Y JOKER */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="draw-reintegro" className="text-xs font-medium text-slate-300">
                    Reintegro (R):
                  </label>
                  <span className="text-[11px] text-slate-400">Del 0 al 9</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-xl bg-sky-500/20 border border-sky-500/40 text-sky-300 font-bold flex items-center justify-center text-xs shrink-0">
                    R
                  </div>
                  <input
                    id="draw-reintegro"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={1}
                    value={newDrawReintegro === '' ? '' : String(newDrawReintegro)}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(-1);
                      setNewDrawReintegro(digits === '' ? '' : Math.max(0, Math.min(9, parseInt(digits, 10))));
                    }}
                    className="w-full min-w-0 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white font-bold focus:border-sky-400"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="draw-joker" className="text-xs font-medium text-slate-300">
                  Joker (solo si se juega):
                </label>
                <input
                  id="draw-joker"
                  type="text"
                  inputMode="numeric"
                  maxLength={7}
                  placeholder="NO (no jugado)"
                  value={newDrawJoker}
                  onChange={(e) => setNewDrawJoker(e.target.value.replace(/\D/g, '').slice(0, 7))}
                  className="w-full min-w-0 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white font-mono focus:border-amber-400"
                />
                <p className="text-[10px] text-slate-400">
                  Déjalo vacío si el boleto pone «JOKER: NO» (no pongas el nº de referencia).
                </p>
              </div>
            </div>

            {(() => {
              const existingOnDate = syndicate.draws.find((draw) => draw.date === newDrawDate);
              if (!existingOnDate) return null;
              return (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 leading-relaxed">
                  Ya existe un boleto guardado para el <strong>{existingOnDate.displayDate}</strong> (sorteo #{existingOnDate.index}). Comprueba que no lo estás añadiendo dos veces.
                </div>
              );
            })()}

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-4 border-t border-slate-800">
              <div className="text-xs font-semibold text-amber-400">
                Total: {newDrawNumBets} apuesta{newDrawNumBets > 1 ? 's' : ''} ({money(newDrawNumBets)})
              </div>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  disabled={isSavingDraw}
                  onClick={() => setShowNewDrawModal(false)}
                  className="px-3.5 sm:px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isExtractingTicket || isSavingDraw}
                  className="px-4 sm:px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSavingDraw && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isSavingDraw ? 'Guardando...' : 'Guardar Boleto'}</span>
                </button>
              </div>
            </div>
          </form>
        </Modal>
      )}

      {previewingNewTicket && newDrawTicketImage && (
        <Modal title="Foto del Boleto" subtitle="Vista de la captura adjuntada" onClose={() => setPreviewingNewTicket(false)}>
          <div className="flex flex-col items-center gap-3">
            <img
              src={newDrawTicketImage}
              alt="Boleto capturado"
              className="max-h-[70vh] w-auto object-contain rounded-xl border border-slate-700 shadow-2xl"
            />
            <button
              type="button"
              onClick={() => setPreviewingNewTicket(false)}
              className="px-4 py-2 bg-slate-800 text-xs text-white rounded-xl hover:bg-slate-700"
            >
              Cerrar vista previa
            </button>
          </div>
        </Modal>
      )}

      {showFeeModal && isAdmin && (
        <Modal title="Modificar Cuota Mensual" subtitle="Se aplicará a los próximos pagos que se marquen" icon={<Settings2 className="w-5 h-5 text-amber-400" />} onClose={() => setShowFeeModal(false)}>
          <form onSubmit={handleUpdateFee} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="monthly-fee" className="text-xs font-medium text-slate-300">Cuota por socio y mes (€):</label>
              <input id="monthly-fee" type="number" step="0.5" min="0.5" required value={feeInput} onChange={(e) => setFeeInput(Number(e.target.value))} className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-amber-400" />
              <p className="text-[11px] text-slate-400">Por defecto son 5 €. Los cuadros ya marcados como pagados conservan el importe con el que se registraron.</p>
            </div>
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
              <button type="button" onClick={() => setShowFeeModal(false)} className="px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl">Cancelar</button>
              <button type="submit" className="px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md">Guardar cuota</button>
            </div>
          </form>
        </Modal>
      )}

      {showExtraModal && isAdmin && (
        <Modal title="Añadir Aportación Extra" subtitle="Para aportaciones fuera de la cuota mensual" icon={<Wallet className="w-5 h-5 text-amber-400" />} onClose={() => setShowExtraModal(false)}>
          <form onSubmit={handleAddExtra} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">Socio o concepto:</label>
              <input type="text" required autoFocus value={extraForm.memberOrConcept} onChange={(e) => setExtraForm({ ...extraForm, memberOrConcept: e.target.value })} placeholder="Ej: LETI" className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-amber-400" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">Importe (€):</label>
                <input type="number" step="0.5" min="0.5" required value={extraForm.amount} onChange={(e) => setExtraForm({ ...extraForm, amount: Number(e.target.value) })} className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-amber-400" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">Fecha:</label>
                <input type="date" required value={extraForm.date} onChange={(e) => setExtraForm({ ...extraForm, date: e.target.value })} className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-amber-400" />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">Notas (opcional):</label>
              <input type="text" value={extraForm.notes} onChange={(e) => setExtraForm({ ...extraForm, notes: e.target.value })} placeholder="Ej: Aportación para un sorteo especial" className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-amber-400" />
            </div>
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
              <button type="button" onClick={() => setShowExtraModal(false)} className="px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl">Cancelar</button>
              <button type="submit" className="px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md">Guardar extra</button>
            </div>
          </form>
        </Modal>
      )}

      {showMemberModal && isAdmin && (
        <Modal title="Añadir Socio" subtitle="Se creará con la cuota pendiente en el mes actual" icon={<UserPlus className="w-5 h-5 text-emerald-400" />} onClose={() => setShowMemberModal(false)}>
          <form onSubmit={handleAddMember} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="new-member-name" className="text-xs font-medium text-slate-300">Nombre del socio:</label>
              <input id="new-member-name" type="text" required autoFocus value={newMemberForm.name} onChange={(e) => setNewMemberForm({ ...newMemberForm, name: e.target.value })} placeholder="Ej: Lucía" className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-amber-400" />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">Notas (opcional):</label>
              <input type="text" value={newMemberForm.notes} onChange={(e) => setNewMemberForm({ ...newMemberForm, notes: e.target.value })} className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:border-amber-400" />
            </div>
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
              <button type="button" onClick={() => setShowMemberModal(false)} className="px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl">Cancelar</button>
              <button type="submit" className="px-5 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl shadow-md">Añadir socio</button>
            </div>
          </form>
        </Modal>
      )}

      {showHistoryModal && selectedMemberForHistory && (() => {
        const memberPayments = getMemberPayments(selectedMemberForHistory);
        const totalAportado = memberTotalContributed(
          selectedMemberForHistory,
          syndicate.monthlyPayments,
          syndicate.extraContributions,
        );
        return (
          <Modal
            title="Historial de Pagos y Aportaciones"
            subtitle={`${selectedMemberForHistory.name} · ${memberPayments.filter((p) => !p.includedInBaseHistorical).length} movimientos computados`}
            icon={<History className="w-5 h-5 text-emerald-400" />}
            onClose={() => { setShowHistoryModal(false); setSelectedMemberForHistory(null); }}
            width="max-w-lg"
          >
            <div className="space-y-2.5 max-h-[55vh] overflow-y-auto pr-1">
              {memberPayments.length > 0 ? memberPayments.map((item) => (
                <div key={item.id} className={`border rounded-xl p-3.5 flex items-center justify-between gap-3 ${item.includedInBaseHistorical ? 'bg-slate-900/40 border-slate-800/60 opacity-80' : 'bg-slate-900/80 border-slate-800'}`}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center text-emerald-400 shrink-0">
                      <ArrowDownRight className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">{item.concept}</div>
                      <div className="text-xs text-slate-400">Fecha: {formatDateShort(item.date)}</div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`text-base font-extrabold tabular-nums ${item.includedInBaseHistorical ? 'text-slate-300' : 'text-emerald-400'}`}>
                      {item.includedInBaseHistorical ? money(item.amount) : `+${money(item.amount)}`}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {item.includedInBaseHistorical
                        ? 'Ya incluido en histórico inicial'
                        : item.isHistorical
                          ? 'Histórico inicial'
                          : 'Abonado'}
                    </div>
                  </div>
                </div>
              )) : (
                <p className="text-xs text-slate-500 italic">No hay aportaciones registradas individualmente.</p>
              )}
            </div>
            <div className="bg-slate-900/60 rounded-xl p-3.5 border border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span><span className="text-slate-400">Estado en {monthNameFromKey(activeMonth)}:</span> <span className={`font-semibold ${isPaidInMonth(selectedMemberForHistory.id) ? 'text-emerald-400' : 'text-rose-400'}`}>{isPaidInMonth(selectedMemberForHistory.id) ? 'Cuota pagada' : 'Cuota pendiente'}</span></span>
              <span><span className="text-slate-400">Total aportado:</span> <strong className="text-white text-sm tabular-nums">{money(totalAportado)}</strong></span>
            </div>
            <div className="flex justify-between items-center pt-2 border-t border-slate-800">
              {isAdmin ? (
                <button onClick={() => { setExtraForm((prev) => ({ ...prev, memberOrConcept: selectedMemberForHistory.name })); setShowExtraModal(true); setShowHistoryModal(false); setSelectedMemberForHistory(null); }} className="px-3.5 py-2 text-xs font-semibold text-slate-900 bg-amber-400 hover:bg-amber-300 rounded-xl flex items-center gap-1.5"><Plus className="w-3.5 h-3.5" /> Añadir extra</button>
              ) : <div />}
              <button onClick={() => { setShowHistoryModal(false); setSelectedMemberForHistory(null); }} className="px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl border border-slate-800">Cerrar</button>
            </div>
          </Modal>
        );
      })()}

      {showPermissionsModal && isAdmin && (
        <Modal title="Permisos y Seguridad" icon={<Shield className="w-5 h-5 text-amber-400" />} onClose={() => setShowPermissionsModal(false)}>
          <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-white">Permitir a los socios añadir apuestas</div>
                <div className="text-xs text-slate-400">Pueden registrar sorteos y subir boletos, pero no modificar cuotas ni repartos.</div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input type="checkbox" checked={permissions.sociosCanAddBets} onChange={(e) => void handleToggleSociosAddBets(e.target.checked)} className="sr-only peer" />
                <div className="w-11 h-6 bg-slate-800 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-500" />
              </label>
            </div>
          </div>
          <form onSubmit={handleChangeAdminPin} className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="text-sm font-semibold text-white">Cambiar PIN de administrador</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input type="password" value={currentPinInput} onChange={(e) => setCurrentPinInput(e.target.value)} placeholder="PIN actual" className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:border-amber-400" />
              <input type="password" value={newPinInput} onChange={(e) => setNewPinInput(e.target.value)} placeholder="Nuevo PIN (mín. 4)" className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:border-amber-400" />
            </div>
            <p className="text-[11px] text-slate-400">Cambiar el PIN cierra todas las sesiones de administrador abiertas.</p>
            <button type="submit" className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md">Actualizar PIN</button>
          </form>
        </Modal>
      )}

      {showDistributeModal && isAdmin && (
        <Modal title="Reparto de Fondos" subtitle={`Distribución equitativa entre ${syndicate.members.length} socios`} icon={<DollarSign className="w-5 h-5 text-amber-400" />} onClose={() => setShowDistributeModal(false)}>
          <form onSubmit={handleExecuteDistribution} className="space-y-4">
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-300">Selecciona qué deseas repartir:</label>
              <div className="space-y-2">
                {([
                  { value: 'caja', title: `Opción B: Liquidar Toda la Caja (${money(totals.totalCaja)}) — Recomendada`, detail: `${money(perMember(totals.totalCaja))} por socio. Se liquida la caja en cervezas y la caja queda a cero.`, activeClass: 'bg-emerald-950/30 border-emerald-500' },
                  { value: 'premios', title: `Opción A: Repartir Premios (${money(totals.totalPremios)})`, detail: `${money(perMember(totals.totalPremios))} por socio. Las aportaciones siguen en caja.`, activeClass: 'bg-amber-950/30 border-amber-500' },
                  { value: 'custom', title: 'Cantidad Personalizada', detail: 'Importe total a repartir (no puede superar la caja).', activeClass: 'bg-blue-950/30 border-blue-500' },
                ] as const).map((option) => (
                  <label key={option.value} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer ${distributeType === option.value ? option.activeClass : 'bg-slate-900 border-slate-800'}`}>
                    <input type="radio" name="distType" checked={distributeType === option.value} onChange={() => setDistributeType(option.value)} className="mt-1" />
                    <div>
                      <div className="text-xs font-bold text-white">{option.title}</div>
                      <div className="text-[11px] text-slate-400">{option.detail}</div>
                      {option.value === 'custom' && distributeType === 'custom' && (
                        <div className="mt-2 space-y-1">
                          <input type="number" step="1" min="1" value={customDistributeAmount} onChange={(e) => setCustomDistributeAmount(Number(e.target.value))} className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white text-xs" placeholder="Importe total a repartir" />
                          <div className="text-[11px] text-slate-400">Equivale a <strong>{money(perMember(Number(customDistributeAmount) || 0))}</strong> por socio.</div>
                        </div>
                      )}
                    </div>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
              <button type="button" onClick={() => setShowDistributeModal(false)} className="px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl">Cancelar</button>
              <button type="submit" className="px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md">Confirmar Reparto</button>
            </div>
          </form>
        </Modal>
      )}

      {showCalculateBetModal && (() => {
        const strategyMeta: Record<BetStrategy, {
          title: string;
          description: string;
          ballClass: string;
          accentText: string;
        }> = {
          reduced: {
            title: '1. Sistema Reducido de Peña (Cobertura Matemática)',
            description: 'Combina las bolas más repetidas del periodo mediante rueda reducida para maximizar los aciertos de 3 y 4 premios.',
            ballClass: 'from-amber-300 to-amber-500 text-slate-950',
            accentText: 'text-amber-300',
          },
          gauss: {
            title: '2. Suma Óptima (Campana de Gauss: 115–185)',
            description: 'Más del 70% de los sorteos oficiales suman entre 115 y 185 puntos. Todas las líneas cumplen ese intervalo central.',
            ballClass: 'from-violet-300 to-violet-500 text-slate-950',
            accentText: 'text-violet-300',
          },
          balanced: {
            title: '3. Fórmula de Oro (3 Pares / 3 Impares)',
            description: 'Combina los números más frecuentes manteniendo exactamente 3 pares y 3 impares por línea (+65% de sorteos).',
            ballClass: 'from-emerald-300 to-emerald-500 text-slate-950',
            accentText: 'text-emerald-300',
          },
          highlow: {
            title: '4. Equilibrio Altos / Bajos y Decenas (3B + 3A)',
            description: 'Mezcla 3 bolas bajas (1–24) y 3 altas (25–49) repartidas en 4 o más decenas distintas (~63% de sorteos).',
            ballClass: 'from-teal-300 to-teal-500 text-slate-950',
            accentText: 'text-teal-300',
          },
          hot: {
            title: '5. Calcula tu Apuesta (Más Frecuentes)',
            description: 'Cada apuesta selecciona estrictamente los 6 números que más veces han salido en el periodo elegido.',
            ballClass: 'from-orange-300 to-orange-500 text-slate-950',
            accentText: 'text-orange-300',
          },
          cold: {
            title: '6. Estrategia de Números Fríos (Atrasados)',
            description: 'Cada apuesta selecciona las 6 bolas que menos han salido en el periodo buscando la corrección hacia la media.',
            ballClass: 'from-sky-300 to-sky-500 text-slate-950',
            accentText: 'text-sky-300',
          },
          antidates: {
            title: '7. Antifechas / Premios Menos Compartidos (32–49)',
            description: 'Prioriza bolas del 32 al 49 para evitar fechas de cumpleaños (1–31) y reducir los boletos premiados compartidos.',
            ballClass: 'from-rose-300 to-rose-500 text-slate-950',
            accentText: 'text-rose-300',
          },
        };
        const currentMeta = strategyMeta[calcBetStrategy];
        const { lines, reintegro } = computeBetsByStrategy(officialStats, calcBetCount, calcBetStrategy);

        return (
          <Modal
            title={currentMeta.title}
            subtitle={`Rango: ${formatDateShort(statsFromDate)} al ${formatDateShort(statsToDate)}${officialStats ? ` · ${officialStats.totalDraws} sorteos` : ''}`}
            icon={<Trophy className="w-5 h-5 text-amber-400" />}
            onClose={() => setShowCalculateBetModal(false)}
            width="max-w-xl"
          >
            <div className="space-y-4">
              {/* SELECTOR DE ESTRATEGIA (ORDENADAS POR PROBABILIDAD) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-950 p-1.5 rounded-xl border border-slate-800">
                {([
                  { id: 'reduced', label: '1. Reducido', active: 'bg-amber-400 text-slate-950' },
                  { id: 'gauss', label: '2. Suma 115–185', active: 'bg-violet-400 text-slate-950' },
                  { id: 'balanced', label: '3. 3P / 3I', active: 'bg-emerald-400 text-slate-950' },
                  { id: 'highlow', label: '4. 3B / 3A', active: 'bg-teal-400 text-slate-950' },
                  { id: 'hot', label: '5. Más salidos', active: 'bg-orange-400 text-slate-950' },
                  { id: 'cold', label: '6. Fríos', active: 'bg-sky-400 text-slate-950' },
                  { id: 'antidates', label: '7. Antifechas', active: 'bg-rose-400 text-slate-950' },
                ] as const).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCalcBetStrategy(tab.id)}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all text-center ${
                      calcBetStrategy === tab.id ? tab.active : 'text-slate-400 hover:text-white hover:bg-slate-900/70'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3.5 space-y-2">
                <label className="text-xs font-semibold text-slate-200 block">
                  ¿Cuántas apuestas vas a hacer en este boleto?
                </label>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setCalcBetCount(count)}
                      className={`flex-1 min-w-[36px] py-2 rounded-xl text-xs font-bold border transition-all ${
                        calcBetCount === count
                          ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-lg shadow-amber-400/20 scale-105'
                          : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {count} {count === 5 ? '★' : ''}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400">{currentMeta.description}</p>
              </div>

              <div className="space-y-3">
                <div className="space-y-2.5 max-h-[40vh] overflow-y-auto pr-1">
                  {lines.map((l) => {
                    const lineSum = l.numbers.reduce((a, b) => a + b, 0);
                    return (
                      <div key={l.line} className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className={`font-bold ${currentMeta.accentText}`}>Apuesta #{l.line}</span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            Suma {lineSum}
                            {calcBetStrategy === 'balanced' ? ' · 3P/3I' : calcBetStrategy === 'highlow' ? ' · 3B/3A' : ''} · 1.00 €
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {l.numbers.map((num) => (
                            <div key={num} className="flex flex-col items-center">
                              <span className={`w-8 h-8 rounded-full bg-gradient-to-b ${currentMeta.ballClass} font-black text-xs flex items-center justify-center shadow-md`}>
                                {String(num).padStart(2, '0')}
                              </span>
                              <span className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                                {officialStats?.numberCounts.get(num) ?? 0}v{calcBetStrategy === 'balanced' ? (num % 2 === 0 ? ' · P' : ' · I') : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="text-slate-400">Reintegro sugerido (el más repetido):</div>
                    <div className="font-extrabold text-emerald-400 text-sm mt-0.5">
                      R{reintegro}{' '}
                      <span className="text-[11px] font-normal text-slate-400">
                        ({officialStats?.reintegroCounts.get(reintegro) ?? 0} apariciones)
                      </span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-slate-400">Coste total del boleto:</div>
                    <div className="font-extrabold text-white text-base mt-0.5">{money(lines.length)}</div>
                  </div>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleShowCalculatedBets(calcBetCount, calcBetStrategy)}
                        className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5"
                      >
                        Copiar apuestas
                      </button>
                      <a
                        href="https://juegos.loteriasyapuestas.es/jugar/la-primitiva/apuesta/"
                        target="_blank"
                        rel="noopener"
                        onClick={() => {
                          const text = officialStats
                            ? buildCalculatedBetsMessage(officialStats, calcBetCount, calcBetStrategy)
                            : `${lines.map((l) => `Apuesta #${l.line}: ${l.numbers.map((n) => String(n).padStart(2, '0')).join(' - ')}`).join('\n')}\nReintegro sugerido: R${reintegro}`;
                          setAiResponse(text);
                          if (navigator.clipboard?.writeText) {
                            void navigator.clipboard.writeText(text).then(() => {
                              showToast(
                                'success',
                                'Apuestas copiadas. Se ha abierto la web oficial de Loterías y Apuestas del Estado.',
                                'Apuestas copiadas',
                              );
                            }).catch(() => {});
                          }
                        }}
                        className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 flex items-center gap-1.5 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span>Copiar y abrir Loterías</span>
                      </a>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowCalculateBetModal(false)}
                      className="ml-auto px-3.5 py-2 text-xs font-medium text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl border border-slate-800 shrink-0"
                    >
                      Cerrar
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2">
                    <span>Si tu navegador bloquea el acceso directo al boleto, entra desde la portada oficial:</span>
                    <a
                      href="https://www.loteriasyapuestas.es/"
                      target="_blank"
                      rel="noopener"
                      className="text-amber-300 hover:text-amber-200 underline underline-offset-2"
                    >
                      Abrir portada de loteriasyapuestas.es
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </Modal>
        );
      })()}

      {showReintegrosModal && (() => {
        const total = officialStats?.totalDraws || 0;
        const ranking = Array.from({ length: 10 }, (_, r) => ({
          reintegro: r,
          count: officialStats?.reintegroCounts.get(r) ?? 0,
        })).sort((a, b) => b.count - a.count || a.reintegro - b.reintegro);
        const maxCount = Math.max(1, ranking[0]?.count ?? 1);
        const topReintegro = ranking[0];

        return (
          <Modal
            title="Estudio de Reintegros y Rentabilidad"
            subtitle={`Periodo: ${formatDateShort(statsFromDate)} al ${formatDateShort(statsToDate)} · ${total} sorteos`}
            icon={<Sparkles className="w-5 h-5 text-amber-400" />}
            onClose={() => setShowReintegrosModal(false)}
            width="max-w-lg"
          >
            <div className="space-y-4">
              {topReintegro && total > 0 && (
                <div className="bg-emerald-950/30 border border-emerald-500/40 rounded-xl p-3.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">Reintegro más rentable</div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      Ha salido <strong className="text-white">{topReintegro.count} veces</strong> ({((topReintegro.count / total) * 100).toFixed(1)}% de sorteos).
                    </div>
                  </div>
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-emerald-400 to-emerald-600 text-slate-950 font-black text-xl flex items-center justify-center shadow-lg shrink-0">
                    R{topReintegro.reintegro}
                  </div>
                </div>
              )}

              <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
                {ranking.map((item, idx) => {
                  const pct = total > 0 ? (item.count / total) * 100 : 0;
                  const barWidth = Math.max(4, Math.round((item.count / maxCount) * 100));
                  return (
                    <div key={item.reintegro} className="bg-slate-900/80 border border-slate-800 rounded-xl p-2.5 flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg font-black text-xs flex items-center justify-center shrink-0 ${
                        idx === 0 ? 'bg-amber-400 text-slate-950' : idx <= 2 ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-slate-800 text-slate-300'
                      }`}>
                        R{item.reintegro}
                      </div>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-white">#{idx + 1} · Reintegro {item.reintegro}</span>
                          <span className="tabular-nums text-slate-300 font-bold">{item.count} veces <span className="text-slate-400 font-normal">({pct.toFixed(1)}%)</span></span>
                        </div>
                        <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${idx === 0 ? 'bg-amber-400' : idx <= 2 ? 'bg-emerald-400' : 'bg-slate-600'}`}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Acertar el reintegro devuelve el 100% del importe jugado en el boleto (1 € por cada apuesta). Elegir el reintegro con mayor frecuencia ayuda a recuperar más semanas el coste del boleto.
              </p>

              <div className="flex flex-wrap justify-between items-center gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => void handleShowReintegrosReport()}
                  className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 shadow-md flex items-center gap-1.5"
                >
                  Copiar informe (WhatsApp)
                </button>
                <button
                  type="button"
                  onClick={() => setShowReintegrosModal(false)}
                  className="px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl border border-slate-800"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {showFixedQueryModal && isAdmin && (
        <Modal title="Añadir consulta fija" subtitle="Solo el administrador puede crear nuevas opciones" icon={<Sparkles className="w-5 h-5 text-amber-400" />} onClose={() => setShowFixedQueryModal(false)}>
          <form onSubmit={(event) => void handleAddFixedQuery(event)} className="space-y-4">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-300">Título del botón</span>
              <input
                required
                maxLength={80}
                value={fixedQueryForm.title}
                onChange={(event) => setFixedQueryForm((prev) => ({ ...prev, title: event.target.value }))}
                placeholder="Ej. Comunicado de cumpleaños"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:border-amber-400"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-300">Descripción (opcional)</span>
              <input
                maxLength={120}
                value={fixedQueryForm.description}
                onChange={(event) => setFixedQueryForm((prev) => ({ ...prev, description: event.target.value }))}
                placeholder="Qué hace esta opción"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:border-amber-400"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-300">Texto que se mostrará y copiará</span>
              <textarea
                required
                rows={5}
                value={fixedQueryForm.result}
                onChange={(event) => setFixedQueryForm((prev) => ({ ...prev, result: event.target.value }))}
                placeholder="Escribe aquí el comunicado o información fija"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:border-amber-400"
              />
            </label>
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
              <button type="button" onClick={() => setShowFixedQueryModal(false)} className="px-4 py-2 text-xs text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl">Cancelar</button>
              <button type="submit" className="px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md">Guardar opción fija</button>
            </div>
          </form>
        </Modal>
      )}

      {showStatsRangeModal && (
        <Modal
          title="Rango de fechas para estadísticas de números"
          subtitle={officialStats ? `${officialStats.totalDraws} sorteos analizados en el periodo` : 'Selecciona un periodo'}
          icon={<Calendar className="w-5 h-5 text-amber-400" />}
          onClose={() => setShowStatsRangeModal(false)}
          width="max-w-2xl"
        >
          <div className="space-y-4">
            <p className="text-xs text-slate-400">
              Elige el periodo para analizar qué bolas y reintegros han salido más veces en los sorteos oficiales de La Primitiva.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs min-w-0">
              <div className="min-w-0">
                <label className="text-[11px] font-medium text-slate-300 block mb-1">Desde fecha:</label>
                <input
                  type="date"
                  value={statsFromDate}
                  onChange={(e) => {
                    setStatsFromDate(e.target.value);
                    if (e.target.value && statsToDate) {
                      void loadOfficialStatsRange(e.target.value, statsToDate);
                    }
                  }}
                  className="w-full min-w-0 max-w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-medium focus:border-amber-400"
                />
              </div>
              <div className="min-w-0">
                <label className="text-[11px] font-medium text-slate-300 block mb-1">Hasta fecha:</label>
                <input
                  type="date"
                  value={statsToDate}
                  onChange={(e) => {
                    setStatsToDate(e.target.value);
                    if (statsFromDate && e.target.value) {
                      void loadOfficialStatsRange(statsFromDate, e.target.value);
                    }
                  }}
                  className="w-full min-w-0 max-w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-medium focus:border-amber-400"
                />
              </div>
              <div className="sm:col-span-2 flex flex-col justify-end">
                <div className="text-[11px] font-medium text-slate-400 mb-1">Periodos rápidos:</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date();
                      d.setFullYear(d.getFullYear() - 1);
                      const from = d.toISOString().slice(0, 10);
                      const to = todayISO();
                      setStatsFromDate(from);
                      setStatsToDate(to);
                      void loadOfficialStatsRange(from, to, true);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 font-semibold text-[11px]"
                  >
                    Últimos 12 meses
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date();
                      d.setMonth(d.getMonth() - 6);
                      const from = d.toISOString().slice(0, 10);
                      const to = todayISO();
                      setStatsFromDate(from);
                      setStatsToDate(to);
                      void loadOfficialStatsRange(from, to, true);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 font-semibold text-[11px]"
                  >
                    Últimos 6 meses
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const from = '2026-01-01';
                      const to = todayISO();
                      setStatsFromDate(from);
                      setStatsToDate(to);
                      void loadOfficialStatsRange(from, to, true);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 font-semibold text-[11px]"
                  >
                    Año 2026
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const from = '2024-01-01';
                      const to = todayISO();
                      setStatsFromDate(from);
                      setStatsToDate(to);
                      void loadOfficialStatsRange(from, to, true);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 font-semibold text-[11px]"
                  >
                    Todo el histórico
                  </button>
                </div>
              </div>
            </div>

            {officialStats && officialStats.totalDraws > 0 && (
              <div className="bg-slate-900/90 rounded-xl p-4 border border-slate-800/80 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    Top 12 números más salidos ({formatDateShort(officialStats.fromDate)} – {formatDateShort(officialStats.toDate)})
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Reintegro #1: <strong className="text-emerald-400 font-bold">R{[...officialStats.reintegroCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0}</strong>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {[...officialStats.numberCounts.entries()]
                    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
                    .slice(0, 12)
                    .map(([num, count], rank) => (
                      <div key={num} className="flex flex-col items-center bg-slate-950 border border-slate-800 rounded-xl px-2 py-1.5">
                        <span className="w-8 h-8 rounded-full bg-gradient-to-b from-amber-300 to-amber-500 text-slate-950 font-black text-xs flex items-center justify-center shadow-md">
                          {String(num).padStart(2, '0')}
                        </span>
                        <span className="text-[10px] text-amber-300 font-bold mt-1 tabular-nums">
                          {count} veces
                        </span>
                        <span className="text-[9px] text-slate-500">
                          #{rank + 1}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleShowFrequentNumbers()}
                  className="px-3 py-2 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5"
                >
                  Copiar estadística (WhatsApp)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowStatsRangeModal(false);
                    openBetCalculator('reduced');
                  }}
                  className="px-3.5 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-md flex items-center gap-1.5"
                >
                  <Trophy className="w-3.5 h-3.5" />
                  Calcular apuestas
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowStatsRangeModal(false)}
                className="ml-auto px-4 py-2 text-xs font-medium text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-xl border border-slate-800"
              >
                Cerrar
              </button>
            </div>
          </div>
        </Modal>
      )}

      {celebrationDraw && (
        <PrizeCelebrationModal
          draw={celebrationDraw}
          syndicateName={syndicate.name}
          totalCaja={totals.totalCaja}
          totalPremios={totals.totalPremios}
          onClose={() => {
            markCelebrationSeen(celebrationDraw);
            setCelebrationDraw(null);
          }}
          onViewDraw={() => {
            markCelebrationSeen(celebrationDraw);
            setCelebrationDraw(null);
            handleViewDrawDetails(celebrationDraw);
          }}
          onShare={() => {
            markCelebrationSeen(celebrationDraw);
            const evaluation = evaluateDrawPrize(celebrationDraw);
            const prizeText = celebrationDraw.prizeWon > 0
              ? money(celebrationDraw.prizeWon)
              : (evaluation.variableCategories.join(', ') || 'Premio mayor');
            const detail = evaluation.summary ? `\n✨ *Detalle:* ${evaluation.summary}` : '';
            const text =
              `🎉🏆 *¡PREMIO EN ${syndicate.name.toUpperCase()}!* 🏆🎉\n\n` +
              `🎟️ *Sorteo #${celebrationDraw.index}:* ${celebrationDraw.dayOfWeek} ${celebrationDraw.displayDate}\n` +
              `💰 *Premio ganado:* *+${prizeText}*${detail}\n` +
              `🏦 *Caja actual:* ${money(totals.totalCaja)} (Premios acumulados: ${money(totals.totalPremios)})\n\n` +
              `📲 Consulta la app en tiempo real aquí:\n${window.location.origin}`;
            void copyToClipboard(text, '¡Copiado!', 'Mensaje de celebración copiado, listo para WhatsApp.');
          }}
        />
      )}

      <PwaInstallPrompt />

      <footer className="mt-auto border-t border-slate-800/80 bg-slate-950/60 px-4 py-3 text-center text-[11px] text-slate-600">
        <span className="font-medium text-slate-500">@Miguel Marín</span>
      </footer>

      <ToastStack toasts={toasts} onRemove={removeToast} />
    </div>
  );
}
