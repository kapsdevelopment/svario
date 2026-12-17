import { ChevronRight, Play, Radio, ShieldCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { routes } from '../../../app/routes';
import { getUserFacingErrorMessage } from '../../../application/errors/userFacingError';
import { useLiveSurveySessions, useStartLiveSurvey } from '../../../application/live/useLiveSurvey';
import { getLiveRetentionLabel, getLiveSurveyEligibilityIssue } from '../../../domain/live/liveSurvey';
import type { SurveyEditor } from '../../../domain/surveys/survey';
import { Panel } from '../../shared/components/Panel';

const sessionDateFormat = new Intl.DateTimeFormat('nb-NO', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function LiveSurveyPanel({
  issue,
  prepare,
  publicationAction,
  survey,
}: {
  issue?: string;
  prepare?: () => Promise<void>;
  publicationAction?: ReactNode;
  survey: SurveyEditor;
}) {
  const navigate = useNavigate();
  const hasText = survey.questions.some(({ type }) => type === 'free_text');
  const sessions = useLiveSurveySessions(survey.id, survey.liveOnly && hasText);
  const start = useStartLiveSurvey(survey.id, prepare);
  const [moderateText, setModerateText] = useState(true);
  // A cached session can have closed on a different device since the last visit.
  const ready = sessions.isFetchedAfterMount && sessions.isSuccess;
  const active = ready ? sessions.data.find(({ status }) => status !== 'closed') : undefined;
  const history = sessions.data?.filter(({ status }) => status === 'closed') ?? [];
  const repeat = history.length > 0 || survey.status === 'closed';
  const eligibilityIssue = getLiveSurveyEligibilityIssue(survey) ?? issue;

  return (
    <Panel
      title="Liveøkt"
      subtitle="Vis ett spørsmål om gangen og la deltakerne svare med mobilen."
      action={
        <div className="inline-actions survey-live-actions">
          {publicationAction}
          {active ? (
            <Link className="button button--primary" to={routes.liveSurveyHost(active.id)}>
              <Radio size={18} aria-hidden="true" />
              Åpne liveøkt
            </Link>
          ) : (
            <button
              className="button button--primary"
              disabled={Boolean(eligibilityIssue) || start.isPending || !ready}
              onClick={() => start.mutate(moderateText, {
                onSuccess: (id) => navigate(routes.liveSurveyHost(id)),
              })}
              type="button"
            >
              <Play size={18} aria-hidden="true" />
              {start.isPending ? 'Klargjør…' : !ready && !sessions.isError ? 'Henter liveøkter…' : repeat ? 'Start ny økt' : 'Start liveøkt'}
            </button>
          )}
        </div>
      }
    >
      <p>
        {active
          ? 'Det pågår en liveøkt for dette skjemaet.'
          : eligibilityIssue ?? (repeat
            ? 'En ny økt får egen QR-kode. Resultatene fra tidligere økter beholdes.'
            : 'Deltakerne blir med via QR-kode. Hver økt får en egen oppsummering.')}
        {!active && !eligibilityIssue ? ` Svar fra nye økter lagres i ${getLiveRetentionLabel(survey.privacySettings)}.` : ''}
      </p>
      {active?.moderateText != null ? (
        <div className="live-text-settings">
          <p>{active.moderateText
            ? 'Godkjenn fritekstsvar på en egen skjerm før de vises i ordskyen.'
            : 'Fritekstsvar vises direkte i ordskyen. Du kan fjerne svar underveis.'}</p>
          <Link className="button button--secondary" to={routes.liveSurveyModeration(active.id)}>
            <ShieldCheck size={18} aria-hidden="true" />
            Moderer ordsky
          </Link>
        </div>
      ) : ready && !active && hasText ? (
        <div className="live-text-settings">
          <div className="checkbox-row">
            <label>
              <input type="checkbox" checked={moderateText} disabled={start.isPending}
                onChange={(event) => setModerateText(event.target.checked)} />
              Godkjenn fritekstsvar før de vises i ordskyen
            </label>
          </div>
          <p>{moderateText
            ? 'Logg inn på en annen enhet, åpne dette skjemaet og velg «Moderer ordsky» når økten har startet.'
            : 'Ord vises på storskjermen med én gang. Du kan fjerne svar under «Moderer ordsky».'}</p>
        </div>
      ) : null}
      {start.isError || sessions.isError ? (
        <div className="form-alert form-alert--error" role="alert">
          {getUserFacingErrorMessage(start.error ?? sessions.error, 'Kunne ikke laste liveøkten. Prøv igjen.')}
          {sessions.isError ? (
            <button type="button" className="button button--secondary" onClick={() => void sessions.refetch()}>
              Prøv igjen
            </button>
          ) : null}
        </div>
      ) : null}
      {history.length > 0 ? (
        <details className="live-session-history">
          <summary>Tidligere liveøkter</summary>
          <ul>
            {history.map((session) => (
              <li key={session.id}>
                <Link to={routes.roundResults(survey.id, session.id)}>
                  {sessionDateFormat.format(new Date(session.createdAt))}
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Panel>
  );
}
