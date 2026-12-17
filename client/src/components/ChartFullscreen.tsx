import { Maximize2, Minimize2 } from 'lucide-react';

interface ChartFullscreenControlsProps {
  activeFullscreen: boolean;
  onEnterFullscreen: () => void;
  onExitFullscreen: () => void;
}

export function ChartFullscreenControls({
  activeFullscreen,
  onEnterFullscreen,
  onExitFullscreen,
}: ChartFullscreenControlsProps) {
  return (
    <button
      type="button"
      onClick={activeFullscreen ? onExitFullscreen : onEnterFullscreen}
      title={
        activeFullscreen
          ? 'Exit Fullscreen (Esc)'
          : 'Enter True Fullscreen Chart Mode'
      }
      aria-label={activeFullscreen ? 'Exit Chart Fullscreen' : 'Chart Fullscreen'}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
        activeFullscreen
          ? 'border-rose-500/45 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
          : 'tp-border tp-inset tp-muted hover:tp-text hover:border-sky-500/40'
      }`}
    >
      {activeFullscreen ? (
        <>
          <Minimize2 className="w-3.5 h-3.5" />
          <span>Exit Fullscreen</span>
        </>
      ) : (
        <>
          <Maximize2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Fullscreen</span>
        </>
      )}
    </button>
  );
}
