import { useEffect, useState, useCallback } from 'react';

interface SWUpdateState {
  updateAvailable: boolean;
  refreshing: boolean;
}

export function useServiceWorkerUpdate(showToastFn: (type: 'success' | 'error' | 'info', message: string, title?: string) => void) {
  const [state, setState] = useState<SWUpdateState>({ updateAvailable: false, refreshing: false });

  const applyUpdate = useCallback(async () => {
    if (!navigator.serviceWorker.controller) return;
    setState(prev => ({ ...prev, refreshing: true }));
    try {
      // Tell the waiting SW to skip waiting and become active
      navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
      // Reload the page to pick up the new SW
      window.location.reload();
    } catch (error) {
      console.error('Error applying SW update:', error);
      showToastFn('error', 'No se pudo actualizar. Recarga la página manualmente.', 'Error');
      setState(prev => ({ ...prev, refreshing: false }));
    }
  }, [showToastFn]);

  const dismissUpdate = useCallback(() => {
    setState(prev => ({ ...prev, updateAvailable: false }));
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    let cancelled = false;
    let registration: ServiceWorkerRegistration | null = null;

    const showUpdate = () => {
      setState((prev) => (prev.updateAvailable ? prev : { updateAvailable: true, refreshing: false }));
    };

    const watchWorker = (reg: ServiceWorkerRegistration) => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdate();
        }
      });
    };

    const init = async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        if (cancelled) return;
        registration = reg;
        if (reg.waiting) showUpdate();
        reg.addEventListener('updatefound', () => watchWorker(reg));
        // Fuerza una comprobación al arrancar (las PWAs abiertas no navegan).
        void reg.update();
      } catch (error) {
        console.error('Error checking for SW update:', error);
      }
    };
    void init();

    // Mensajes del propio service worker.
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'SW_UPDATED') showUpdate();
    };
    navigator.serviceWorker.addEventListener('message', handleMessage);

    // Comprueba si hay SW nuevo cada minuto y al volver a la pestaña.
    const checkForUpdate = () => {
      if (document.hidden) return;
      if (registration?.waiting) showUpdate();
      void registration?.update();
    };
    const interval = window.setInterval(checkForUpdate, 60_000);
    document.addEventListener('visibilitychange', checkForUpdate);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', checkForUpdate);
      navigator.serviceWorker.removeEventListener('message', handleMessage);
    };
  }, []);

  return { updateAvailable: state.updateAvailable, refreshing: state.refreshing, applyUpdate, dismissUpdate };
}