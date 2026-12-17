import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export interface SidebarNavItem<T extends string = string> {
  id: T;
  label: string;
  icon: React.ReactNode;
}

interface SidebarDrawerProps<T extends string> {
  open: boolean;
  onClose: () => void;
  navItems: Array<SidebarNavItem<T>>;
  activeNav: T;
  onSelectNav: (id: T) => void;
}

export function SidebarDrawer<T extends string>({
  open,
  onClose,
  navItems,
  activeNav,
  onSelectNav,
}: SidebarDrawerProps<T>) {
  const drawerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <div
      aria-hidden={!open}
      className={`fixed inset-0 z-50 flex transition-opacity duration-200 ${
        open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
    >
      {/* Click outside closes sidebar drawer on both desktop & mobile while chart remains visible */}
      <div
        className="fixed inset-0 bg-black/45 lg:bg-black/25 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        ref={drawerRef}
        aria-label="Workspace Navigation"
        className={`relative z-10 w-64 max-w-[82vw] h-full tp-surface border-r tp-border shadow-2xl flex flex-col transform transition-transform duration-200 ease-out ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-4 py-3 border-b tp-border flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider tp-text">
            TradePilot Menu
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="p-1 rounded-lg tp-muted hover:tp-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-2.5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectNav(item.id);
                  onClose();
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer ${
                  active
                    ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30'
                    : 'tp-muted hover:tp-text border border-transparent hover:bg-slate-500/10'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>
    </div>
  );
}
