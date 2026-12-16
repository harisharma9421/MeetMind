import { Check, Circle } from 'lucide-react';

function evaluatePassword(password) {
  const value = String(password || '');
  const checks = [
    { key: 'length', label: '8+ characters', met: value.length >= 8 },
    { key: 'case', label: 'Upper & lowercase', met: /[a-z]/.test(value) && /[A-Z]/.test(value) },
    { key: 'number', label: 'At least 1 number', met: /\d/.test(value) },
    { key: 'special', label: 'Special character', met: /[^A-Za-z0-9]/.test(value) },
  ];

  const metCount = checks.filter((c) => c.met).length;
  let score = metCount;
  if (value.length >= 12 && metCount >= 3) score = 4;
  if (value.length > 0 && value.length < 8) score = Math.min(score, 1);

  const levels = [
    { label: 'Too short', color: 'bg-slate-200', text: 'text-slate-500' },
    { label: 'Weak', color: 'bg-rose-500', text: 'text-rose-600' },
    { label: 'Fair', color: 'bg-amber-500', text: 'text-amber-600' },
    { label: 'Good', color: 'bg-blue-600', text: 'text-blue-600' },
    { label: 'Strong', color: 'bg-emerald-600', text: 'text-emerald-700' },
  ];

  return { checks, score, active: value.length > 0, meta: levels[score] || levels[0] };
}

export function PasswordStrength({ password }) {
  const { checks, score, active, meta } = evaluatePassword(password);

  return (
    <div className="mt-2.5 space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="grid grid-cols-4 gap-1.5 flex-1">
          {[1, 2, 3, 4].map((step) => (
            <span
              key={step}
              className={`h-1.5 rounded-full transition-colors ${
                active && score >= step ? meta.color : 'bg-slate-200'
              }`}
            />
          ))}
        </div>
        <span className={`text-[11px] font-bold ${active ? meta.text : 'text-slate-400'}`}>
          {active ? meta.label : 'Strength'}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-x-2 gap-y-1">
        {checks.map((c) => (
          <div
            key={c.key}
            className={`flex items-center gap-1.5 text-[11px] ${
              c.met ? 'text-emerald-700 font-medium' : 'text-slate-500'
            }`}
          >
            {c.met ? (
              <Check size={12} className="text-emerald-600 shrink-0" />
            ) : (
              <Circle size={10} className="text-slate-300 shrink-0" />
            )}
            <span>{c.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
