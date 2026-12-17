import { useLayoutEffect, useRef, useState } from 'react';

import { useLiveReactionSender } from '../../../application/live/useLiveSurvey';
import { liveReactions } from '../../../domain/live/liveReactions';

type Props = { sessionId: string; step: number; voterKey: string; reactionKey: string };
const initialIndex = liveReactions.findIndex(item => item.id === 'like');

export function LiveReactionPicker({ sessionId, step, voterKey, reactionKey }: Props) {
  const { send, failed } = useLiveReactionSender(sessionId, step, voterKey, reactionKey);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; start: number } | null>(null);
  const dragged = useRef(false);
  const [index, setIndex] = useState(initialIndex);
  const [pulse, setPulse] = useState(0);

  // Each button occupies one snap point. Native scrolling handles touch and trackpads.
  function select(position: number, focus = false) {
    const rail = track.current;
    const button = rail?.children[position] as HTMLButtonElement | undefined;
    if (!rail || !button) return;
    rail.scrollLeft = position * button.offsetWidth;
    setIndex(position);
    if (focus) button.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    select(initialIndex);
  }, []);

  return (
    <section className="live-reaction-picker" aria-label="Reaksjoner">
      <h2>Reager på storskjermen</h2>
      <div
        ref={track}
        className="live-reaction-track"
        onScroll={({ currentTarget }) => {
          const width = currentTarget.children[0].clientWidth;
          if (width) setIndex(Math.max(0, Math.min(liveReactions.length - 1, Math.round(currentTarget.scrollLeft / width))));
        }}
        onPointerDown={(event) => {
          dragged.current = false;
          if (event.pointerType !== 'mouse' || event.button !== 0) return;
          drag.current = { x: event.clientX, start: event.currentTarget.scrollLeft };
        }}
        onPointerMove={(event) => {
          if (!drag.current || !event.buttons) return;
          const distance = drag.current.x - event.clientX;
          if (Math.abs(distance) < 5 && !dragged.current) return;
          dragged.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.style.scrollSnapType = 'none';
          event.currentTarget.scrollLeft = drag.current.start + distance;
        }}
        onLostPointerCapture={event => {
          drag.current = null;
          event.currentTarget.style.scrollSnapType = '';
        }}
        onPointerUp={() => { drag.current = null; }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          select(index + (event.key === 'ArrowRight' ? 1 : -1), true);
        }}
      >
        {liveReactions.map(({ id, emoji, label }, position) => (
          <button
            key={id}
            type="button"
            tabIndex={position === index ? 0 : -1}
            aria-label={position === index ? 'Send reaksjon: ' + label : 'Velg ' + label}
            aria-current={position === index ? 'true' : undefined}
            onClick={(event) => {
              if (dragged.current && event.detail) return;
              if (position !== index) {
                select(position);
              } else {
                setPulse(n => n + 1);
                send(id);
              }
            }}
          >
            <span aria-hidden="true" key={position === index ? pulse : 0}>{emoji}</span>
          </button>
        ))}
      </div>
      <p>Sveip for å velge. Trykk i midten så mange ganger du vil.</p>
      {failed ? <p role="status">Reaksjonen kom ikke frem. Prøv igjen.</p> : null}
    </section>
  );
}
