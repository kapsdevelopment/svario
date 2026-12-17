import { useEffect, useRef } from 'react';

import { reactionBurst, type ReactionCounts } from '../../../domain/live/liveReactions';

type Particle = {
  image: HTMLCanvasElement;
  start: number;
  duration: number;
  lane: number;
  sway: number;
  size: number;
};

// Rasterize each glyph once. Hundreds of taps can share the same image without
// needing a DOM element, React update or animation timer for every participant.
function emojiImage(emoji: string) {
  const image = document.createElement('canvas');
  image.width = image.height = 112;
  const context = image.getContext('2d')!;
  context.font = '84px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(emoji, 56, 56);
  return image;
}

function createStream(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  const images = new Map<string, HTMLCanvasElement>();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const particles: Particle[] = [];
  let frame: number | null = null;

  function draw(now: number) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const ratio = Math.min(window.devicePixelRatio, 2);
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      context.imageSmoothingQuality = 'medium';
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    let active = 0;
    for (const particle of particles) {
      const age = (now - particle.start) / particle.duration;
      if (age >= 1) continue;
      particles[active++] = particle;
      if (age < 0) continue;

      const size = Math.min(width, particle.size);
      const still = reducedMotion.matches;
      const drift = still ? 0 : Math.sin(age * Math.PI * 3) * particle.sway;
      const x = (width - size) * (particle.lane + drift);
      const y = still ? height - size : height - (height + size) * age;
      context.globalAlpha = Math.min(1, (1 - age) * 4);
      context.drawImage(particle.image, x, y, size, size);
    }
    particles.length = active;
    frame = active ? requestAnimationFrame(draw) : null;
  }

  function add(burst: ReturnType<typeof reactionBurst>) {
    const now = performance.now();
    const total = burst.reduce((sum, item) => sum + item.count, 0);
    if (!total) return;
    // A larger burst gets smaller glyphs and a short, shared launch window.
    // Never make the last tap wait in a queue behind the entire room.
    const area = canvas.clientWidth * canvas.clientHeight;
    const size = Math.max(20, Math.min(54, Math.sqrt(area / (particles.length + total))));
    const spread = Math.min(750, (total - 1) * 65);
    for (const { emoji, count } of burst) {
      const image = images.get(emoji) ?? emojiImage(emoji);
      images.set(emoji, image);
      for (let i = 0; i < count; i++) {
        particles.push({
          image,
          start: now + Math.random() * spread,
          duration: reducedMotion.matches ? 950 : 2300 + Math.random() * 900,
          lane: 0.07 + Math.random() * 0.86,
          sway: (Math.random() - 0.5) * 0.14,
          size: size * (0.8 + Math.random() * 0.4),
        });
      }
    }
    if (frame === null) frame = requestAnimationFrame(draw);
  }

  function clear() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    particles.length = 0;
    context.clearRect(0, 0, canvas.width, canvas.height);
  }

  return { add, clear };
}

export function LiveReactionStream({ counts }: { counts: ReactionCounts }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<ReturnType<typeof createStream> | null>(null);
  const previous = useRef<ReactionCounts | null>(null);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    stream.current = createStream(element, context);
    function reset() {
      previous.current = null;
      stream.current?.clear();
    }
    document.addEventListener('visibilitychange', reset);
    return () => {
      document.removeEventListener('visibilitychange', reset);
      reset();
      stream.current = null;
    };
  }, []);

  useEffect(() => {
    // Start from the current totals on entry, slide change or return to the tab.
    if (document.hidden) return;
    if (previous.current) stream.current?.add(reactionBurst(previous.current, counts));
    previous.current = counts;
  }, [counts]);

  return <canvas ref={canvas} className="live-reaction-stream" aria-hidden="true" />;
}
