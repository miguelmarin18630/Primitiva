/**
 * API compartida entre el servidor local (Express) y el Worker de Cloudflare.
 * Toda la autenticación, validación y persistencia se decide aquí: así el
 * despliegue en la nube y el arranque en casa no pueden divergir.
 */

import { createInitialSyndicateData, type DrawRecord, type SyndicateData, type WinningCombination } from '../data/initialSyndicateData.ts';
import {
  applyAutomaticDrawPrize,
  betLinesCost,
  drawBetLines,
  formatDateShort,
  nextDrawIndex,
  normalizeBetLines,
  normalizeCombination,
  normalizeSyndicate,
  weekdayFromDate,
} from './finance.ts';
import {
  dueDrawsWithoutOfficial,
  fetchOfficialHistoryLastYear,
  fetchOfficialHistoryRange,
  hasDueDrawsWithoutOfficial,
  madridDateTime,
  refreshOfficialResults,
} from './results.ts';

export type Role = 'admin' | 'socio';

export interface StoreData {
  syndicate: SyndicateData;
  permissions: { sociosCanAddBets: boolean };
  adminPin: string;
  /** Secreto HMAC persistido: los tokens siguen siendo válidos tras un reinicio. */
  tokenSecret: string;
  tokenVersion: number;
  /** Versión de los datos precargados; permite migraciones únicas sin borrar el PIN ni los permisos. */
  dataVersion?: number;
  /** Último día (hora de Madrid) en que todos los sorteos pendientes quedaron actualizados. */
  lastResultsRefresh?: string;
  /** Marca temporal (ms) del último intento automático de consultar resultados oficiales. */
  lastResultsRefreshAt?: number;
}

export interface TokenPayload {
  role: Role;
  exp: number;
  v: number;
}

