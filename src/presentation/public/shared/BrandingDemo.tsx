import { ArrowRight, CheckCircle2, ChevronDown, ListChecks, Palette } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom';

import { routes } from '../../../app/routes';
import logoSrc from '../../../assets/images/lunvik-fjordhotell.svg';
import {
  RespondentBrandingCredit,
  RespondentBrandingService,
  RespondentSurveyCard,
} from '../../shared/components/RespondentBranding';
import { SurveyChoiceList } from '../respondent/SurveyChoiceList';
import './brandingDemo.css';

export const brandingDemoPath = `${routes.demo}#profilering`;

const pricingNote = 'Svario er gratis. Profilering er et betalt tillegg.';
const lunvik = { displayName: 'Lunvik Fjordhotell', accentColor: '#bd5738', logoSrc };
const survey = { title: 'Takk for besøket!', subtitle: 'Anonyme svar', titleAs: 'h3' } as const;
const question = 'Hvordan var oppholdet hos oss?';
const options = [
  { id: 'better', label: 'Bedre enn forventet' },
  { id: 'expected', label: 'Som forventet' },
  { id: 'worse', label: 'Dårligere enn forventet' },
];

function useBrandingAnchor() {
  const { hash, key } = useLocation();
  const navigation = useNavigationType();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hash !== '#profilering') return;
    if (navigation === 'PUSH') ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: 'start' });
  }, [hash, key, navigation]);
  return ref;
}

function BrandingIntro({ titleId }: { titleId: string }) {
  return (
    <>
      <p className="eyebrow branding-label"><Palette size={18} aria-hidden="true" /> Profilering</p>
      <h2 id={titleId}>Bruk Svario med bedriftens egen logo</h2>
      <p>
        La kundene kjenne dere igjen med én gang de åpner skjemaet.
        Prøv gjesteundersøkelsen til det fiktive hotellet Lunvik.
      </p>
    </>
  );
}

export function BrandingTeaser() {
  const anchor = useBrandingAnchor();
  return (
    <section className="branding-teaser" id="profilering" ref={anchor} tabIndex={-1} aria-labelledby="branding-teaser-title">
      <div className="branding-teaser__copy">
        <BrandingIntro titleId="branding-teaser-title" />
        <Link className="button button--primary" to={brandingDemoPath}>
          Prøv et profilert skjema <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <small>{pricingNote}</small>
      </div>
      <RespondentSurveyCard branding={lunvik} {...survey}>
        <p>{question}</p>
        {options.map(({ id, label }) => (
          <Link
            key={id}
            to={brandingDemoPath}
            state={{ demoChoice: id }}
            aria-label={`${label} – prøv dette svaret i demoen`}
          >
            {label}
          </Link>
        ))}
      </RespondentSurveyCard>
    </section>
  );
}

export function BrandingDemo() {
  const anchor = useBrandingAnchor();
  const [branded, setBranded] = useState(true);
  const [showSteps, setShowSteps] = useState(false);
  const steps = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (showSteps) steps.current?.scrollIntoView({ block: 'nearest' });
  }, [showSteps]);

  return (
    <section className="branding-demo" id="profilering" ref={anchor} tabIndex={-1} aria-labelledby="branding-demo-title">
      <div className="branding-demo__content">
        <div className="branding-demo__intro">
          <BrandingIntro titleId="branding-demo-title" />
          <div className="branding-demo__switch" role="group" aria-label="Visning av skjemaet">
            <button type="button" aria-pressed={!branded} onClick={() => setBranded(false)}>Standard</button>
            <button type="button" aria-pressed={branded} onClick={() => setBranded(true)}>Med profil</button>
          </div>
        </div>
        <ExampleSurvey branded={branded} />
        <div className="branding-demo__info">
          <p>{pricingNote}</p>
          <button type="button" aria-expanded={showSteps} aria-controls="branding-steps" onClick={() => setShowSteps(!showSteps)}>
            Slik melder dere interesse <ChevronDown size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      <ol className="demo-steps" id="branding-steps" ref={steps} aria-label="Slik melder dere interesse" hidden={!showSteps}>
        <li>
          <h3>Velg arbeidsflate</h3>
          <p>Logg inn som eier eller administrator. Åpne <strong>Min profil</strong> og velg arbeidsflaten dere vil profilere.</p>
        </li>
        <li>
          <h3>Meld interesse</h3>
          <p>Åpne <strong>Profilering</strong> og velg <strong>Meld interesse</strong>. Legg inn kontaktinformasjonen deres. Det er uforpliktende.</p>
        </li>
        <li>
          <h3>Avtal pris og oppstart</h3>
          <p>Vi tar kontakt om pris og oppstart. Når vi har åpnet for profilering, kan dere laste opp logoen selv.</p>
        </li>
      </ol>
    </section>
  );
}

function ExampleSurvey({ branded }: { branded: boolean }) {
  const { state } = useLocation();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string[]>(() =>
    options.filter(option => option.id === state?.demoChoice).map(option => option.id),
  );
  const [showError, setShowError] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Consume the teaser selection once so it isn't replayed on reload or forward navigation.
  useEffect(() => {
    if (state?.demoChoice) void navigate(brandingDemoPath, { replace: true });
  }, [navigate, state]);

  function handleAction() {
    if (!submitted && !selected.length) {
      setShowError(true);
      return;
    }
    setSelected([]);
    setSubmitted(!submitted);
  }

  return (
    <div className={branded ? 'branding-example' : 'branding-example image-page image-page--fjord'}>
      {branded ? <RespondentBrandingService /> : <p className="eyebrow">Svario</p>}
      <RespondentSurveyCard branding={branded ? lunvik : null} {...survey}>
        {submitted ? (
          <div className="branding-example__receipt" role="status">
            <CheckCircle2 size={28} aria-hidden="true" />
            <h4>Takk for svaret!</h4>
            <p>Dette var en demo. Svaret ble ikke lagret.</p>
          </div>
        ) : (
          <>
            {!branded && <p className="branding-example__group">Spørsmål</p>}
            <fieldset>
              <legend>{!branded && <ListChecks size={18} aria-hidden="true" />}{question}</legend>
              <SurveyChoiceList
                name="lunvik"
                options={options}
                selectedIds={selected}
                disabled={false}
                onChange={ids => {
                  setSelected(ids);
                  setShowError(false);
                }}
              />
              {showError && <p className="branding-example__error" role="alert">Velg et svar først.</p>}
            </fieldset>
          </>
        )}
        <button type="button" className="button button--primary" onClick={handleAction}>
          {submitted ? 'Prøv igjen' : 'Send inn'}
        </button>
      </RespondentSurveyCard>
      <div className="branding-example__footer">
        {branded && <RespondentBrandingCredit />}
        <span>Demo · Ingen svar lagres</span>
      </div>
    </div>
  );
}
