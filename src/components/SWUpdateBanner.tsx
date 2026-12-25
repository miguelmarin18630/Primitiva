import { RefreshCw, X } from 'lucide-react';

interface SWUpdateBannerProps {
  updateAvailable: boolean;
  refreshing: boolean;
  onApply: () => void;
  onDismiss: () => void;
}

export function SWUpdateBanner({ updateAvailable, refreshing, onApply, onDismiss }: SWUpdateBannerProps) {
  if (!updateAvailable) return null;

  return (
    <div
      className="fixed bottom-4 left-4 right-4 sm:bottom-6 sm:left-auto sm:right-6 z-50 animate-toast pointer-events-none"
      role="status"
      aria-live="polite"
    >
      <div className="pointer-events-auto flex items-center gap-3 p-4 rounded-2xl border border-amber-500/40 bg-amber-950/95 backdrop-blur-md text-amber-100 shadow-2xl max-w-sm">
        <RefreshCw className={`w-5 h-5 text-amber-400 shrink-0 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
        <div className="flex-1 min-w-0 text-sm leading-relaxed">
          <div className="font-semibold text-white">Nueva versión disponible</div>
          <div className="text-xs text-amber-300 mt-0.5">La app se ha actualizado. Pulsa para recargar con la última versión.</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onDismiss}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 text-amber-300 hover:text-white hover:bg-amber-500/20 rounded-xl transition-colors"
            aria-label="Descartar actualización"
            disabled={refreshing}
          >
            <X className="w-4 h-4" />
          </button>
          <button
            onClick={onApply}
            className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors disabled:opacity-60"
            disabled={refreshing}
          >
            {refreshing ? 'Actualizando...' : 'Actualizar ahora'}
          </button>
        </div>
      </div>
    </div>
  );
}