/** Petición HTTP reducida a lo que la API necesita (sirve para Express y para Workers). */
export interface ApiRequest {
  method: string;
  path: string;
  authorization?: string | null;
  clientIp?: string | null;
  body?: unknown;
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

export interface ApiEnvironment {
  readStore(): StoreData | Promise<StoreData>;
  writeStore(store: StoreData): void | Promise<void>;
  geminiApiKey?: string;
  geminiModel?: string;
}

type AuthResult = { payload: TokenPayload; store: StoreData } | { response: ApiResponse };

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const AUTO_REFRESH_COOLDOWN_MS = 2 * 60 * 1000;

/**
 * 2 = datos del Excel, con José Ramón al corriente con 22 € reales.
 * 3 = cuota mensual de 5 €, tablero por meses y aportaciones extras.
 */
export const CURRENT_DATA_VERSION = 7;

function randomHex(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function createInitialStore(): StoreData {
  return {
    syndicate: createInitialSyndicateData(),
    permissions: { sociosCanAddBets: true },
    adminPin: '1234',
    tokenSecret: randomHex(),
    tokenVersion: 0,
    dataVersion: CURRENT_DATA_VERSION,
  };
}

/** Normaliza un estado guardado (JSON local, Durable Object o importación antigua). */
export function hydrateStore(raw: unknown): StoreData {
  const data = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const permissions = data.permissions && typeof data.permissions === 'object'
    ? (data.permissions as Record<string, unknown>)
    : {};
  return {
    syndicate: normalizeSyndicate(data.syndicate),
    permissions: { sociosCanAddBets: permissions.sociosCanAddBets !== false },
    adminPin: typeof data.adminPin === 'string' && data.adminPin.length >= 4 ? data.adminPin : '1234',
    tokenSecret: typeof data.tokenSecret === 'string' && data.tokenSecret.length >= 16 ? data.tokenSecret : randomHex(),
    tokenVersion: typeof data.tokenVersion === 'number' && Number.isFinite(data.tokenVersion) ? data.tokenVersion : 0,
    dataVersion: typeof data.dataVersion === 'number' && Number.isFinite(data.dataVersion) ? data.dataVersion : 1,
    lastResultsRefresh: typeof data.lastResultsRefresh === 'string' ? data.lastResultsRefresh : undefined,
    lastResultsRefreshAt: typeof data.lastResultsRefreshAt === 'number' && Number.isFinite(data.lastResultsRefreshAt)
      ? data.lastResultsRefreshAt
      : undefined,
  };
}

/**
 * Migración única de un estado ya creado: reemplaza los datos precargados por la
 * versión actual del Excel sin tocar el PIN, los permisos ni las sesiones.
 * Se ejecuta una sola vez porque escribe `dataVersion` en el almacén.
 */
export function migrateStore(store: StoreData): { store: StoreData; changed: boolean } {
  if (store.dataVersion === CURRENT_DATA_VERSION) return { store, changed: false };
  const version = store.dataVersion ?? 1;
  let syndicate = store.syndicate;

  if (version < 2) {
    // Importación del Excel real (José Ramón 22 €, sorteo 23 corregido).
    syndicate = createInitialSyndicateData();
  }

  if (version < 3) {
    // Conserva socios, sorteos y repartos; sólo añade la nueva estructura de cuotas.
    const fresh = createInitialSyndicateData();
    syndicate = {
      ...syndicate,
      monthlyFee: fresh.monthlyFee,
      months: fresh.months,
      monthlyPayments: fresh.monthlyPayments,
      extraContributions: fresh.extraContributions,
      extraPrizes: syndicate.extraPrizes.filter((prize) => !(prize.memberOrConcept === 'LETI' && prize.amount === 3)),
    };
  }

  if (version < 4) {
    // Limpia números de Joker mostrados en sorteos donde la peña no jugó Joker (JOKER: NO).
    syndicate = {
      ...syndicate,
      draws: syndicate.draws.map((draw) => {
        if (draw.jokerPlayed === true) return draw;
        return {
          ...draw,
          jokerPlayed: false,
          winningCombination: draw.winningCombination
            ? { ...draw.winningCombination, joker: undefined }
            : undefined,
          officialCombination: draw.officialCombination
            ? { ...draw.officialCombination, joker: undefined }
            : undefined,
        };
      }),
    };
  }

  if (version < 5) {
    // Corrige posible errata 26/11/29 -> 26/11/26 y rellena la combinación oficial del jueves 26/11/2026.
    const official26Nov2026: WinningCombination = {
      numbers: [4, 8, 15, 29, 45, 48],
      complementario: 6,
      reintegro: 2,
    };
    syndicate = {
      ...syndicate,
      draws: syndicate.draws.map((draw) => {
        if (draw.date !== '2026-11-26' && draw.date !== '2029-11-26') return draw;
        return {
          ...draw,
          date: '2026-11-26',
          displayDate: '26/11/26',
          dayOfWeek: 'Jueves',
          status: 'jugado',
          officialCombination: draw.officialCombination ?? (
            draw.jokerPlayed ? { ...official26Nov2026, joker: '5801896' } : official26Nov2026
          ),
        };
      }),
    };
  }

  if (version < 6) {
    // Recalcula premios fijos (Reintegro, 3 aciertos, Joker) en sorteos con combinación oficial y premio a 0 €.
    syndicate = {
      ...syndicate,
      draws: syndicate.draws.map((draw) => applyAutomaticDrawPrize(draw, true)),
    };
  }

  if (version < 7) {
    // Recalcula el total aportado por cada socio sin duplicar cuotas ni aportaciones extras.
    syndicate = normalizeSyndicate(syndicate);
  }

  return { store: { ...store, syndicate, dataVersion: CURRENT_DATA_VERSION }, changed: true };
}

/** Recupera las combinaciones oficiales que falten y actualiza el registro del intento. */
export async function refreshResultsInStore(store: StoreData): Promise<{ store: StoreData; updated: number; dateKey: string; pending: number }> {
  const dateKey = madridDateTime().dateKey;
  const result = await refreshOfficialResults(store.syndicate);
  const pending = dueDrawsWithoutOfficial(result.syndicate).length;
  return {
    store: {
      ...store,
      syndicate: result.syndicate,
      lastResultsRefreshAt: Date.now(),
      lastResultsRefresh: pending === 0 ? dateKey : store.lastResultsRefresh,
    },
    updated: result.updated,
    dateKey,
    pending,
  };
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sign(payload: string, secret: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function issueToken(role: Role, store: StoreData): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify({ role, exp: expiresAt, v: store.tokenVersion })));
  const signature = toBase64Url(await sign(payload, store.tokenSecret));
  return { token: `${payload}.${signature}`, expiresAt };
}

async function readToken(token: string, store: StoreData): Promise<TokenPayload | null> {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  let received: Uint8Array;
  try {
    received = fromBase64Url(signature);
  } catch {
    return null;
  }
  if (!bytesEqual(await sign(payload, store.tokenSecret), received)) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as TokenPayload;
    if (data.v !== store.tokenVersion || data.exp <= Date.now()) return null;
    if (data.role !== 'admin' && data.role !== 'socio') return null;
    return data;
  } catch {
    return null;
  }
}

