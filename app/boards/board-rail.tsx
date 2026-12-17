'use client';

import {useRef, type PointerEvent, type ReactNode} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';

export function BoardRail({label,children}:{label:string;children:ReactNode}){
  const drag = useRef<{x: number; left: number} | null>(null);
  const dragged = useRef(false);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    dragged.current = false;
    if (event.pointerType !== 'mouse' || event.button !== 0 || (event.target as Element).closest('.board-swap-handle, [data-movable]')) return;
    const rail = event.currentTarget;
    if (rail.scrollWidth > rail.clientWidth && event.clientY < rail.getBoundingClientRect().top + rail.clientHeight) {
      drag.current = {x: event.clientX, left: rail.scrollLeft};
    }
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current || event.pointerType !== 'mouse' || event.buttons !== 1) return;
    const dx = event.clientX - drag.current.x;
    if (!dragged.current && Math.abs(dx) < 6) return;
    dragged.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.scrollLeft = drag.current.left - dx;
  }

  return <div className="board-live-rail" role="region" aria-label={label} tabIndex={0}
    onPointerDown={startDrag} onPointerMove={moveDrag}
    onPointerLeave={() => { if (!dragged.current) drag.current = null; }}
    onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
    onClickCapture={event => {
      if (dragged.current && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}
    onKeyDown={event => {
      if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const rail = event.currentTarget;
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        rail.scrollLeft = event.key === 'Home' ? 0 : rail.scrollWidth;
      }
    }}>
    {children}
  </div>;
}

type BoardIdentity={id:string;index:number;name:string};
export function BoardHeading({board,boards,prefix,summary}:{board:BoardIdentity;boards:readonly BoardIdentity[];prefix:string;summary:ReactNode}){
  return (
      <header className="board-live-header">
        <span className="board-live-index" aria-hidden="true">{String(board.index + 1).padStart(2, '0')}</span>
        <div>
          <h2 tabIndex={-1} id={prefix + board.id}>{board.name}</h2>
          <small>{summary}</small>
        </div>
        <div className="board-live-nav">
          {[-1, 1].map(step => {
            const target = boards[board.index + step];
            if (!target) return null;
            const Icon = step < 0 ? ChevronLeft : ChevronRight;
            return <button key={step} type="button" aria-label={'查看' + target.name}
              onClick={() => {
                const heading = document.getElementById(prefix + target.id);
                heading?.closest('section')?.scrollIntoView({block: 'nearest', inline: 'start'});
                heading?.focus({preventScroll: true});
              }}><Icon aria-hidden size={17}/></button>;
          })}
        </div>
      </header>
  );
}
