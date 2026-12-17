import { ArrowLeft, ClipboardList, Play, Radio } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { routes } from '../../../app/routes';
import { getUserFacingErrorMessage } from '../../../application/errors/userFacingError';
import { useLiveSurveyHost, useLiveSurveySessions, useStartLiveSurvey } from '../../../application/live/useLiveSurvey';
import {
  getLiveRetentionLabel,
  getLiveSurveyEligibilityIssue,
  latestCompletedRound,
  type LiveSurveyResult,
} from '../../../domain/live/liveSurvey';
import type { SurveyResults } from '../../../domain/surveys/survey';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import { Panel } from '../../shared/components/Panel';

const dateTime = new Intl.DateTimeFormat('nb-NO', { dateStyle: 'medium', timeStyle: 'short' });

type Props = {
  survey: SurveyResults;
  sessions: ReturnType<typeof useLiveSurveySessions>;
  renderResult: (result: LiveSurveyResult) => ReactNode;
};

export function LiveRoundResults({ survey, sessions, renderResult }: Props) {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('session');
  const history = sessions.data?.filter((item) => item.status === 'closed') ?? [];
  const active = sessions.data?.find((item) => item.status !== 'closed');
  const selected = selectedId
    ? history.find((item) => item.id === selectedId)
    : latestCompletedRound(history);
  // Only request a snapshot belonging to this survey, never an arbitrary URL parameter.
  const snapshot = useLiveSurveyHost(selected?.id ?? '');
  const session = snapshot.data;
  const alternative = history.find((item) => item.id !== selectedId);
  const ready = sessions.isSuccess && sessions.isFetchedAfterMount;
  const failed = sessions.isError || (selected && snapshot.isError);
  const loading = !ready || (selected && snapshot.isPending);

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Resultater · Liveøkt</p>
          <h1>{session?.title ?? survey.title}</h1>
        </div>
        <div className="inline-actions round-actions">
          <Link className="button button--secondary" to={routes.editSurvey(survey.id)}>
            <ClipboardList size={17} aria-hidden="true" /> Se skjema
          </Link>
          {ready && active ? (
            <Link className="button button--secondary" to={routes.liveSurveyHost(active.id)}>
              <Radio size={17} aria-hidden="true" /> Fortsett liveøkt
            </Link>
          ) : ready ? <StartNextRound survey={survey} /> : null}
          <Link className="button button--secondary" to={survey.liveOnly ? routes.surveys : routes.results(survey.id)}>
            <ArrowLeft size={17} aria-hidden="true" /> {survey.liveOnly ? 'Skjemaer' : 'Skjemasvar'}
          </Link>
        </div>
      </header>

      {failed ? (
        <Panel title="Kunne ikke hente liveøkten" subtitle="Sjekk tilgangen din og prøv igjen.">
          <button type="button" className="button button--secondary" onClick={() => {
            if (sessions.isError) void sessions.refetch();
            else void snapshot.refetch();
          }}>Prøv igjen</button>
        </Panel>
      ) : loading ? (
        <Panel title="Henter resultater …" />
      ) : !selected || !session ? (
        <Panel
          title={active && !selectedId ? 'Liveøkten pågår' : 'Ingen tilgjengelige resultater'}
          subtitle={active && !selectedId
            ? 'Resultatene vises her når økten er avsluttet.'
            : 'Denne gjennomføringen er ikke tilgjengelig. Lagringstiden kan ha gått ut.'}
        >
          {alternative ? (
            <button type="button" className="button button--secondary" onClick={() => setParams({ session: alternative.id })}>
              Vis siste økt
            </button>
          ) : null}
        </Panel>
      ) : (
        <>
          <div className="panel round-summary">
            <div>
              <span className="status-pill status-pill--finished">Avsluttet</span>
              <strong>{session.results.length} av {session.questionCount} spørsmål vist</strong>
              <span>Resultatene slettes {dateTime.format(new Date(selected.purgeAt))}</span>
            </div>
            {history.length > 1 ? (
              <label>
                Gjennomføring
                <select value={selected.id} onChange={(event) => setParams({ session: event.target.value })}>
                  {history.map((item, index) => (
                    <option key={item.id} value={item.id}>
                      {dateTime.format(new Date(item.createdAt))} · Økt {history.length - index}
                      {item.hasAnswers ? '' : ' · Uten svar'}
                    </option>
                  ))}
                </select>
              </label>
            ) : <strong>{dateTime.format(new Date(selected.createdAt))}</strong>}
          </div>
          {!selected.hasAnswers ? (
            <Panel title="Avsluttet uten svar" subtitle={session.results.length
              ? 'Ingen svar ble registrert for visning i denne økten.'
              : 'Økten ble avsluttet før første spørsmål.'} />
          ) : (
            <div className="results-stack">{session.results.map(renderResult)}</div>
          )}
        </>
      )}
    </div>
  );
}

function StartNextRound({ survey }: { survey: SurveyResults }) {
  const navigate = useNavigate();
  const start = useStartLiveSurvey(survey.id);
  const [confirm, setConfirm] = useState(false);
  const [moderate, setModerate] = useState(true);
  const questions = survey.questionResults.map((item) => item.question);
  const issue = getLiveSurveyEligibilityIssue({ ...survey, questions });
  if (issue) return <span className="field-help">{issue}</span>;

  function launch() {
    start.mutate(moderate, {
      onSuccess: (id) => navigate(routes.liveSurveyHost(id)),
      onError: () => setConfirm(false),
    });
  }

  return (
    <>
      <button type="button" className="button button--secondary" disabled={start.isPending} onClick={() => setConfirm(true)}>
        <Play size={17} aria-hidden="true" /> Start ny økt
      </button>
      <ConfirmDialog
        open={confirm}
        title="Start ny økt?"
        description={`Du får en ny QR-kode med samme skjema. Tidligere resultater beholdes separat. Nye svar lagres i ${getLiveRetentionLabel(survey.privacySettings)}.`}
        confirmLabel="Vis QR-kode"
        isPending={start.isPending}
        onCancel={() => setConfirm(false)}
        onConfirm={launch}
      >
        {questions.some((question) => question.type === 'free_text') ? (
          <div className="checkbox-row">
            <label>
              <input type="checkbox" checked={moderate} disabled={start.isPending}
                onChange={(event) => setModerate(event.target.checked)} />
              Godkjenn fritekstsvar før de vises i ordskyen
            </label>
          </div>
        ) : null}
      </ConfirmDialog>
      {start.isError ? (
        <p role="alert">{getUserFacingErrorMessage(start.error, 'Kunne ikke starte en ny økt. Prøv igjen.')}</p>
      ) : null}
    </>
  );
}