// Freno a fuerza bruta del PIN. En memoria: se reinicia con el proceso/isolate.
const pinAttempts = new Map<string, { count: number; resetAt: number }>();

function pinIsBlocked(ip: string): boolean {
  const now = Date.now();
  const attempt = pinAttempts.get(ip);
  if (!attempt || attempt.resetAt <= now) {
    pinAttempts.delete(ip);
    return false;
  }
  return attempt.count >= 5;
}

function registerFailedPin(ip: string): void {
  const now = Date.now();
  const attempt = pinAttempts.get(ip);
  if (!attempt || attempt.resetAt <= now) pinAttempts.set(ip, { count: 1, resetAt: now + 5 * 60_000 });
  else attempt.count += 1;
}

const API_RATE_WINDOW_MS = 60_000;
const API_RATE_MAX_REQUESTS = 120;
const apiRateHits = new Map<string, { count: number; resetAt: number }>();

function checkApiRateLimit(ip: string): boolean {
  const now = Date.now();
  if (apiRateHits.size > 500) {
    for (const [key, entry] of apiRateHits.entries()) {
      if (entry.resetAt <= now) apiRateHits.delete(key);
    }
  }
  const current = apiRateHits.get(ip);
  if (!current || current.resetAt <= now) {
    apiRateHits.set(ip, { count: 1, resetAt: now + API_RATE_WINDOW_MS });
    return true;
  }
  if (current.count >= API_RATE_MAX_REQUESTS) {
    return false;
  }
  current.count += 1;
  return true;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|png|webp|gif|heic|heif);base64,[A-Za-z0-9+/=\s]+$/i;
const MAX_TICKET_IMAGE_CHARS = 10_000_000;
const SAFE_DRAW_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function sanitizeTicketImage(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_TICKET_IMAGE_CHARS) return undefined;
  return SAFE_IMAGE_DATA_URL_RE.test(trimmed) ? trimmed : undefined;
}

function drawLinesSignature(draw: DrawRecord): string {
  return drawBetLines(draw).map((line) => line.numbers.join(',')).join('|');
}

function stripTicketImageForResponse(draw: DrawRecord): Omit<DrawRecord, 'ticketImage'> & { hasTicketImage: boolean } {
  const { ticketImage, ...rest } = draw;
  return { ...rest, hasTicketImage: Boolean(ticketImage) };
}

function mergeDrawsById(
  serverDraws: DrawRecord[],
  incomingDraws: DrawRecord[],
  options: { role: Role; deletedIds: Set<string> },
): DrawRecord[] {
  const serverById = new Map(serverDraws.map((draw) => [draw.id, draw]));
  const merged = new Map<string, DrawRecord>();

  // Conserva todos los sorteos existentes en servidor salvo los eliminados explícitamente.
  for (const draw of serverDraws) {
    if (!options.deletedIds.has(draw.id)) {
      merged.set(draw.id, draw);
    }
  }

  const runningDraws = () => [...merged.values()];

  for (const draw of incomingDraws) {
    if (options.deletedIds.has(draw.id)) continue;
    const original = serverById.get(draw.id);
    if (original) {
      const preservedImage = draw.ticketImage || original.ticketImage;
      if (options.role === 'socio') {
        merged.set(draw.id, {
          ...draw,
          index: original.index,
          createdBy: original.createdBy,
          officialCombination: original.officialCombination,
          ticketImage: preservedImage,
          status: original.officialCombination ? 'jugado' : 'pendiente',
        });
      } else {
        merged.set(draw.id, {
          ...draw,
          ticketImage: preservedImage,
        });
      }
    } else {
      const assignedIndex = nextDrawIndex(runningDraws());
      merged.set(draw.id, {
        ...draw,
        index: options.role === 'socio' ? assignedIndex : (merged.size > 0 && runningDraws().some((d) => d.index === draw.index) ? assignedIndex : draw.index),
        createdBy: options.role === 'socio' ? 'socio' : (draw.createdBy ?? 'admin'),
        ticketImage: sanitizeTicketImage(draw.ticketImage),
      });
    }
  }

  return [...merged.values()];
}

