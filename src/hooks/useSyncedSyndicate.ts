import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, AuthError, type Auth } from '../lib/api';
import { normalizeSyndicate } from '../lib/finance';
import { createInitialSyndicateData, type SyndicateData } from '../data/initialSyndicateData';

const LEGACY_STORAGE_KEY = 'penya_teme_parki_state_v3';
const STORAGE_KEY = 'penya_teme_parki_state_v4';
const INITIAL_FETCH_TIMEOUT_MS = 4000;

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

  /** Aplica el cambio de forma optimista y lo envía en orden, sin closures obsoletos. */
  const commit = useCallback(
    async (updater: Updater, scope: Scope = 'all'): Promise<boolean> => {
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
          const response = await apiFetch(
            '/api/syndicate',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ syndicate: next, scope }),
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
    [getAuth, markSynced, onAuthError],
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

  return { syndicate, permissions, isSyncing, hasSyncedFromServer, lastSyncTime, serverError, commit, updatePermissions, refresh };
}
