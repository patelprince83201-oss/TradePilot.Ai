import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'xs' | 'sm' | 'md';
}

const BUTTON_VARIANTS: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary:
    'bg-gradient-to-r from-sky-500 to-emerald-500 hover:from-sky-400 hover:to-emerald-400 text-slate-950 font-semibold border border-transparent shadow-sm',
  secondary:
    'tp-inset tp-text border tp-border hover:border-sky-500/45 hover:bg-slate-500/10',
  ghost:
    'bg-transparent tp-muted border border-transparent hover:tp-text hover:bg-slate-500/10',
  danger:
    'border border-rose-500/35 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20',
  success:
    'border border-emerald-500/40 bg-emerald-500/12 text-emerald-400 hover:bg-emerald-500/22',
};

const BUTTON_SIZES: Record<NonNullable<ButtonProps['size']>, string> = {
  xs: 'h-7 px-2 text-[11px] rounded-md gap-1',
  sm: 'h-8 px-2.5 text-xs rounded-lg gap-1.5',
  md: 'h-9 px-3.5 text-xs rounded-xl gap-2',
};

export function Button({
  variant = 'secondary',
  size = 'sm',
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`tp-press inline-flex items-center justify-center font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  size?: 'xs' | 'sm' | 'md';
}

const ICON_BUTTON_SIZES: Record<NonNullable<IconButtonProps['size']>, string> = {
  xs: 'h-7 w-7 rounded-md',
  sm: 'h-8 w-8 rounded-lg',
  md: 'h-9 w-9 rounded-xl',
};

export function IconButton({
  active = false,
  size = 'sm',
  className = '',
  children,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={`tp-press inline-flex items-center justify-center border cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
        active
          ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
          : 'tp-border tp-inset tp-muted hover:tp-text hover:border-sky-500/40'
      } ${ICON_BUTTON_SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  onClear?: () => void;
  containerClassName?: string;
}

export function SearchInput({
  value,
  onClear,
  containerClassName = '',
  className = '',
  ...rest
}: SearchInputProps) {
  const hasValue = Boolean(value && String(value).length > 0);
  return (
    <div className={`relative ${containerClassName}`}>
      <Search className="w-3.5 h-3.5 tp-dim absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        className={`w-full h-8 pl-8 pr-7 rounded-lg border tp-border tp-inset tp-text text-xs placeholder:tp-dim focus:outline-none focus:border-sky-500 transition-colors ${className}`}
        {...rest}
      />
      {hasValue && onClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded tp-dim hover:tp-text cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export function TradingCard({
  children,
  className = '',
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border tp-border tp-surface ${padded ? 'p-3.5' : ''} ${className}`}
    >
      {children}
    </div>
  );
}

export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  className = '',
}: {
  items: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div
      className={`inline-flex items-center gap-1 rounded-lg border tp-border tp-inset p-0.5 ${className}`}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            className={`tp-press h-7 px-2.5 rounded-md text-[11px] font-medium cursor-pointer transition-all ${
              active
                ? 'bg-sky-500/18 text-sky-400 border border-sky-500/35 shadow-xs'
                : 'tp-muted hover:tp-text border border-transparent'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function PriceDisplay({
  price,
  formatted,
  className = '',
}: {
  price: number | null | undefined;
  formatted: string;
  className?: string;
}) {
  const prevRef = useRef<number | null>(null);
  const [flashClass, setFlashClass] = useState('');

  useEffect(() => {
    if (price === null || price === undefined || !Number.isFinite(price)) {
      prevRef.current = null;
      return;
    }
    const prev = prevRef.current;
    prevRef.current = price;
    if (prev !== null && price !== prev) {
      setFlashClass(price > prev ? 'tp-price-flash-up' : 'tp-price-flash-down');
      const timer = setTimeout(() => setFlashClass(''), 660);
      return () => clearTimeout(timer);
    }
  }, [price]);

  return <span className={`font-mono tabular-nums ${flashClass} ${className}`}>{formatted}</span>;
}

export function LoadingSkeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <div className={`rounded tp-skeleton-shimmer ${className}`} aria-hidden="true" />;
}