async function refreshOfficialResultsAfterSave(
  env: ApiEnvironment,
  snapshot: SyndicateData,
  lastResultsRefreshAt?: number,
): Promise<DrawRecord[]> {
  if (!hasDueDrawsWithoutOfficial(snapshot)) return snapshot.draws;
  if (Date.now() - (lastResultsRefreshAt ?? 0) < AUTO_REFRESH_COOLDOWN_MS) return snapshot.draws;
  try {
    const refreshed = await refreshOfficialResults(snapshot);
    const updatedOfficialById = new Map<string, WinningCombination>();
    if (refreshed.updated > 0) {
      for (const draw of refreshed.syndicate.draws) {
        if (draw.officialCombination) {
          updatedOfficialById.set(draw.id, draw.officialCombination);
        }
      }
    }
    const latest = await env.readStore();
    latest.lastResultsRefreshAt = Date.now();
    if (updatedOfficialById.size > 0) {
      const nextDraws = latest.syndicate.draws.map((draw) => {
        if (draw.officialCombination) return draw;
        const official = updatedOfficialById.get(draw.id);
        if (!official) return draw;
        return applyAutomaticDrawPrize({ ...draw, officialCombination: official, status: 'jugado' }, true);
      });
      latest.syndicate = { ...latest.syndicate, draws: nextDraws };
      if (!hasDueDrawsWithoutOfficial(latest.syndicate)) {
        latest.lastResultsRefresh = madridDateTime().dateKey;
      }
    }
    await env.writeStore(latest);
    return latest.syndicate.draws;
  } catch (error) {
    console.error('No se pudieron comprobar resultados oficiales tras guardar:', error);
    return snapshot.draws;
  }
}

async function authenticate(req: ApiRequest, env: ApiEnvironment): Promise<AuthResult> {
  const store = await env.readStore();
  const header = req.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const payload = token ? await readToken(token, store) : null;
  if (!payload) {
    return { response: { status: 401, body: { error: 'Sesión caducada. Vuelve a identificarte.' } } };
  }
  return { payload, store };
}

const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
// Modelos vigentes ordenados por disponibilidad y velocidad para lectura de boletos.
const FALLBACK_GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
];

