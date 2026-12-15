export function Card({ className = '', children, ...props }) {
  return (
    <section
      className={`bg-white border border-slate-200/90 rounded-xl shadow-xs ${className}`}
      {...props}
    >
      {children}
    </section>
  );
}

export function CardHeader({ title, subtitle, action, className = '' }) {
  return (
    <div className={`px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <h2 className="text-sm font-bold text-slate-900 truncate">{title}</h2>
        {subtitle && <p className="text-xs text-slate-500 mt-0.5 truncate">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, action }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
      <div className="min-w-0">
        {eyebrow && (
          <span className="block text-[11px] font-bold uppercase tracking-wider text-indigo-600 mb-1">
            {eyebrow}
          </span>
        )}
        <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900 leading-tight">
          {title}
        </h1>
        {description && <p className="text-sm text-slate-500 mt-1 max-w-2xl">{description}</p>}
      </div>
      {action && <div className="flex items-center gap-2.5 shrink-0 flex-wrap">{action}</div>}
    </div>
  );
}
