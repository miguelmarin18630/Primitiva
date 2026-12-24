import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, AuthError, type Auth } from '../lib/api';
import { normalizeSyndicate } from '../lib/finance';
import { createInitialSyndicateData, type DrawRecord, type SyndicateData } from '../data/initialSyndicateData';

const LEGACY_STORAGE_KEY = 'penya_teme_parki_state_v3';
const STORAGE_KEY = 'penya_teme_parki_state_v4';
const INITIAL_FETCH_TIMEOUT_MS = 15_000;
const ADD_DRAW_TIMEOUT_MS = 30_000;

/** Elimina fotos inline base64 sólo en la copia de respaldo localStorage para no exceder la cuota (~5 MB). */
function stripInlineImagesForCache(data: SyndicateData): SyndicateData {
  return {
    ...data,
    draws: data.draws.map((draw) =>
      draw.ticketImage?.startsWith('data:') ? { ...draw, ticketImage: undefined } : draw,
    ),
  };
}

export interface Permissions {
  sociosCanAddBets: boolean;
}

export interface CommitOptions {
  deletedDrawIds?: string[];
  replaceAll?: boolean;
}

export interface AddDrawResult {
  ok: boolean;
  draw?: DrawRecord;
  duplicate?: boolean;
  error?: string;
}

/** 'draws' permite a un socio enviar apuestas/boletos; 'all' exige administrador. */
type Scope = 'all' | 'draws';
type Updater = (prev: SyndicateData) => SyndicateData;

interface Options {
  getAuth: () => Auth | null;
  onAuthError: () => void;
}

/**
 * Estado central de la peña: una sola fuente de verdad, escrituras en cola y
 * sondeo que nunca sobrescribe cambios locales pendientes de guardar.
 */
