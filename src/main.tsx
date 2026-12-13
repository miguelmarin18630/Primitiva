import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const RELOAD_FOR_BUILD_KEY = 'primitiva:reload-for-build';

/**
 * Compara el build cargado con el que publica el servidor. Si hay un despliegue
 * nuevo, recarga la página para que la PWA abierta pase a la última versión.
 */
async function checkForNewBuild(): Promise<void> {
  try {
    const response = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) return;
    const data = (await response.json()) as { build?: string };
    const build = data?.build;
    if (!build) return;
    if (build === __BUILD_TIME__) {
      sessionStorage.removeItem(RELOAD_FOR_BUILD_KEY);
      return;
    }
    // Evita un bucle si el servidor sirviera una versión incoherente.
    if (sessionStorage.getItem(RELOAD_FOR_BUILD_KEY) === build) return;
    sessionStorage.setItem(RELOAD_FOR_BUILD_KEY, build);
    window.location.reload();
  } catch {
    // Sin conexión o respuesta inválida: se reintenta en la siguiente comprobación.
  }
}

if (import.meta.env.PROD) {
  window.addEventListener('load', () => void checkForNewBuild());
  window.setInterval(() => {
    if (!document.hidden) void checkForNewBuild();
  }, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForNewBuild();
  });
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        void registration.update();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            void registration.update();
          }
        });
      })
      .catch(() => undefined);
  });
}

createRoot(document.getElementById('root')!).render(<App />);
