import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const components = {
  h1: ({ children }) => (
    <h1 className="text-sm font-bold text-slate-900 mt-3 first:mt-0 mb-1.5">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-[13px] font-bold text-slate-900 mt-3 first:mt-0 mb-1.5">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-xs font-bold text-slate-900 mt-2.5 first:mt-0 mb-1">{children}</h3>
  ),
  p: ({ children }) => (
    <p className="text-xs leading-relaxed text-slate-800 mb-2 last:mb-0">{children}</p>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-slate-950">{children}</strong>
  ),
  em: ({ children }) => (
    <em className="italic text-slate-700">{children}</em>
  ),
  ul: ({ children }) => (
    <ul className="list-disc pl-4 space-y-1 mb-2.5 last:mb-0 text-xs text-slate-800">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal pl-4 space-y-1.5 mb-2.5 last:mb-0 text-xs text-slate-800">{children}</ol>
  ),
  li: ({ children }) => (
    <li className="leading-relaxed pl-0.5">{children}</li>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-indigo-300 pl-3 py-0.5 my-2 text-xs text-slate-600 italic bg-indigo-50/40 rounded-r">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-slate-200" />,
  code: ({ inline, children }) =>
    inline ? (
      <code className="px-1 py-0.5 rounded bg-slate-200/70 text-slate-900 font-mono text-[11px]">
        {children}
      </code>
    ) : (
      <pre className="my-2 p-2.5 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
        <code>{children}</code>
      </pre>
    ),
  table: ({ children }) => (
    <div className="my-2.5 overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="min-w-full divide-y divide-slate-200 text-[11px] text-left">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-slate-50 text-slate-700 font-semibold">{children}</thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-slate-100 text-slate-700">{children}</tbody>
  ),
  tr: ({ children }) => <tr className="hover:bg-slate-50/70">{children}</tr>,
  th: ({ children }) => <th className="px-2.5 py-1.5 font-semibold whitespace-nowrap">{children}</th>,
  td: ({ children }) => <td className="px-2.5 py-1.5 align-top">{children}</td>,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="text-indigo-600 underline hover:text-indigo-700"
    >
      {children}
    </a>
  ),
};

export function MarkdownMessage({ content }) {
  return (
    <div className="min-w-0 break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {String(content || '')}
      </ReactMarkdown>
    </div>
  );
}
