import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Button } from '../components/ui/Button';

export function NotFoundPage() {
  return (
    <div className="py-20 text-center max-w-md mx-auto">
      <span className="font-mono-metric text-xs font-bold tracking-widest text-indigo-600">404</span>
      <h1 className="font-headline text-2xl font-bold text-slate-900 mt-2">Page not found</h1>
      <p className="text-xs text-slate-500 mt-2 mb-6">
        That route does not exist in your workspace. Head back to the overview.
      </p>
      <Link to="/">
        <Button>
          Go to overview <ArrowRight size={15} />
        </Button>
      </Link>
    </div>
  );
}
