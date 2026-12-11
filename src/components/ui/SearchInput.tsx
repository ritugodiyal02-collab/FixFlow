import { Search, X } from 'lucide-react';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
}

export function SearchInput({ value, onChange, placeholder, ariaLabel, className = '' }: SearchInputProps) {
  return (
    <div className={`relative flex-1 sm:max-w-xs ${className}`}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 group-focus-within:text-primary-emerald"
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="min-h-[42px] sm:min-h-[38px] w-full rounded-xl border border-border-base bg-white pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-primary-emerald focus:ring-2 focus:ring-emerald-500/10 focus:outline-none transition-all shadow-xs"
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
