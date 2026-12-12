import { Maximize, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const demoUrl = '/videos/svario-liveokt.mp4';
const mobile = '(max-width: 840px), (pointer: coarse)';
const actionLabels = {
  ready: 'Se liveøkt i praksis',
  playing: 'Sett på pause',
  paused: 'Fortsett',
  ended: 'Spill av igjen',
};

export function LiveSessionDemo({ autoPlayWhenVisible = false }: { autoPlayWhenVisible?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const started = useRef(false);
  const [status, setStatus] = useState<keyof typeof actionLabels | 'failed'>('ready');

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const updateControls = () => {
      video.controls = document.fullscreenElement === video;
    };

    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(
      ([entry]) => {
        if (entry.intersectionRatio < 0.15 && !document.fullscreenElement && video.playsInline) {
          video.pause();
        }
        if (
          !autoPlayWhenVisible || started.current || entry.intersectionRatio < 0.55 || document.hidden ||
          window.matchMedia(mobile).matches ||
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ) return;

        started.current = true;
        // Autoplay can be blocked. The play button remains available.
        void video.play().catch(() => {});
      },
      { threshold: [0.15, 0.55] },
    );

    observer?.observe(video);
    document.addEventListener('fullscreenchange', updateControls);
    return () => {
      observer?.disconnect();
      document.removeEventListener('fullscreenchange', updateControls);
    };
  }, [autoPlayWhenVisible]);

  function play(fullscreen: boolean) {
    const video = videoRef.current;
    if (!video) return;
    started.current = true;

    if (fullscreen) {
      if (video.requestFullscreen && document.fullscreenEnabled) {
        void video.requestFullscreen().catch(() => { video.controls = true; });
      } else {
        // Let iPhone Safari use its native full-screen player.
        video.playsInline = false;
        video.controls = true;
      }
    }

    void video.play().catch((error) => {
      if (error.name !== 'AbortError') video.controls = true;
    });
  }

  function toggle() {
    if (status === 'playing') videoRef.current?.pause();
    else play(window.matchMedia(mobile).matches);
  }

  const Icon = status === 'playing' ? Pause : Play;
  return (
    <figure className="live-session-demo">
      <video
        ref={videoRef}
        aria-label="To deltakere svarer på mobilen. Storskjermen viser svarfordelingen og gjennomsnittet."
        muted
        playsInline
        poster="/videos/svario-liveokt-poster.webp"
        preload="none"
        src={demoUrl}
        onClick={() => { if (!videoRef.current?.controls) toggle(); }}
        onPlay={() => setStatus('playing')}
        onPause={() => setStatus((current) => current === 'playing' ? 'paused' : current)}
        onEnded={(event) => {
          setStatus('ended');
          if (!document.fullscreenElement) event.currentTarget.load();
        }}
        onError={() => setStatus('failed')}
      />
      <figcaption>
        {status === 'failed' ? (
          <a className="button button--secondary" href={demoUrl}>Åpne videoen direkte</a>
        ) : (
          <>
            <button type="button" className="button button--secondary" onClick={toggle}>
              <Icon size={18} aria-hidden="true" />
              {actionLabels[status]}
              <span>25 sek</span>
            </button>
            <button type="button" className="button live-session-demo__expand" onClick={() => play(true)}>
              <Maximize size={18} aria-hidden="true" />
              Fullskjerm
            </button>
          </>
        )}
      </figcaption>
    </figure>
  );
}
