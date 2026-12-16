import { useState } from 'react';

export function HoverGrid({
  as: Component = 'div',
  className = '',
  dark = false,
  id,
  children,
}) {
  const [pos, setPos] = useState({ x: '50%', y: '40%' });

  function handleMouseMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    setPos({
      x: `${Math.round(e.clientX - rect.left)}px`,
      y: `${Math.round(e.clientY - rect.top)}px`,
    });
  }

  return (
    <Component
      id={id}
      onMouseMove={handleMouseMove}
      style={{
        '--gx': pos.x,
        '--gy': pos.y,
        '--grid-line-color': dark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.075)',
      }}
      className={`hover-grid-surface ${className}`}
    >
      <div aria-hidden="true" className="hover-grid-overlay" />
      {children}
    </Component>
  );
}
