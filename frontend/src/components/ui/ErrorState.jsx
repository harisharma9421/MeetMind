import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export function ErrorState({ error, onRetry, className = '' }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className={`flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 mb-4 ${className}`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <AlertCircle size={16} className="text-rose-600 shrink-0" />
        <span className="font-medium break-words">{error}</span>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RefreshCw size={13} /> Retry
        </Button>
      )}
    </div>
  );
}
