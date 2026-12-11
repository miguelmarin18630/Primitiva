/**
 * Recuperación de las combinaciones oficiales de La Primitiva (lunes, jueves y sábados).
 *
 * Fuente 1: SELAE (`loteriasyapuestas.es/servicios/buscadorSorteos`), JSON oficial.
 * Fuente 2: `loterias.com/la-primitiva/resultados/{year}`, accesible tanto desde
 *           Cloudflare Workers como desde local cuando SELAE bloquea por IP.
 * Fuente 3: `laprimitiva.info/historico/`, respaldo local con código Joker.
 *
 * Este módulo no depende del DOM para poder ejecutarse también en el scheduled
 * handler del Worker de Cloudflare.
 */

import type { SyndicateData, WinningCombination } from '../data/initialSyndicateData.ts';
import { applyAutomaticDrawPrize, isValidWinningCombination } from './finance.ts';

const MONTHS: Record<string, string> = {
  ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06',
  jul: '07', ago: '08', sep: '09', oct: '10', nov: '11', dic: '12',
};

export function resultsUrlForYear(year: number): string {
  return `https://www.laprimitiva.info/historico/sorteos-la-primitiva-${year}.html`;
}

function cleanCell(value: string): string {
  return value
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .trim();
}

/** Parsea la tabla histórica de laprimitiva.info y devuelve las combinaciones indexadas por YYYY-MM-DD. */
export function parsePrimitivaResults(html: string, year: number): Map<string, WinningCombination> {
  const results = new Map<string, WinningCombination>();
  const rows = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? [];

  for (const row of rows) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => cleanCell(match[1]));
    const dateIndex = cells.findIndex((cell) => /^\d{1,2}-[a-z]{3}$/i.test(cell));
    if (dateIndex < 0) continue;

    const [day, monthName] = cells[dateIndex].toLowerCase().split('-');
    const month = MONTHS[monthName];
    if (!month) continue;

    // Tras la fecha vienen 6 números, complementario, reintegro y joker.
    const values = cells.slice(dateIndex + 1, dateIndex + 9);
    if (values.length < 8 || values.some((value) => !/^\d{1,2}$/.test(value))) continue;

    const jokerCell = cells[dateIndex + 9] ?? '';
    const combination: WinningCombination = {
      numbers: values.slice(0, 6).map(Number).sort((a, b) => a - b),
      complementario: Number(values[6]),
      reintegro: Number(values[7]),
      joker: /^\d{1,9}$/.test(jokerCell) ? jokerCell : undefined,
    };
    if (!isValidWinningCombination(combination)) continue;

    results.set(`${year}-${month}-${day.padStart(2, '0')}`, combination);
  }

  return results;
}

/** Parsea los resultados anuales de loterias.com (compatible con Cloudflare Workers y servidor local). */
export function parseLoteriasComResults(html: string): Map<string, WinningCombination> {
  const results = new Map<string, WinningCombination>();
  const rows = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? [];

  for (const row of rows) {
    const dateMatch = row.match(/href="\/la-primitiva\/resultados\/(\d{2})-(\d{2})-(\d{4})"/i);
    if (!dateMatch) continue;
    const date = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;

    const balls = [...row.matchAll(/<li\b[^>]*class="([^"]*)"[^>]*>\s*(\d{1,2})\s*<\/li>/gi)];
    const numbers = balls
      .filter((b) => /\bball\b/i.test(b[1]) && !/bonus/i.test(b[1]))
      .map((b) => Number(b[2]))
      .sort((a, b) => a - b);
    const compMatch = balls.find((b) => /bonus-ball/i.test(b[1]));
    const reinMatch = balls.find((b) => /reintegro/i.test(b[1]));

    if (numbers.length !== 6 || !compMatch || !reinMatch) continue;
    const combination: WinningCombination = {
      numbers,
      complementario: Number(compMatch[2]),
      reintegro: Number(reinMatch[2]),
    };
    if (!isValidWinningCombination(combination)) continue;
    results.set(date, combination);
  }

  return results;
}

// ---------- SELAE: fuente oficial en JSON ----------

const SELAE_RESULTS_URL = 'https://www.loteriasyapuestas.es/servicios/buscadorSorteos';
// SELAE devuelve 403 a peticiones sin aspecto de navegador.
const SELAE_HEADERS: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'es-ES,es;q=0.9,en;q=0.8',
  referer: 'https://www.loteriasyapuestas.es/es/resultados/primitiva',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Convierte "07 - 20 - 28 - 32 - 41 - 42 C(22) R(1)" en una combinación. */