function resolveGeminiModels(configured?: string): string[] {
  const clean = (configured || '').trim().replace(/^models\//, '');
  const deprecated = !clean || clean === 'gemini-2.5-flash' || clean === 'gemini-2.0-flash' || clean === 'gemini-1.5-flash' || clean === 'gemini-3.8-flash';
  const primary = deprecated ? DEFAULT_GEMINI_MODEL : clean;
  return [...new Set([primary, ...FALLBACK_GEMINI_MODELS])];
}

const waitMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class GeminiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function buildPayloadForModel(model: string, payload: Record<string, unknown>): Record<string, unknown> {
  const baseGen = asObject(payload.generationConfig);
  const thinkingConfig = /^gemini-[34]/i.test(model)
    ? { thinkingLevel: 'LOW' }
    : /^gemini-2\.5/i.test(model)
      ? { thinkingBudget: 0 }
      : undefined;
  return {
    ...payload,
    generationConfig: thinkingConfig ? { ...baseGen, thinkingConfig } : baseGen,
  };
}

async function callGeminiOnce(apiKey: string, model: string, payload: Record<string, unknown>): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify(buildPayloadForModel(model, payload)),
      signal: controller.signal,
    });
    const data = asObject(await response.json().catch(() => null));
    if (!response.ok) {
      const error = asObject(data.error);
      const msg = typeof error.message === 'string' ? error.message : `Gemini devolvió ${response.status}.`;
      throw new GeminiHttpError(response.status, msg);
    }
    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    const content = asObject(asObject(candidates[0]).content);
    const parts = Array.isArray(content.parts) ? content.parts : [];
    return parts
      .filter((part) => !asObject(part).thought)
      .map((part) => (asObject(part).text as string) || '')
      .join('');
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new GeminiHttpError(504, `Tiempo de espera agotado (${model}).`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiWithFallback(apiKey: string, configuredModel: string | undefined, payload: Record<string, unknown>): Promise<string> {
  const models = resolveGeminiModels(configuredModel);
  const attempts: { model: string; status: number; message: string }[] = [];
  const deadModels = new Set<string>();
  let lastError: unknown;

  for (let round = 0; round < 2; round += 1) {
    let anyTransient = false;
    for (const model of models) {
      if (deadModels.has(model)) continue;
      try {
        return await callGeminiOnce(apiKey, model, payload);
      } catch (error) {
        lastError = error;
        const status = error instanceof GeminiHttpError ? error.status : 0;
        const rawMsg = error instanceof Error ? error.message : String(error);
        const msg = rawMsg.toLowerCase();
        attempts.push({ model, status, message: rawMsg });
        console.warn(`[Gemini OCR] ${model} failed (${status}): ${rawMsg.slice(0, 160)}`);
        if (status === 401 || status === 403 || msg.includes('api key')) {
          throw error;
        }
        if (status === 400 || status === 404) {
          deadModels.add(model);
          continue;
        }
        const retryable = status === 429 || status >= 500 || msg.includes('high demand') || msg.includes('overloaded');
        if (!retryable) throw error;
        anyTransient = true;
      }
    }
    if (!anyTransient) break;
    if (round === 0) await waitMs(600);
  }

  const summary = attempts.map((a) => `${a.model}:${a.status || 'ERR'}`).join(', ');
  const non404 = attempts.find((a) => a.status !== 404 && a.status !== 400);
  if (non404) {
    if (non404.status === 503 || non404.status === 429 || non404.status === 504) {
      throw new Error(`Servidores de Gemini temporalmente lentos o saturados (${summary}). Inténtalo de nuevo en unos segundos.`);
    }
    throw new Error(`${non404.model} (HTTP ${non404.status}): ${non404.message}`);
  }
  if (lastError instanceof Error) {
    throw new Error(`${lastError.message} [${summary}]`);
  }
  throw new Error(`No se pudo analizar la foto del boleto con IA [${summary}].`);
}

const TICKET_PROMPT = `Analiza esta imagen de un boleto o resguardo oficial de la Lotería Primitiva de España.
Extrae los datos de las APUESTAS JUGADAS por el usuario o peña, NO la combinación ganadora oficial.

Devuelve EXCLUSIVAMENTE un objeto JSON válido (sin markdown fuera del JSON):
{
  "date": "YYYY-MM-DD (fecha del sorteo si aparece en el boleto)",
  "dayOfWeek": "Lunes, Jueves o Sábado",
  "betCost": 5.0,
  "reintegro": 6,
  "joker": "",
  "jokerPlayed": false,
  "lines": [
    {
      "line": 1,
      "numbers": [6 enteros distintos entre 1 y 49 ordenados de menor a mayor],
      "reintegro": 6
    },
    {
      "line": 2,
      "numbers": [6 enteros distintos entre 1 y 49 ordenados de menor a mayor]
    }
  ],
  "winningCombination": {
    "numbers": [los 6 números de la primera apuesta/línea 1],
    "complementario": 0,
    "reintegro": 6
  }
}

Reglas importantes:
- Un boleto de La Primitiva suele contener entre 1 y 8 apuestas (bloques o filas de 6 números del 1 al 49). Extrae TODAS las líneas o bloques jugados en el array "lines".
- "numbers" en cada línea DEBE contener exactamente 6 enteros distintos del 1 al 49, ordenados de menor a mayor.
- Si ves el número de Reintegro (REINTEGRO: X), inclúyelo en "reintegro" (entero del 0 al 9).
- MUY IMPORTANTE SOBRE EL JOKER: busca la línea que pone "JOKER:" (justo debajo de REINTEGRO). El número de Joker SOLO existe si justo a la derecha de "JOKER:" aparece un número de 7 cifras (por ejemplo, "JOKER: 1 234 567"). Si pone "JOKER: NO", o no aparece un número de 7 cifras junto a "JOKER:", devuelve OBLIGATORIAMENTE "jokerPlayed": false y "joker": "". NUNCA confundas el número de referencia del boleto, el código de administración (ej. 37170-0), el número de sorteo ni la serie de control/código de barras inferior con el Joker.
- Si no logras leer con certeza una línea, no la inventes. Devuelve solo las líneas leídas con claridad.`;

export async function handleApiRequest(req: ApiRequest, env: ApiEnvironment): Promise<ApiResponse> {
  if (req.clientIp && !checkApiRateLimit(req.clientIp)) {
    return { status: 429, body: { error: 'Demasiadas peticiones seguidas. Espera un minuto.' } };
  }
  const method = req.method.toUpperCase();
  const qIndex = req.path.indexOf('?');
  const path = qIndex >= 0 ? req.path.slice(0, qIndex) : req.path;
  const queryString = qIndex >= 0 ? req.path.slice(qIndex) : '';
  const body = asObject(req.body);

  if (method === 'GET' && path === '/api/syndicate') {
    let store = await env.readStore();
    if (
      hasDueDrawsWithoutOfficial(store.syndicate) &&
      Date.now() - (store.lastResultsRefreshAt ?? 0) >= AUTO_REFRESH_COOLDOWN_MS
    ) {
      try {
        const refreshed = await refreshResultsInStore(store);
        store = refreshed.store;
        await env.writeStore(store);
      } catch (error) {
        console.error('No se pudieron comprobar resultados oficiales al cargar:', error);
      }
    }
    return { status: 200, body: { syndicate: store.syndicate, permissions: store.permissions } };
  }

  if ((method === 'GET' && (path === '/api/results/last-year' || path === '/api/results/range')) || (method === 'POST' && path === '/api/results/range')) {
    let fromDate: string | undefined;
    let toDate: string | undefined;
    if (method === 'POST') {
      if (typeof body.from === 'string') fromDate = body.from;
      if (typeof body.to === 'string') toDate = body.to;
    } else if (queryString) {
      const searchParams = new URLSearchParams(queryString);
      fromDate = searchParams.get('from') || undefined;
      toDate = searchParams.get('to') || undefined;
    }

    const store = await env.readStore();
    const history = fromDate && toDate
      ? await fetchOfficialHistoryRange(fromDate, toDate)
      : await fetchOfficialHistoryLastYear();
    const byDate = new Map<string, WinningCombination>();
    for (const item of history.draws) {
      byDate.set(item.date, item.combination);
    }
    for (const draw of store.syndicate.draws) {
      if (draw.officialCombination && draw.date >= history.fromDate && draw.date <= history.toDate && !byDate.has(draw.date)) {
        byDate.set(draw.date, draw.officialCombination);
      }
    }

    const numberCounts = new Map<number, number>();
    const complementCounts = new Map<number, number>();
    const reintegroCounts = new Map<number, number>();
    for (const combination of byDate.values()) {
      for (const n of combination.numbers) {
        numberCounts.set(n, (numberCounts.get(n) ?? 0) + 1);
      }
      complementCounts.set(combination.complementario, (complementCounts.get(combination.complementario) ?? 0) + 1);
      reintegroCounts.set(combination.reintegro, (reintegroCounts.get(combination.reintegro) ?? 0) + 1);
    }

    return {
      status: 200,
      body: {
        totalDraws: byDate.size,
        fromDate: history.fromDate,
        toDate: history.toDate,
        source: history.draws.length > 0 ? 'official' : 'local',
        numberCounts: [...numberCounts.entries()],
        complementCounts: [...complementCounts.entries()],
        reintegroCounts: [...reintegroCounts.entries()],
      },
    };
  }

  if (method === 'POST' && path === '/api/verify-admin-pin') {
    const ip = req.clientIp || 'unknown';
    if (pinIsBlocked(ip)) {
      return { status: 429, body: { valid: false, error: 'Demasiados intentos. Espera 5 minutos.' } };
    }
    const store = await env.readStore();
    const pin = typeof body.pin === 'string' ? body.pin : '';
    if (pin && pin === store.adminPin) {
      pinAttempts.delete(ip);
      return { status: 200, body: { valid: true, ...(await issueToken('admin', store)) } };
    }
    registerFailedPin(ip);
    return { status: 401, body: { valid: false, error: 'PIN incorrecto.' } };
  }

  if (method === 'POST' && path === '/api/auth/socio') {
    const store = await env.readStore();
    return { status: 200, body: await issueToken('socio', store) };
  }

  const auth = await authenticate(req, env);
  if ('response' in auth) return auth.response;
  const { payload, store } = auth;

  if (method === 'POST' && path === '/api/draws') {
    if (payload.role === 'socio' && !store.permissions.sociosCanAddBets) {
      return { status: 403, body: { error: 'El administrador no ha habilitado el permiso para añadir apuestas.' } };
    }
    const rawDraw = asObject(body.draw);
    if (!isValidIsoDate(rawDraw.date)) {
      return { status: 400, body: { error: 'La fecha del sorteo no es válida.' } };
    }
    const parsedLines = normalizeBetLines(rawDraw.lines);
    if (!parsedLines || parsedLines.length === 0 || parsedLines.length > 12) {
      return { status: 400, body: { error: 'El boleto debe incluir entre 1 y 12 apuestas válidas de 6 números (1-49).' } };
    }

    const rawImage = rawDraw.ticketImage;
    const cleanImage = sanitizeTicketImage(rawImage);
    if (typeof rawImage === 'string' && rawImage.trim() && !cleanImage) {
      return { status: 400, body: { error: 'La foto del boleto no es válida o supera el tamaño permitido.' } };
    }

    const rawWinning = normalizeCombination(rawDraw.winningCombination, true);
    const jokerPlayed = rawDraw.jokerPlayed === true && typeof rawWinning?.joker === 'string' && /^\d{7}$/.test(rawWinning.joker);
    const reintegro = parsedLines[0].reintegro ?? rawWinning?.reintegro ?? 0;

    const candidateDraw: DrawRecord = {
      id: typeof rawDraw.id === 'string' && SAFE_DRAW_ID_RE.test(rawDraw.id) && !store.syndicate.draws.some((d) => d.id === rawDraw.id)
        ? rawDraw.id
        : `d_${Date.now()}_${randomHex().slice(0, 6)}`,
      index: nextDrawIndex(store.syndicate.draws),
      date: rawDraw.date,
      displayDate: formatDateShort(rawDraw.date),
      dayOfWeek: weekdayFromDate(rawDraw.date),
      betCost: betLinesCost(parsedLines),
      prizeWon: 0,
      lines: parsedLines,
      winningCombination: {
        numbers: parsedLines[0].numbers,
        complementario: 0,
        reintegro,
        joker: jokerPlayed ? rawWinning?.joker : undefined,
      },
      jokerPlayed,
      createdBy: payload.role === 'admin' ? 'admin' : 'socio',
      ticketImage: cleanImage,
      status: 'pendiente',
    };

    const incomingSig = drawLinesSignature(candidateDraw);
    const existingDuplicate = store.syndicate.draws.find(
      (draw) => draw.date === candidateDraw.date && drawLinesSignature(draw) === incomingSig,
    );
    if (existingDuplicate) {
      return {
        status: 200,
        body: {
          success: true,
          duplicate: true,
          draw: stripTicketImageForResponse(existingDuplicate),
          totalDraws: store.syndicate.draws.length,
        },
      };
    }

    store.syndicate = normalizeSyndicate({
      ...store.syndicate,
      draws: [...store.syndicate.draws, candidateDraw],
    });
    // Persistir inmediatamente antes de cualquier consulta externa de resultados oficiales.
    await env.writeStore(store);

    const finalDraws = await refreshOfficialResultsAfterSave(env, store.syndicate, store.lastResultsRefreshAt);
    const savedDraw = finalDraws.find((draw) => draw.id === candidateDraw.id) ?? candidateDraw;

    return {
      status: 200,
      body: {
        success: true,
        duplicate: false,
        draw: stripTicketImageForResponse(savedDraw),
        totalDraws: finalDraws.length,
      },
    };
  }

  if (method === 'POST' && path === '/api/syndicate') {
    if (!body.syndicate || typeof body.syndicate !== 'object') {
      return { status: 400, body: { error: 'Faltan los datos de la peña.' } };
    }
    const incoming = normalizeSyndicate(body.syndicate);
    const deletedIds = new Set(
      Array.isArray(body.deletedDrawIds)
        ? body.deletedDrawIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [],
    );
    const replaceAll = payload.role === 'admin' && body.replaceAll === true;

    if (payload.role === 'socio') {
      if (body.scope !== 'draws' || !store.permissions.sociosCanAddBets) {
        return { status: 403, body: { error: 'Los socios sólo pueden registrar apuestas y boletos.' } };
      }
      for (const deletedId of deletedIds) {
        const target = store.syndicate.draws.find((draw) => draw.id === deletedId);
        if (target && target.createdBy !== 'socio') {
          return { status: 403, body: { error: 'Un socio sólo puede eliminar las apuestas que ha registrado él.' } };
        }
      }
      // Una copia local desactualizada nunca debe borrar boletos de otros dispositivos,
      // ni fotos omitidas en caché, ni cuotas/repartos/autorías/combinaciones oficiales.
      const draws = mergeDrawsById(store.syndicate.draws, incoming.draws, { role: 'socio', deletedIds });
      store.syndicate = normalizeSyndicate({ ...store.syndicate, draws });
    } else if (replaceAll) {
      store.syndicate = incoming;
    } else {
      // Protege frente a pestañas desactualizadas o cachés sin imágenes base64.
      const draws = mergeDrawsById(store.syndicate.draws, incoming.draws, { role: 'admin', deletedIds });
      store.syndicate = normalizeSyndicate({ ...incoming, draws });
    }

    // Persistir primero en almacenamiento antes de consultar resultados oficiales externos.
    await env.writeStore(store);
    await refreshOfficialResultsAfterSave(env, store.syndicate, store.lastResultsRefreshAt);
    const latestStore = await env.readStore();
    return { status: 200, body: { success: true, syndicate: latestStore.syndicate } };
  }

  if (method === 'POST' && path === '/api/permissions') {
    if (payload.role !== 'admin') {
      return { status: 403, body: { error: 'Esta acción está reservada al administrador.' } };
    }
    if (typeof body.sociosCanAddBets === 'boolean') store.permissions.sociosCanAddBets = body.sociosCanAddBets;
    let token: { token: string; expiresAt: number } | undefined;
    if (body.newPin !== undefined) {
      const newPin = typeof body.newPin === 'string' ? body.newPin.trim() : '';
      if (newPin.length < 4 || body.currentPin !== store.adminPin) {
        return { status: 403, body: { error: 'PIN actual incorrecto o nuevo PIN demasiado corto.' } };
      }
      store.adminPin = newPin;
      store.tokenVersion += 1; // invalida todas las sesiones anteriores
      token = await issueToken('admin', store);
    }
    await env.writeStore(store);
    return { status: 200, body: { success: true, permissions: store.permissions, ...token } };
  }

  if (method === 'POST' && path === '/api/results/refresh') {
    if (payload.role === 'socio' && Date.now() - (store.lastResultsRefreshAt ?? 0) < 15_000) {
      const pending = dueDrawsWithoutOfficial(store.syndicate).length;
      return { status: 200, body: { success: true, updated: 0, pending, dateKey: madridDateTime().dateKey } };
    }
    try {
      const refreshed = await refreshResultsInStore(store);
      await env.writeStore(refreshed.store);
      return { status: 200, body: { success: true, updated: refreshed.updated, pending: refreshed.pending, dateKey: refreshed.dateKey } };
    } catch (error) {
      return { status: 500, body: { error: error instanceof Error ? error.message : 'No se pudieron recuperar los resultados.' } };
    }
  }

  if (method === 'POST' && path === '/api/syndicate/reset') {
    if (payload.role !== 'admin') {
      return { status: 403, body: { error: 'Esta acción está reservada al administrador.' } };
    }
    store.syndicate = createInitialSyndicateData();
    await env.writeStore(store);
    return { status: 200, body: { success: true, syndicate: store.syndicate } };
  }

  if (method === 'POST' && path === '/api/gemini/extract-ticket') {
    const apiKey = env.geminiApiKey;
    if (!apiKey) {
      return { status: 400, body: { error: 'La clave de Gemini no está configurada (GEMINI_API_KEY).' } };
    }
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
    if (!imageBase64 || imageBase64.length > 22_000_000) {
      return { status: 400, body: { error: 'Imagen del boleto no válida o demasiado grande (máx. ~16 MB).' } };
    }
    const matches = imageBase64.match(/^data:(image\/[a-zA-Z+.-]+);base64,(.+)$/);
    const mimeType = matches?.[1] || 'image/jpeg';
    const data = matches?.[2] || imageBase64;
    try {
      const text = await callGeminiWithFallback(apiKey, env.geminiModel, {
        contents: [{ parts: [{ inline_data: { mime_type: mimeType, data } }, { text: TICKET_PROMPT }] }],
        generationConfig: { responseMimeType: 'application/json' },
      });
      const cleaned = (text || '{}').replace(/```json/gi, '').replace(/```/g, '').trim();
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      let parsed: unknown = {};
      try {
        parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
      } catch {
        // La IA respondió algo que no es JSON: se devuelve vacío para que el
        // usuario rellene las apuestas a mano en lugar de mostrar un error técnico.
        parsed = {};
      }
      return { status: 200, body: { success: true, data: parsed } };
    } catch (error) {
      return { status: 500, body: { error: error instanceof Error ? error.message : 'Error al analizar la foto del boleto con IA.' } };
    }
  }

  return { status: 404, body: { error: 'Ruta no encontrada.' } };
}
