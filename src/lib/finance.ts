import {
  SYNDICATE_APP_NAME,
  createInitialSyndicateData,
  type BetLine,
  type DistributionRecord,
  type DrawRecord,
  type ExtraContribution,
  type FixedQuery,
  type Member,
  type MonthlyPaymentRecord,
  type SyndicateData,
  type WinningCombination,
} from '../data/initialSyndicateData.ts';

/** Reglas puras de negocio: sin React, sin servidor, fácilmente testeable. */

export const roundMoney = (value: number): number =>
  Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;

export const money = (value: number): string => `${roundMoney(value).toFixed(2)} €`;

export const perMember = (amount: number, count: number): number => roundMoney(amount / Math.max(1, count));

const sum = (values: number[]): number => roundMoney(values.reduce((acc, n) => acc + (Number.isFinite(n) ? n : 0), 0));

const numberOr = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const stringOr = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

const arrayOr = <T>(value: unknown, fallback: T[]): T[] => (Array.isArray(value) ? (value as T[]) : fallback);

const isIsoDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

export function formatDateShort(iso: string): string {
  return isIsoDate(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : iso;
}

export function todayISO(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

export function weekdayFromDate(iso: string): string {
  if (!isIsoDate(iso)) return 'Jueves';
  const date = new Date(`${iso}T12:00:00Z`);
  const name = new Intl.DateTimeFormat('es-ES', { weekday: 'long', timeZone: 'UTC' }).format(date);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Días oficiales de sorteo de La Primitiva: Lunes (1), Jueves (4) y Sábado (6). */
export const PRIMITIVA_DRAW_WEEKDAYS = [1, 4, 6] as const;

export function isPrimitivaDrawDay(iso: string): boolean {
  if (!isIsoDate(iso)) return false;
  const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return day === 1 || day === 4 || day === 6;
}

/** Devuelve `fromIso` si cae en lunes, jueves o sábado; si no, el próximo día de sorteo. */
export function nextPrimitivaDrawDate(fromIso = todayISO()): string {
  const base = isIsoDate(fromIso) ? fromIso : todayISO();
  const ms = Date.parse(`${base}T12:00:00Z`);
  for (let offset = 0; offset < 7; offset += 1) {
    const candidate = new Date(ms + offset * 86_400_000).toISOString().slice(0, 10);
    if (isPrimitivaDrawDay(candidate)) return candidate;
  }
  return base;
}

/** Devuelve las próximas `count` fechas de sorteo de La Primitiva (lunes, jueves y sábado) desde `fromIso`. */
export function upcomingPrimitivaDrawDates(count = 3, fromIso = todayISO()): string[] {
  const base = isIsoDate(fromIso) ? fromIso : todayISO();
  const ms = Date.parse(`${base}T12:00:00Z`);
  const result: string[] = [];
  for (let offset = 0; offset < 21 && result.length < count; offset += 1) {
    const candidate = new Date(ms + offset * 86_400_000).toISOString().slice(0, 10);
    if (isPrimitivaDrawDay(candidate)) result.push(candidate);
  }
  return result;
}

export function monthNameFromKey(key: string): string {
  const [year, month] = key.split('-').map(Number);
  if (!year || !month || month < 1 || month > 12) return key;
  const name = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export interface Totals {
  /** Histórico de socios + extras + cuotas mensuales registradas desde ahora. */
  totalPagado: number;
  totalHistórico: number;
  totalExtras: number;
  totalCuotas: number;
  totalJugado: number;
  totalPremiosSorteos: number;
  totalPremiosExtra: number;
  totalPremios: number;
  totalDistribuido: number;
  /** Aportaciones - apuestas + premios - repartos ya abonados. */
  totalCaja: number;
  futureDrawsPossible: number;
  paidMembers: number;
  pendingMembers: number;
}

/** Histórico base aportado por un socio antes del control mensual (paymentsHistory). */
export function memberHistoricalPaid(member: Member): number {
  if (member.paymentsHistory.length > 0) {
    return sum(member.paymentsHistory.map((p) => Math.max(0, roundMoney(numberOr(p.amount, 0)))));
  }
  return 0;
}

/** Total real aportado por un socio: histórico base + cuotas mensuales no históricas + aportaciones extras propias. */
export function memberTotalContributed(
  member: Member,
  monthlyPayments: MonthlyPaymentRecord[],
  extraContributions: ExtraContribution[],
): number {
  const historical = memberHistoricalPaid(member);
  const cuotas = sum(
    monthlyPayments
      .filter((p) => p.memberId === member.id && !p.historical)
      .map((p) => p.amount),
  );
  const nameLower = member.name.trim().toLowerCase();
  const extras = sum(
    extraContributions
      .filter((e) => e.memberOrConcept.trim().toLowerCase() === nameLower || e.memberOrConcept === member.id)
      .map((e) => e.amount),
  );
  return roundMoney(historical + cuotas + extras);
}

export function computeTotals(data: SyndicateData): Totals {
  // Suma exclusivamente el histórico base (paymentsHistory), nunca el acumulado con cuotas/extras.
  const totalHistórico = sum(data.members.map(memberHistoricalPaid));
  const totalExtras = sum(data.extraContributions.map((e) => e.amount));
  const totalCuotas = sum(data.monthlyPayments.filter((p) => !p.historical).map((p) => p.amount));
  const totalPagado = roundMoney(totalHistórico + totalExtras + totalCuotas);
  const totalJugado = sum(data.draws.map((d) => d.betCost));
  const totalPremiosSorteos = sum(data.draws.map((d) => d.prizeWon));
  const totalPremiosExtra = sum(data.extraPrizes.map((ep) => ep.amount));
  const totalPremios = roundMoney(totalPremiosSorteos + totalPremiosExtra);
  const totalDistribuido = sum(data.distributions.map((d) => d.amount));
  const totalCaja = roundMoney(totalPagado - totalJugado + totalPremios - totalDistribuido);
  const cost = data.costPerDraw > 0 ? data.costPerDraw : 0;

  return {
    totalPagado,
    totalHistórico,
    totalExtras,
    totalCuotas,
    totalJugado,
    totalPremiosSorteos,
    totalPremiosExtra,
    totalPremios,
    totalDistribuido,
    totalCaja,
    futureDrawsPossible: cost > 0 && totalCaja > 0 ? Math.floor(totalCaja / cost) : 0,
    paidMembers: data.members.filter((m) => m.isUpToDate).length,
    pendingMembers: data.members.filter((m) => !m.isUpToDate).length,
  };
}

/** Cuotas pagadas de un mes, contando también las ya incluidas en el histórico. */
export function paidMembersInMonth(data: SyndicateData, monthKey: string): Set<string> {
  return new Set(data.monthlyPayments.filter((p) => p.month === monthKey).map((p) => p.memberId));
}

export interface MonthlyData {
  monthKey: string;
  monthName: string;
  drawsCount: number;
  contributions: number;
  cost: number;
  prizes: number;
  distributed: number;
  netResult: number;
  carriedBalance: number;
}

export function computeMonthlyData(data: SyndicateData, totals: Totals): MonthlyData[] {
  const months = new Map<string, MonthlyData>();
  const ensure = (key: string): MonthlyData => {
    let entry = months.get(key);
    if (!entry) {
      entry = { monthKey: key, monthName: monthNameFromKey(key), drawsCount: 0, contributions: 0, cost: 0, prizes: 0, distributed: 0, netResult: 0, carriedBalance: 0 };
      months.set(key, entry);
    }
    return entry;
  };

  data.extraContributions.forEach((extra) => {
    if (!isIsoDate(extra.date)) return;
    const entry = ensure(extra.date.slice(0, 7));
    entry.contributions = roundMoney(entry.contributions + extra.amount);
  });

  data.monthlyPayments.filter((p) => !p.historical).forEach((payment) => {
    const monthKey = /^\d{4}-\d{2}$/.test(payment.month)
      ? payment.month
      : isIsoDate(payment.date)
        ? payment.date.slice(0, 7)
        : '';
    if (!monthKey) return;
    const entry = ensure(monthKey);
    entry.contributions = roundMoney(entry.contributions + payment.amount);
  });

  data.draws.forEach((draw) => {
    if (!isIsoDate(draw.date)) return;
    const entry = ensure(draw.date.slice(0, 7));
    entry.drawsCount += 1;
    entry.cost = roundMoney(entry.cost + draw.betCost);
    entry.prizes = roundMoney(entry.prizes + draw.prizeWon);
  });

  data.extraPrizes.forEach((prize) => {
    if (!isIsoDate(prize.date)) return;
    ensure(prize.date.slice(0, 7)).prizes = roundMoney(ensure(prize.date.slice(0, 7)).prizes + prize.amount);
  });

  data.distributions.forEach((distribution) => {
    if (!isIsoDate(distribution.date)) return;
    ensure(distribution.date.slice(0, 7)).distributed = roundMoney(ensure(distribution.date.slice(0, 7)).distributed + distribution.amount);
  });

  let carriedBalance = totals.totalHistórico;
  return [...months.values()]
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((entry) => {
      carriedBalance = roundMoney(carriedBalance + entry.contributions - entry.cost + entry.prizes - entry.distributed);
      return {
        ...entry,
        netResult: roundMoney(entry.contributions + entry.prizes - entry.cost - entry.distributed),
        carriedBalance,
      };
    });
}

/** Siguiente número de sorteo: max + 1, para no repetir índices tras borrar uno. */
export function nextDrawIndex(draws: DrawRecord[]): number {
  return draws.reduce((max, draw) => Math.max(max, numberOr(draw.index, 0)), 0) + 1;
}

export function isValidWinningCombination(value: WinningCombination): boolean {
  const numbers = value.numbers;
  const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= 49;
  return (
    Array.isArray(numbers) &&
    numbers.length === 6 &&
    numbers.every(inRange) &&
    new Set(numbers).size === 6 &&
    inRange(value.complementario) &&
    !numbers.includes(value.complementario) &&
    Number.isInteger(value.reintegro) &&
    value.reintegro >= 0 &&
    value.reintegro <= 9 &&
    (!value.joker || /^\d{1,9}$/.test(value.joker))
  );
}

/** Convierte un objeto arbitrario en una combinación válida y ordenada, o undefined. */
export function normalizeCombination(value: unknown, allowZeroComplementario = false): WinningCombination | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as Partial<WinningCombination>;
  const combination: WinningCombination = {
    numbers: arrayOr<unknown>(candidate.numbers, []).map((n) => numberOr(n, 0)),
    complementario: numberOr(candidate.complementario, 0),
    reintegro: numberOr(candidate.reintegro, -1),
    joker:
      typeof candidate.joker === 'string' && /^\d{1,9}$/.test(candidate.joker.trim())
        ? candidate.joker.trim()
        : undefined,
  };
  if (allowZeroComplementario && combination.complementario === 0) {
    const validBet =
      isValidBetLineNumbers(combination.numbers) &&
      Number.isInteger(combination.reintegro) &&
      combination.reintegro >= 0 &&
      combination.reintegro <= 9 &&
      (!combination.joker || /^\d{1,9}$/.test(combination.joker));
    return validBet
      ? { ...combination, numbers: [...combination.numbers].sort((a, b) => a - b) }
      : undefined;
  }
  return isValidWinningCombination(combination)
    ? { ...combination, numbers: [...combination.numbers].sort((a, b) => a - b) }
    : undefined;
}

const isValidBetLineNumbers = (numbers: number[]): boolean =>
  numbers.length === 6 &&
  numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= 49) &&
  new Set(numbers).size === 6;

/** Normaliza las líneas de un boleto. Descarta las que no tienen 6 números válidos. */
export function normalizeBetLines(value: unknown): BetLine[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const lines: BetLine[] = [];
  for (const raw of value as Partial<BetLine>[]) {
    if (!raw || typeof raw !== 'object') continue;
    const numbers = arrayOr<unknown>(raw.numbers, []).map((n) => numberOr(n, 0));
    if (!isValidBetLineNumbers(numbers)) continue;
    const reintegro = numberOr(raw.reintegro, -1);
    lines.push({
      line: Math.max(1, Math.round(numberOr(raw.line, lines.length + 1))),
      numbers: [...numbers].sort((a, b) => a - b),
      reintegro: reintegro >= 0 && reintegro <= 9 ? reintegro : undefined,
    });
  }
  lines.sort((a, b) => a.line - b.line);
  return lines.length > 0 ? lines : undefined;
}

/** Líneas jugadas en un sorteo, con compatibilidad para boletos antiguos de una sola apuesta. */
export function drawBetLines(draw: DrawRecord): BetLine[] {
  if (draw.lines?.length) return draw.lines;
  if (draw.winningCombination) {
    return [{
      line: 1,
      numbers: [...draw.winningCombination.numbers].sort((a, b) => a - b),
      reintegro: draw.winningCombination.reintegro,
    }];
  }
  return [];
}

/** Cada apuesta cuesta 1 €, con independencia de cuántas líneas tenga el boleto. */
export const betLinesCost = (lines: BetLine[]): number => lines.length;

export interface DrawPrizeEvaluation {
  /** Importe garantizado de premios fijos (3 aciertos = 8 €, reintegro = 1 €/apuesta, Joker si se jugó). */
  fixedPrize: number;
  /** Número de apuestas con reintegro acertado (1 € cada una). */
  reintegroHits: number;
  /** Número de apuestas con 3 aciertos (8 € cada una). */
  threeHits: number;
  /** Categorías de premio variable (4, 5, 5+C, 6, 6+R) cuyo importe depende del escrutinio oficial. */
  variableCategories: string[];
  /** Premio fijo del Joker si se jugó y coincide. */
  jokerPrize: number;
  /** Resumen legible de los premios detectados. */
  summary: string;
}

/** Calcula el premio oficial fijo del Joker (7 cifras) cuando se jugó. */
function evaluateJokerPrize(ticketJoker?: string, officialJoker?: string): number {
  if (!ticketJoker || !officialJoker) return 0;
  const a = ticketJoker.replace(/\D/g, '');
  const b = officialJoker.replace(/\D/g, '');
  if (a.length !== 7 || b.length !== 7) return 0;
  if (a === b) return 1_000_000;

  let prefix = 0;
  while (prefix < 7 && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < 7 && a[6 - suffix] === b[6 - suffix]) suffix += 1;
  const best = Math.max(prefix, suffix);

  if (best >= 6) return 10_000;
  if (best === 5) return 1_000;
  if (best === 4) return 300;
  if (best === 3) return 50;
  if (best === 2) return 10;
  if (best === 1) return 1;
  return 0;
}

/**
 * Comprueba todas las apuestas de un sorteo frente a la combinación oficial de La Primitiva.
 * - Reintegro acertado: 1 € por cada apuesta del boleto (devuelve el 100% del coste).
 * - 3 aciertos (5.ª categoría): 8 € fijos por cada apuesta con 3 aciertos.
 * - 4, 5, 5+C, 6 y 6+R: se detectan como premios variables (importe oficial según escrutinio).
 */
export function evaluateDrawPrize(draw: Pick<DrawRecord, 'lines' | 'winningCombination' | 'officialCombination' | 'jokerPlayed'>): DrawPrizeEvaluation {
  const official = draw.officialCombination;
  const bets = drawBetLines(draw as DrawRecord);
  if (!official || bets.length === 0) {
    return {
      fixedPrize: 0,
      reintegroHits: 0,
      threeHits: 0,
      variableCategories: [],
      jokerPrize: 0,
      summary: '',
    };
  }

  const officialSet = new Set(official.numbers);
  // En los boletos de La Primitiva, el reintegro suele ser único para todo el resguardo
  // (en boletos históricos puede figurar sólo en la línea 1).
  const sharedTicketReintegro =
    bets.find((bet) => bet.reintegro !== undefined)?.reintegro ?? draw.winningCombination?.reintegro;

  let reintegroHits = 0;
  let threeHits = 0;
  const variableCategories: string[] = [];

  for (const bet of bets) {
    const mainHits = bet.numbers.filter((n) => officialSet.has(n)).length;
    const hasComplementario = bet.numbers.includes(official.complementario);
    const effectiveReintegro = bet.reintegro ?? sharedTicketReintegro;
    const reintegroMatched = effectiveReintegro !== undefined && effectiveReintegro === official.reintegro;

    if (mainHits === 6 && reintegroMatched) {
      variableCategories.push('6 + Reintegro (Categoría Especial)');
      continue;
    }

    if (reintegroMatched) {
      reintegroHits += 1;
    }

    if (mainHits === 6) {
      variableCategories.push('6 aciertos (1.ª cat.)');
    } else if (mainHits === 5 && hasComplementario) {
      variableCategories.push('5 + Complementario (2.ª cat.)');
    } else if (mainHits === 5) {
      variableCategories.push('5 aciertos (3.ª cat.)');
    } else if (mainHits === 4) {
      variableCategories.push('4 aciertos (4.ª cat.)');
    } else if (mainHits === 3) {
      threeHits += 1;
    }
  }

  const jokerPrize = draw.jokerPlayed === true
    ? evaluateJokerPrize(draw.winningCombination?.joker, official.joker)
    : 0;

  const fixedPrize = roundMoney(reintegroHits * 1 + threeHits * 8 + jokerPrize);
  const parts: string[] = [];
  if (variableCategories.length > 0) parts.push(variableCategories.join(', '));
  if (threeHits > 0) parts.push(`${threeHits > 1 ? `${threeHits}× ` : ''}3 aciertos (${money(threeHits * 8)})`);
  if (reintegroHits > 0) parts.push(`Reintegro (${money(reintegroHits)})`);
  if (jokerPrize > 0) parts.push(`Joker (${money(jokerPrize)})`);

  return {
    fixedPrize,
    reintegroHits,
    threeHits,
    variableCategories,
    jokerPrize,
    summary: parts.join(' + '),
  };
}

/**
 * Actualiza `prizeWon` de un sorteo con sus premios fijos oficiales (Reintegro, 3 aciertos, Joker).
 * - Si `preserveExistingPositive` es true (migración/carga), nunca sobrescribe premios > 0 ya guardados.
 * - Si es false (combinación nueva o editada), recalcula el premio fijo manteniendo importes manuales
 *   superiores cuando haya categorías variables (4, 5, 5+C o 6 aciertos).
 */
export function applyAutomaticDrawPrize(draw: DrawRecord, preserveExistingPositive = false): DrawRecord {
  if (!draw.officialCombination) return draw;
  const evaluation = evaluateDrawPrize(draw);

  if (preserveExistingPositive && draw.prizeWon > 0) {
    return draw;
  }

  if (
    !preserveExistingPositive &&
    evaluation.variableCategories.length > 0 &&
    draw.prizeWon > evaluation.fixedPrize
  ) {
    return draw;
  }

  const nextPrize = evaluation.fixedPrize;
  if (nextPrize === draw.prizeWon) return draw;

  const autoNote = nextPrize > 0 && !draw.notes && evaluation.summary
    ? `Premio: ${evaluation.summary}`
    : draw.notes;

  return {
    ...draw,
    prizeWon: nextPrize,
    notes: autoNote,
  };
}

export interface TicketExtraction {
  date?: string;
  dayOfWeek?: string;
  betCost?: number;
  notes?: string;
  reintegro?: number;
  joker?: string;
  jokerPlayed?: boolean;
  lines?: BetLine[];
  winningCombination?: WinningCombination;
}

/** La IA puede devolver campos parciales o corruptos: sólo se aplican los válidos. */
export function sanitizeTicketExtraction(raw: unknown): TicketExtraction {
  if (!raw || typeof raw !== 'object') return {};
  const source = raw as Record<string, unknown>;
  const result: TicketExtraction = {};

  if (isIsoDate(source.date)) result.date = source.date;
  const weekdays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  if (typeof source.dayOfWeek === 'string' && weekdays.includes(source.dayOfWeek)) {
    result.dayOfWeek = source.dayOfWeek;
  } else if (result.date) {
    result.dayOfWeek = weekdayFromDate(result.date);
  }
  const cost = numberOr(source.betCost, 0);
  if (cost > 0 && cost < 10_000) result.betCost = roundMoney(cost);
  if (typeof source.notes === 'string' && source.notes.trim()) result.notes = source.notes.trim().slice(0, 300);

  const rawReintegro = numberOr(source.reintegro, -1);
  if (rawReintegro >= 0 && rawReintegro <= 9) {
    result.reintegro = rawReintegro;
  }
  const rawJokerDigits = typeof source.joker === 'string' ? source.joker.replace(/\s+/g, '').trim() : '';
  const explicitlyPlayed = source.jokerPlayed === true;
  if (explicitlyPlayed && /^\d{7}$/.test(rawJokerDigits)) {
    result.jokerPlayed = true;
    result.joker = rawJokerDigits;
  } else {
    result.jokerPlayed = false;
  }

  // Sanitizar líneas de apuestas (múltiples bloques o apuestas del boleto)
  if (Array.isArray(source.lines) && source.lines.length > 0) {
    const lines: BetLine[] = [];
    source.lines.forEach((item, idx) => {
      if (item && typeof item === 'object') {
        const itemObj = item as Record<string, unknown>;
        const rawNumbers = Array.isArray(itemObj.numbers) ? itemObj.numbers : [];
        const cleanNums = rawNumbers
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= 49);
        const uniqueNums = [...new Set(cleanNums)].sort((a, b) => a - b);
        if (uniqueNums.length === 6) {
          const lineNum = Math.max(1, Math.round(numberOr(itemObj.line, idx + 1)));
          const r = numberOr(itemObj.reintegro, -1);
          lines.push({
            line: lineNum,
            numbers: uniqueNums,
            reintegro: r >= 0 && r <= 9 ? r : (result.reintegro !== undefined ? result.reintegro : undefined),
          });
        }
      }
    });
    if (lines.length > 0) {
      lines.sort((a, b) => a.line - b.line);
      result.lines = lines;
      if (!result.betCost) result.betCost = lines.length;
    }
  }

  const combination = normalizeCombination(source.winningCombination, true);
  if (combination) {
    result.winningCombination = {
      ...combination,
      joker: result.jokerPlayed ? result.joker : undefined,
    };
    if (result.reintegro === undefined && combination.reintegro >= 0 && combination.reintegro <= 9) {
      result.reintegro = combination.reintegro;
    }
    if (!result.lines || result.lines.length === 0) {
      result.lines = [{
        line: 1,
        numbers: combination.numbers,
        reintegro: combination.reintegro,
      }];
    }
  } else if (result.lines && result.lines.length > 0) {
    result.winningCombination = {
      numbers: result.lines[0].numbers,
      complementario: 0,
      reintegro: result.lines[0].reintegro ?? (result.reintegro ?? 0),
      joker: result.jokerPlayed ? result.joker : undefined,
    };
  }

  return result;
}

/** Normaliza un estado venido de localStorage o de la API antes de usarlo. */
export function normalizeSyndicate(raw: unknown): SyndicateData {
  const base = createInitialSyndicateData();
  if (!raw || typeof raw !== 'object') return base;
  const source = raw as Partial<SyndicateData>;

  // Parse extraContributions and monthlyPayments first so we can compute totalPaid
  const normalizeExtras = (value: unknown, fallback: ExtraContribution[]): ExtraContribution[] =>
    arrayOr<Partial<ExtraContribution>>(value, fallback).map((item, index) => ({
      id: stringOr(item.id) || `ec_${index}`,
      memberOrConcept: stringOr(item.memberOrConcept).trim() || 'Aportación extraordinaria',
      amount: Math.max(0, roundMoney(numberOr(item.amount, 0))),
      date: isIsoDate(item.date) ? item.date : todayISO(),
      notes: stringOr(item.notes).trim(),
    }));

  const extraContributions: ExtraContribution[] = normalizeExtras(source.extraContributions, base.extraContributions);

  const monthlyPayments: MonthlyPaymentRecord[] = arrayOr<Partial<MonthlyPaymentRecord>>(
    source.monthlyPayments,
    base.monthlyPayments,
  ).map((payment, index) => {
    const rawId = stringOr(payment.id) || `mp_${index}`;
    const rawMemberId = stringOr(payment.memberId) || base.members[0]?.id || `m_${index}`;
    return {
      id: rawId === 'mp_2026-11_mariajose' ? 'mp_2026-11_antonio' : rawId,
      month: typeof payment.month === 'string' && /^\d{4}-\d{2}$/.test(payment.month) ? payment.month : base.months[0] || todayISO().slice(0, 7),
      memberId: rawMemberId === 'm_mariajose' ? 'm_antonio' : rawMemberId,
      amount: Math.max(0, roundMoney(numberOr(payment.amount, 0))),
      date: isIsoDate(payment.date) ? payment.date : todayISO(),
      notes: stringOr(payment.notes).trim() || undefined,
      historical: payment.historical === true,
    };
  });

  const members: Member[] = arrayOr<Partial<Member>>(source.members, base.members).map((member, index) => {
    const rawId = stringOr(member.id) || `m_${index}`;
    const rawName = stringOr(member.name).trim() || `Socio ${index + 1}`;
    const isLegacyMariaJose = rawId === 'm_mariajose' || /^mar[ií]a\s*jos[eé]$/i.test(rawName);
    const rawNotes = stringOr(member.notes).trim();
    const notes = isLegacyMariaJose && rawNotes
      ? rawNotes.replace(/Socia fundadora/gi, 'Socio fundador')
      : rawNotes;

    return {
      id: isLegacyMariaJose ? 'm_antonio' : rawId,
      name: isLegacyMariaJose ? 'ANTONIO' : rawName,
      totalPaid: Math.max(0, roundMoney(numberOr(member.totalPaid, 0))),
      joinedDate: isIsoDate(member.joinedDate) ? member.joinedDate : base.members[0].joinedDate,
      isUpToDate: member.isUpToDate !== false,
      notes: notes || undefined,
      balance: roundMoney(numberOr(member.balance, 0)),
      paymentsHistory: arrayOr<Partial<Member['paymentsHistory'][number]>>(member.paymentsHistory, []).map((payment, paymentIndex) => {
        const rawPaymentId = stringOr(payment.id) || `p_${index}_${paymentIndex}`;
        return {
          id: isLegacyMariaJose && rawPaymentId === 'p_mj_1' ? 'p_ant_1' : rawPaymentId,
          date: isIsoDate(payment.date) ? payment.date : todayISO(),
          amount: Math.max(0, roundMoney(numberOr(payment.amount, 0))),
          concept: stringOr(payment.concept).trim() || 'Aportación a la peña',
        };
      }),
    };
  });

  const verifiedDrawById = new Map(base.draws.filter((d) => d.lines?.length).map((d) => [d.id, d]));
  const verifiedDrawByDate = new Map(base.draws.filter((d) => d.lines?.length).map((d) => [d.date, d]));

  const draws: DrawRecord[] = arrayOr<Partial<DrawRecord>>(source.draws, base.draws).map((draw, index) => {
    const id = stringOr(draw.id) || `d_${index}`;
    const date = isIsoDate(draw.date) ? draw.date : todayISO();
    const verified = verifiedDrawById.get(id) ?? verifiedDrawByDate.get(date);
    const lines = verified?.lines
      ? verified.lines.map((line) => ({ ...line, numbers: [...line.numbers] }))
      : normalizeBetLines(draw.lines);
    const rawNotes = stringOr(draw.notes).trim();
    const cleanNotes = verified && /pendientes de verificar|lectura automática/i.test(rawNotes)
      ? verified.notes
      : (rawNotes || undefined);

    const jokerPlayed = typeof draw.jokerPlayed === 'boolean' ? draw.jokerPlayed : false;
    const rawWinning = verified ? undefined : normalizeCombination(draw.winningCombination, true);
    const rawOfficial = normalizeCombination(draw.officialCombination) ?? verified?.officialCombination;
    const cleanWinning = rawWinning
      ? { ...rawWinning, joker: jokerPlayed ? rawWinning.joker : undefined }
      : undefined;
    const cleanOfficial = rawOfficial
      ? { ...rawOfficial, joker: jokerPlayed ? rawOfficial.joker : undefined }
      : undefined;

    return applyAutomaticDrawPrize({
      id,
      index: numberOr(draw.index, index + 1),
      date,
      displayDate: stringOr(draw.displayDate).trim() || formatDateShort(date),
      dayOfWeek: stringOr(draw.dayOfWeek).trim() || weekdayFromDate(date),
      betCost: lines ? betLinesCost(lines) : Math.max(0, roundMoney(numberOr(draw.betCost, 0))),
      prizeWon: Math.max(0, roundMoney(numberOr(draw.prizeWon, 0))),
      notes: cleanNotes,
      lines,
      winningCombination: cleanWinning,
      officialCombination: cleanOfficial,
      jokerPlayed,
      createdBy: draw.createdBy === 'socio' || draw.createdBy === 'admin' ? draw.createdBy : undefined,
      ticketImage: stringOr(draw.ticketImage) || verified?.ticketImage || undefined,
      status: (!cleanOfficial ? 'pendiente' : 'jugado') as DrawRecord['status'],
    }, true);
  }).sort((a, b) => b.date.localeCompare(a.date) || b.index - a.index);

  const distributions: DistributionRecord[] = arrayOr<Partial<DistributionRecord>>(source.distributions, []).map((item, index) => ({
    id: stringOr(item.id) || `dist_${index}`,
    date: isIsoDate(item.date) ? item.date : todayISO(),
    type: item.type === 'caja' || item.type === 'custom' ? item.type : 'premios',
    amount: Math.max(0, roundMoney(numberOr(item.amount, 0))),
    perMember: Math.max(0, roundMoney(numberOr(item.perMember, 0))),
  }));

  // normalizeExtras ya definido arriba para extraContributions y extraPrizes
  const extraPrizes = normalizeExtras(source.extraPrizes, base.extraPrizes);

  const months = arrayOr<string>(source.months, base.months)
    .filter((key): key is string => typeof key === 'string' && /^\d{4}-\d{2}$/.test(key))
    .filter((key, index, all) => all.indexOf(key) === index)
    .sort((a, b) => a.localeCompare(b));

  // monthlyPayments ya definido arriba para computeTotalPaid

  const fixedQueries: FixedQuery[] = arrayOr<Partial<FixedQuery>>(source.fixedQueries, []).map((query, index) => ({
    id: stringOr(query.id) || `fq_${index}`,
    title: stringOr(query.title).trim() || `Consulta ${index + 1}`,
    description: stringOr(query.description).trim(),
    result: stringOr(query.result).trim(),
  })).filter((query) => query.result.length > 0);

  const normalizedMembers = members.map((member) => ({
    ...member,
    totalPaid: memberTotalContributed(member, monthlyPayments, extraContributions),
  }));

  return {
    name: /vs\s+park/i.test(stringOr(source.name)) ? SYNDICATE_APP_NAME : stringOr(source.name).trim() || base.name,
    costPerDraw: Math.max(0, roundMoney(numberOr(source.costPerDraw, base.costPerDraw))),
    monthlyFee: Math.max(0, roundMoney(numberOr(source.monthlyFee, base.monthlyFee))),
    members: normalizedMembers,
    draws,
    extraPrizes,
    extraContributions,
    months,
    monthlyPayments,
    distributions,
    fixedQueries,
  };
}
