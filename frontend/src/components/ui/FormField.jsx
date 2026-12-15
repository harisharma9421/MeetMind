export const inputClassName =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500 transition-all';

export function FormField({ label, hint, optional = false, error, children, className = '' }) {
  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
        {label}
        {optional && <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Optional</span>}
      </span>
      {children}
      {hint && !error && <span className="text-[11px] text-slate-500">{hint}</span>}
      {error && <span className="text-[11px] text-rose-600 font-medium">{error}</span>}
    </label>
  );
}