export function parseSelaeCombination(value: string, joker?: string): WinningCombination | undefined {
  const match = value.match(
    /(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s*C\(\s*(\d{1,2})\s*\)\s*R\(\s*(\d)\s*\)/i,
  );
  if (!match) return undefined;
  const combination: WinningCombination = {
    numbers: match.slice(1, 7).map(Number).sort((a, b) => a - b),
    complementario: Number(match[7]),
    reintegro: Number(match[8]),
    joker: joker && /^\d{1,9}$/.test(joker) ? joker : undefined,
  };
  return isValidWinningCombination(combination) ? combination : undefined;
}

function dateKeyToUtc(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function utcToDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * SELAE devuelve como máximo ~115 sorteos por consulta. Se pide en tramos de
 * 180 días (unas 78 combinaciones) para no perder resultados por el principio.
 */
function splitDateRange(fromDate: string, toDate: string, maxDays = 180): Array<[string, string]> {
  const start = dateKeyToUtc(fromDate);
  const end = dateKeyToUtc(toDate);
  const days = Math.round((end - start) / 86_400_000) + 1;
  const chunks: Array<[string, string]> = [];
  for (let offset = 0; offset < days; offset += maxDays) {
    const chunkStart = start + offset * 86_400_000;
    const chunkEnd = Math.min(chunkStart + (maxDays - 1) * 86_400_000, end);
    chunks.push([utcToDateKey(chunkStart), utcToDateKey(chunkEnd)]);
  }
  return chunks;
}

const FETCH_TIMEOUT_MS = 6000;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Descarga un rango del servicio oficial. `complete` indica si todos los tramos respondieron. */
async function fetchSelaeRange(fromDate: string, toDate: string): Promise<{ results: Map<string, WinningCombination>; complete: boolean }> {
  const results = new Map<string, WinningCombination>();
  const chunks = splitDateRange(fromDate, toDate);

  const responses = await Promise.allSettled(
    chunks.map(async ([from, to]) => {
      const url = `${SELAE_RESULTS_URL}?game_id=LAPR&fechaInicioInclusiva=${from.replace(/-/g, '')}&fechaFinInclusiva=${to.replace(/-/g, '')}`;
      const response = await fetchWithTimeout(url, { headers: SELAE_HEADERS, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: unknown = await response.json();
      // SELAE responde {} cuando el tramo no tiene sorteos (p. ej. un viernes).
      if (data && typeof data === 'object') return Array.isArray(data) ? data : [];
      throw new Error('Respuesta inesperada de SELAE.');
    }),
  );

  let complete = true;
  responses.forEach((item, index) => {
    if (item.status === 'rejected') {
      complete = false;
      console.error(`No se pudo consultar SELAE (${chunks[index][0]}..${chunks[index][1]}):`, item.reason);
      return;
    }
    for (const raw of item.value) {
      const draw = raw as {
        fecha_sorteo?: unknown;
        combinacion?: unknown;
        joker?: { combinacion?: unknown } | null;
      };
      const date = typeof draw.fecha_sorteo === 'string' ? draw.fecha_sorteo.slice(0, 10) : '';
      if (!DATE_KEY.test(date) || typeof draw.combinacion !== 'string') continue;
      const joker = draw.joker && typeof draw.joker.combinacion === 'string' ? draw.joker.combinacion : undefined;
      const combination = parseSelaeCombination(draw.combinacion, joker);
      if (combination) results.set(date, combination);
    }
  });

  return { results, complete };
}

function yearsInRange(fromDate: string, toDate: string): number[] {
  const startYear = Math.max(1985, parseInt(fromDate.slice(0, 4), 10) || 2025);
  const endYear = Math.min(2030, parseInt(toDate.slice(0, 4), 10) || 2026);
  const years: number[] = [];
  for (let year = Math.min(startYear, endYear); year <= Math.max(startYear, endYear); year += 1) {
    years.push(year);
  }
  return years;
}

/** Descarga los resultados anuales desde loterias.com (lunes, jueves y sábados). */
async function fetchLoteriasComRange(fromDate: string, toDate: string): Promise<Map<string, WinningCombination>> {
  const years = yearsInRange(fromDate, toDate);
  const merged = new Map<string, WinningCombination>();
  const responses = await Promise.allSettled(
    years.map(async (year) => {
      const response = await fetchWithTimeout(`https://www.loterias.com/la-primitiva/resultados/${year}?_ts=${Date.now()}`, {
        headers: {
          'user-agent': SELAE_HEADERS['user-agent'],
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          'accept-language': 'es-ES,es;q=0.9',
        },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    }),
  );

  for (const item of responses) {
    if (item.status !== 'fulfilled') {
      console.error('No se pudo recuperar el histórico de loterias.com:', item.reason);
      continue;
    }
    for (const [date, combination] of parseLoteriasComResults(item.value)) {
      merged.set(date, combination);
    }
  }
  return merged;
}

/** Descarga el histórico en HTML de laprimitiva.info (respaldo fuera de Cloudflare con Joker). */
async function fetchPrimitivaRange(fromDate: string, toDate: string): Promise<Map<string, WinningCombination>> {
  const years = yearsInRange(fromDate, toDate);
  const merged = new Map<string, WinningCombination>();
  const responses = await Promise.allSettled(
    years.map(async (year) => {
      const response = await fetchWithTimeout(`${resultsUrlForYear(year)}?_ts=${Date.now()}`, {
        headers: { 'user-agent': SELAE_HEADERS['user-agent'] },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return { year, html: await response.text() };
    }),
  );

  for (const item of responses) {
    if (item.status !== 'fulfilled') {
      console.error('No se pudo recuperar el histórico de laprimitiva.info:', item.reason);
      continue;
    }
    for (const [date, combination] of parsePrimitivaResults(item.value.html, item.value.year)) {
      merged.set(date, combination);
    }
  }
  return merged;
}

/** Rango oficial sin caché: SELAE primero; si falla o bloquea, loterias.com + laprimitiva.info. */
async function fetchOfficialRange(fromDate: string, toDate: string): Promise<Map<string, WinningCombination>> {
  const selae = await fetchSelaeRange(fromDate, toDate);
  if (selae.complete && selae.results.size > 0) return selae.results;
  const [loteriasCom, laprimitivaInfo] = await Promise.all([
    fetchLoteriasComRange(fromDate, toDate),
    fetchPrimitivaRange(fromDate, toDate),
  ]);
  // Prioridad: SELAE (oficial) > laprimitiva.info (incluye Joker) > loterias.com (disponible en nube y local).
  return new Map([...loteriasCom, ...laprimitivaInfo, ...selae.results]);
}

/** Un sorteo ya ha pasado su hora de celebración si su fecha es anterior a hoy en Madrid o es hoy desde las 21:50. */
export function isDrawDueForOfficial(
  draw: Pick<SyndicateData['draws'][number], 'date' | 'officialCombination'>,
  now = new Date(),
): boolean {
  if (draw.officialCombination) return false;
  const { dateKey, hour, minute } = madridDateTime(now);
  return draw.date < dateKey || (draw.date === dateKey && (hour >= 22 || (hour === 21 && minute >= 50)));
}

/** Un boleto sólo sigue «en juego» si aún no tiene combinación oficial y su sorteo no ha pasado. */
export function isDrawInPlay(
  draw: Pick<SyndicateData['draws'][number], 'date' | 'officialCombination'>,
  now = new Date(),
): boolean {
  if (draw.officialCombination) return false;
  return !isDrawDueForOfficial(draw, now);
}

/** Sorteos ya celebrados (fecha pasada o de hoy desde las 21:50 en Madrid) sin combinación oficial. */
export function dueDrawsWithoutOfficial(syndicate: SyndicateData, now = new Date()): SyndicateData['draws'] {
  return syndicate.draws.filter((draw) => isDrawDueForOfficial(draw, now));
}

export function hasDueDrawsWithoutOfficial(syndicate: SyndicateData, now = new Date()): boolean {
  return dueDrawsWithoutOfficial(syndicate, now).length > 0;
}

/** Descarga las combinaciones oficiales de los sorteos que aún no la tienen. */
export async function fetchOfficialResults(syndicate: SyndicateData): Promise<Map<string, WinningCombination>> {
  const pendingDates = syndicate.draws
    .filter((draw) => !draw.officialCombination && DATE_KEY.test(draw.date))
    .map((draw) => draw.date)
    .sort();

  if (pendingDates.length === 0) return new Map();
  return fetchOfficialRange(pendingDates[0], pendingDates[pendingDates.length - 1]);
}

/** Rellena sólo las combinaciones oficiales que faltan y calcula automáticamente los premios fijos (Reintegro, 3 aciertos). */
export function applyOfficialResults(
  syndicate: SyndicateData,
  results: Map<string, WinningCombination>,
): { syndicate: SyndicateData; updated: number } {
  let updated = 0;
  const draws = syndicate.draws.map((draw) => {
    if (draw.officialCombination) {
      let next = draw.status === 'pendiente' ? { ...draw, status: 'jugado' as const } : draw;
      next = applyAutomaticDrawPrize(next, true);
      if (next !== draw) {
        updated += 1;
        return next;
      }
      return draw;
    }
    const official = results.get(draw.date);
    if (!official) return draw;
    updated += 1;
    const withOfficial = {
      ...draw,
      status: 'jugado' as const,
      officialCombination: draw.jokerPlayed ? official : { ...official, joker: undefined },
    };
    return applyAutomaticDrawPrize(withOfficial, false);
  });
  return { syndicate: updated ? { ...syndicate, draws } : syndicate, updated };
}

export interface OfficialDrawResult {
  date: string;
  combination: WinningCombination;
}

export interface OfficialHistoryLastYear {
  fromDate: string;
  toDate: string;
  draws: OfficialDrawResult[];
}

const historyCache = new Map<string, { expiresAt: number; data: OfficialHistoryLastYear }>();

/** Descarga todos los sorteos oficiales de La Primitiva comprendidos entre fromDate y toDate. */
export async function fetchOfficialHistoryRange(fromDate: string, toDate: string): Promise<OfficialHistoryLastYear> {
  const today = madridDateTime().dateKey;
  const first = DATE_KEY.test(fromDate) ? fromDate : today;
  const second = DATE_KEY.test(toDate) ? toDate : today;
  const cleanFrom = first <= second ? first : second;
  const cleanTo = first <= second ? second : first;

  const cacheKey = `${cleanFrom}_${cleanTo}`;
  const cached = historyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.data.draws.length > 0) {
    return cached.data;
  }

  const results = await fetchOfficialRange(cleanFrom, cleanTo);

  const draws = [...results.entries()]
    .filter(([date]) => date >= cleanFrom && date <= cleanTo)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, combination]) => ({ date, combination }));

  const data: OfficialHistoryLastYear = { fromDate: cleanFrom, toDate: cleanTo, draws };
  if (draws.length > 0) {
    historyCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60_000, data });
  }
  return data;
}

/** Descarga todos los sorteos oficiales de La Primitiva de los últimos 12 meses. */
export async function fetchOfficialHistoryLastYear(now = new Date()): Promise<OfficialHistoryLastYear> {
  const toDate = madridDateTime(now).dateKey;
  const [yearStr, monthStr, dayStr] = toDate.split('-');
  const currentYear = Number(yearStr);
  const fromYear = currentYear - 1;
  // Mismo mes y día del año anterior (ajustando 29 de febrero si aplica).
  const maxDayInFromMonth = new Date(Date.UTC(fromYear, Number(monthStr), 0)).getUTCDate();
  const clampedDay = String(Math.min(Number(dayStr), maxDayInFromMonth)).padStart(2, '0');
  const fromDate = `${fromYear}-${monthStr}-${clampedDay}`;

  return fetchOfficialHistoryRange(fromDate, toDate);
}

export async function refreshOfficialResults(syndicate: SyndicateData): Promise<{ syndicate: SyndicateData; updated: number }> {
  const results = await fetchOfficialResults(syndicate);
  return applyOfficialResults(syndicate, results);
}

/** Hora local de la peña. Cloudflare ejecuta los crons en UTC. */
export function madridDateTime(now = new Date()): { dateKey: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')),
    minute: Number(get('minute')),
  };
}

/** Se ejecuta a las 22:00, 23:00, 00:00 (y 01:00 en horario de verano) de Madrid; tolera unos minutos de retraso del cron. */
export function isScheduledResultsTime(now = new Date()): boolean {
  const { hour, minute } = madridDateTime(now);
  return (hour === 22 || hour === 23 || hour === 0 || hour === 1) && minute <= 10;
}
