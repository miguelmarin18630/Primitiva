import { useEffect, useState, useCallback } from 'react';
import { showToast } from '../components/ui'; // We'll import the toast function differently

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

    let registration: ServiceWorkerRegistration | null = null;

    const handleControllerChange = () => {
      // A new SW has taken control - reload to get fresh content
      if (!state.refreshing) {
        window.location.reload();
      }
    };

    const checkForUpdate = async () => {
      try {
        registration = await navigator.serviceWorker.ready;

        // Check if there's a waiting SW (new version installed but not active)
        if (registration.waiting) {
          setState({ updateAvailable: true, refreshing: false });
          return;
        }

        // Listen for new SW installations
        registration.addEventListener('updatefound', () => {
          const newWorker = registration?.installing;
          if (!newWorker) return;

          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              // New version installed and waiting
              setState({ updateAvailable: true, refreshing: false });
            }
          });
        });
      } catch (error) {
        console.error('Error checking for SW update:', error);
      }
    };

    // Initial check
    checkForUpdate();

    // Listen for controller changes (SW took over)
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    // Also listen for messages from the SW
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'SW_UPDATED') {
        setState({ updateAvailable: true, refreshing: false });
      }
    };
    navigator.serviceWorker.addEventListener('message', handleMessage);

    // Periodic check (every 30 seconds when tab is visible)
    const interval = setInterval(() => {
      if (!document.hidden) checkForUpdate();
    }, 30000);

    // Check when tab becomes visible
    const handleVisibilityChange = () => {
      if (!document.hidden) checkForUpdate();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      navigator.serviceWorker.removeEventListener('message', handleMessage);
    };
  }, [state.refreshing, showToastFn]);

  return { updateAvailable: state.updateAvailable, refreshing: state.refreshing, applyUpdate, dismissUpdate };
}