export function useSyncedSyndicate({ getAuth, onAuthError }: Options) {
  const [syndicate, setSyndicate] = useState<SyndicateData>(() => {
    try {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? normalizeSyndicate(JSON.parse(saved)) : createInitialSyndicateData();
    } catch {
      return createInitialSyndicateData();
    }
  });
  const [permissions, setPermissions] = useState<Permissions>({ sociosCanAddBets: true });
  const [isSyncing, setIsSyncing] = useState(false);
  const [hasSyncedFromServer, setHasSyncedFromServer] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState('');
  const [serverError, setServerError] = useState(false);

  const stateRef = useRef(syndicate);
  const pendingRef = useRef(0);
  const dirtyRef = useRef(false);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!hasSyncedFromServer && !dirtyRef.current) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stripInlineImagesForCache(syndicate)));
    } catch {
      // Almacenamiento lleno o bloqueado: el servidor sigue siendo la fuente de verdad.
    }
  }, [syndicate, hasSyncedFromServer]);

  const markSynced = useCallback(() => {
    if (!mountedRef.current) return;
    setLastSyncTime(new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }));
  }, []);

  const refresh = useCallback(async () => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), INITIAL_FETCH_TIMEOUT_MS);
    try {
      const response = await apiFetch('/api/syndicate', { signal: controller.signal });
      const data = await response.json();
      if (data.permissions && typeof data.permissions.sociosCanAddBets === 'boolean') {
        setPermissions({ sociosCanAddBets: data.permissions.sociosCanAddBets });
      }
      if (data.syndicate && pendingRef.current === 0 && !dirtyRef.current) {
        const normalized = normalizeSyndicate(data.syndicate);
        stateRef.current = normalized;
        setSyndicate(normalized);
        markSynced();
      }
      if (mountedRef.current) {
        setServerError(false);
        setHasSyncedFromServer(true);
      }
    } catch {
      if (mountedRef.current) {
        setServerError(true);
      }
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, [markSynced]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 6000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  /** Sube un único boleto (~150 KB) al servidor y confirma la persistencia antes de cerrar el modal. */
  const addDraw = useCallback(
    async (draw: DrawRecord): Promise<AddDrawResult> => {
      const auth = getAuth();
      if (!auth) {
        return { ok: false, error: 'No se pudo iniciar la sesión. Vuelve a intentarlo.' };
      }

      pendingRef.current += 1;
      if (mountedRef.current) setIsSyncing(true);

      const postOnce = async () => {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), ADD_DRAW_TIMEOUT_MS);
        try {
          const response = await apiFetch(
            '/api/draws',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ draw }),
              signal: controller.signal,
            },
            auth,
          );
          return await response.json().catch(() => null);
        } finally {
          window.clearTimeout(timeoutId);
        }
      };

      const task = async (): Promise<AddDrawResult> => {
        try {
          let data: any = null;
          try {
            data = await postOnce();
          } catch (error) {
            const isTransientNetwork =
              error instanceof TypeError ||
              (error instanceof DOMException && error.name === 'AbortError');
            if (!isTransientNetwork) throw error;
            data = await postOnce();
          }

          if (!data?.success || !data?.draw) {
            return { ok: false, error: data?.error || 'El servidor no confirmó el guardado del boleto.' };
          }

          const { hasTicketImage, ...rawSaved } = data.draw;
          const savedDraw: DrawRecord = {
            ...rawSaved,
            ticketImage: rawSaved.ticketImage || (hasTicketImage ? draw.ticketImage : undefined),
          };

          if (data.duplicate === true) {
            void refresh();
            if (mountedRef.current) setServerError(false);
            markSynced();
            return { ok: true, duplicate: true, draw: savedDraw };
          }

          const current = stateRef.current;
          const exists = current.draws.some((item) => item.id === savedDraw.id);
          const nextDraws = exists
            ? current.draws.map((item) => (item.id === savedDraw.id ? savedDraw : item))
            : [...current.draws, savedDraw];
          const normalized = normalizeSyndicate({ ...current, draws: nextDraws });
          stateRef.current = normalized;
          if (mountedRef.current) {
            setSyndicate(normalized);
            setServerError(false);
          }
          markSynced();
          return { ok: true, duplicate: false, draw: savedDraw };
        } catch (error) {
          if (error instanceof AuthError) {
            onAuthError();
            return { ok: false, error: error.message };
          }
          const isTimeout = error instanceof DOMException && error.name === 'AbortError';
          if (mountedRef.current) setServerError(true);
          return {
            ok: false,
            error: isTimeout
              ? 'La subida tardó demasiado. Comprueba tu conexión y vuelve a guardar.'
              : error instanceof Error
                ? error.message
                : 'No se pudo guardar el boleto en el servidor.',
          };
        } finally {
          pendingRef.current -= 1;
          if (mountedRef.current && pendingRef.current === 0) setIsSyncing(false);
        }
      };

      const result = queueRef.current.then(task, task);
      queueRef.current = result.then(() => undefined, () => undefined);
      return result;
    },
    [getAuth, markSynced, onAuthError, refresh],
  );

  /** Aplica el cambio de forma optimista y lo envía en orden, sin closures obsoletos. */
  const commit = useCallback(
    async (updater: Updater, scope: Scope = 'all', options?: CommitOptions): Promise<boolean> => {
      const auth = getAuth();
      if (!auth || (scope === 'all' && auth.role !== 'admin')) return false;

      const next = updater(stateRef.current);
      stateRef.current = next;
      setSyndicate(next);
      dirtyRef.current = true;
      pendingRef.current += 1;
      if (mountedRef.current) setIsSyncing(true);

      const task = async (): Promise<boolean> => {
        try {
          const payload: Record<string, unknown> = { syndicate: next, scope };
          if (options?.deletedDrawIds?.length) payload.deletedDrawIds = options.deletedDrawIds;
          if (options?.replaceAll) payload.replaceAll = true;
          const response = await apiFetch(
            '/api/syndicate',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            },
            auth,
          );
          const data = await response.json().catch(() => null);
          // Sólo se considera limpio cuando no queden más escrituras en cola.
          dirtyRef.current = pendingRef.current > 1;
          if (!dirtyRef.current && data?.syndicate && mountedRef.current) {
            const normalized = normalizeSyndicate(data.syndicate);
            stateRef.current = normalized;
            setSyndicate(normalized);
          }
          if (mountedRef.current) setServerError(false);
          markSynced();
          return true;
        } catch (error) {
          const isLastPending = pendingRef.current <= 1;
          dirtyRef.current = !isLastPending;
          if (mountedRef.current) setServerError(true);
          if (error instanceof AuthError) onAuthError();
          if (isLastPending) void refresh();
          return false;
        } finally {
          pendingRef.current -= 1;
          if (mountedRef.current && pendingRef.current === 0) setIsSyncing(false);
        }
      };

      const result = queueRef.current.then(task, task);
      queueRef.current = result.then(() => undefined, () => undefined);
      return result;
    },
    [getAuth, markSynced, onAuthError, refresh],
  );

  const updatePermissions = useCallback(
    async (patch: Partial<Permissions>): Promise<boolean> => {
      const auth = getAuth();
      if (!auth || auth.role !== 'admin') return false;
      try {
        const response = await apiFetch(
          '/api/permissions',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) },
          auth,
        );
        const data = await response.json();
        if (data.permissions) setPermissions({ sociosCanAddBets: Boolean(data.permissions.sociosCanAddBets) });
        return true;
      } catch (error) {
        if (error instanceof AuthError) onAuthError();
        return false;
      }
    },
    [getAuth, onAuthError],
  );

  return { syndicate, permissions, isSyncing, hasSyncedFromServer, lastSyncTime, serverError, addDraw, commit, updatePermissions, refresh };
}
