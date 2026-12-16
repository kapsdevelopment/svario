import { ArrowRight, BarChart3, ClipboardList, Presentation, Users } from 'lucide-react';
import type { SyntheticEvent } from 'react';
import { Link } from 'react-router-dom';

import { routes } from '../../../app/routes';
import { BrandingDemo, brandingDemoPath } from '../shared/BrandingDemo';
import { LiveSessionDemo } from '../shared/LiveSessionDemo';
import { WebsiteFooter } from '../shared/WebsiteFooter';

const demoVideos = [
  {
    icon: ClipboardList,
    eyebrow: 'Opprett skjema',
    title: 'Lag en spørreundersøkelse',
    text: 'En rolig gjennomgang av hvordan et skjema bygges opp, publiseres og gjøres klart for innsamling.',
    src: '/videos/svario-lag-sporreskjema.mov',
    poster: '/videos/svario-lag-sporreskjema-poster.png',
  },
  {
    icon: Users,
    eyebrow: 'Respondentflyt',
    title: 'Slik oppleves skjemaet for den som svarer',
    text: 'Respondenten møter en enkel og nøytral utfylling som fungerer fint på både mobil og desktop.',
    src: '/videos/svario-respondentflyt.mov',
    poster: '/videos/svario-respondentflyt-poster.png',
  },
  {
    icon: BarChart3,
    eyebrow: 'Live resultater',
    title: 'Følg svarene mens de kommer inn',
    text: 'Se hvordan resultatvisningen oppdateres fortløpende med grafer, fordelinger og ordsky når nye besvarelser registreres.',
    src: '/videos/svario-live-respons.mov',
    poster: '/videos/svario-live-respons-poster.png',
  },
] as const;

function pauseOtherVideos(event: SyntheticEvent<HTMLElement>) {
  event.currentTarget.querySelectorAll('video').forEach((video) => {
    if (video !== event.target && !video.paused) video.pause();
  });
}

export function DemoPage() {
  return (
    <main className="demo-page" onPlayCapture={pauseOtherVideos}>
      <header className="marketing-topbar">
        <Link className="security-brand" to={routes.home}>
          <span className="brand__mark">S</span>
          <span>
            <strong>Svario</strong>
            <small>Se Svario i bruk</small>
          </span>
        </Link>
        <nav className="marketing-topbar__nav" aria-label="Demoside">
          <Link to={routes.home}>Forside</Link>
          <Link to={routes.about}>Om Svario</Link>
          <Link to={routes.trust}>Sikkerhet og personvern</Link>
          <Link to={routes.privacy}>Personvern</Link>
          <Link className="button button--secondary" to={routes.login}>
            Logg inn
          </Link>
        </nav>
      </header>

      <section className="demo-hero" aria-labelledby="demo-title">
        <div>
          <p className="eyebrow">Produktdemo</p>
          <h1 id="demo-title">Se Svario i bruk</h1>
          <p>
            Fire filmer viser hvordan du holder en liveøkt, lager et skjema,
            samler inn svar og leser resultatene. Du kan også{' '}
            <Link to={brandingDemoPath}>prøve et profilert skjema</Link>.
          </p>
          <div className="marketing-hero__actions">
            <Link className="button button--primary" to={routes.login}>
              Kom i gang
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <Link className="button button--secondary" to={routes.home}>
              Til forsiden
            </Link>
            <Link className="button button--secondary" to={routes.about}>
              Om Svario
            </Link>
          </div>
        </div>
      </section>

      <section className="demo-feature" aria-labelledby="demo-feature-title">
        <div className="demo-feature__player">
          <div className="demo-feature__copy">
            <div>
              <p className="eyebrow"><Presentation size={19} aria-hidden="true" /> Liveøkt</p>
              <h2 id="demo-feature-title">Spør salen mens du har ordet</h2>
            </div>
            <p>
              «Skal vi ta et eksempel til?» Én deltaker svarer ja, en annen svarer nei.
              Se hvordan resten av salen stemmer.
            </p>
          </div>
          <LiveSessionDemo />
        </div>
        <ol className="demo-steps" aria-label="Slik holder du en liveøkt">
          <li>
            <h3>Start økten</h3>
            <p>
              Lag et anonymt skjema med flervalg, skala eller fritekst til en ordsky. Velg <strong>Liveøkt</strong> under{' '}
              <strong>Varighet</strong> og trykk på <strong>Start liveøkt</strong>.
            </p>
          </li>
          <li>
            <h3>La publikum svare</h3>
            <p>
              Vis QR-koden på storskjermen. Deltakerne skanner den og svarer på mobilen.
              Alle ser resultatene underveis.
            </p>
          </li>
          <li>
            <h3>Gå videre i ditt tempo</h3>
            <p>
              Når du trykker på <strong>Neste spørsmål</strong>, følger alle mobilene med.
              I filmen går vi fra ja/nei til en skala fra 1 til 5.
            </p>
          </li>
        </ol>
      </section>

      <BrandingDemo />

      <section className="demo-video-grid" aria-labelledby="more-demos-title">
        <h2 id="more-demos-title">Flere filmer om Svario</h2>
        {demoVideos.map((demo) => {
          const Icon = demo.icon;

          return (
            <article className="demo-video-card" key={demo.title}>
              <div className="demo-video-card__copy">
                <Icon size={23} aria-hidden="true" />
                <p className="eyebrow">{demo.eyebrow}</p>
                <h3>{demo.title}</h3>
                <p>{demo.text}</p>
              </div>
              <DemoVideo label={demo.title} poster={demo.poster} src={demo.src} />
            </article>
          );
        })}
      </section>

      <section className="demo-cta">
        <div>
          <p className="eyebrow">Klar til å prøve?</p>
          <h2>Lag et skjema og se hvordan svarene tar form.</h2>
        </div>
        <Link className="button button--primary" to={routes.login}>
          Kom i gang
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
      </section>

      <WebsiteFooter />
    </main>
  );
}

function DemoVideo({
  label,
  poster,
  src,
}: {
  label: string;
  poster: string;
  src: string;
}) {
  return (
    <div className="demo-video-frame">
      <video
        aria-label={label}
        controls
        muted
        playsInline
        poster={poster}
        preload="metadata"
      >
        <source src={src} />
        Nettleseren din kan ikke spille av denne videoen.
      </video>
    </div>
  );
}
