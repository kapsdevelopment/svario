import { ArrowLeft, Check, ShieldCheck, X } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { routes } from '../../../app/routes';
import { getUserFacingErrorMessage } from '../../../application/errors/userFacingError';
import { useLiveSurveyModeration } from '../../../application/live/useLiveSurvey';
import { isLiveSurveyId } from '../../../domain/live/liveSurvey';
import { Panel } from '../../shared/components/Panel';

export function LiveSurveyModerationPage() {
  const { sessionId } = useParams();
  return (
    <main className="respondent-page image-page image-page--fjord live-moderation">
      <div className="respondent-card">
        <p className="eyebrow"><ShieldCheck size={18} aria-hidden="true" /> Moderer ordsky</p>
        {isLiveSurveyId(sessionId) ? (
          <ModerationQueue key={sessionId} sessionId={sessionId} />
        ) : <Panel title="Fant ikke liveøkten" />}
      </div>
    </main>
  );
}

function ModerationQueue({ sessionId }: { sessionId: string }) {
  const { queue, review } = useLiveSurveyModeration(sessionId);
  const room = queue.data;
  if (queue.isPending) return <Panel title="Henter liveøkten …" />;
  if (!room) {
    return (
      <Panel title="Moderering er ikke tilgjengelig">
        {queue.isError ? (
          <button className="button button--secondary" type="button" onClick={() => void queue.refetch()}>
            Prøv igjen
          </button>
        ) : <Link to={routes.surveys}>Til skjemaene</Link>}
      </Panel>
    );
  }

  const pending = room.answers.filter((answer) => !answer.approved);
  const visible = room.answers.filter((answer) => answer.approved);
  const offline = queue.isRefetchError || queue.fetchStatus === 'paused';
  const { step } = room;

  function answerList(answers: typeof pending) {
    return (
      <ul className="live-moderation__answers">
        {answers.map(({ id, text, approved }) => (
          <li key={id}>
            <p dir="auto">{text}</p>
            <div className="inline-actions">
              <button
                className="button button--secondary"
                disabled={review.isPending || offline}
                type="button"
                onClick={() => review.mutate({ step, answerId: id, approve: false })}
              >
                <X size={16} aria-hidden="true" /> {approved ? 'Fjern' : 'Avvis'}
              </button>
              {!approved ? (
                <button
                  className="button button--primary"
                  disabled={review.isPending || offline}
                  type="button"
                  onClick={() => review.mutate({ step, answerId: id, approve: true })}
                >
                  <Check size={16} aria-hidden="true" /> Godkjenn
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Panel title={room.title} subtitle={room.closed ? 'Liveøkten er avsluttet' : 'Privat visning for verten'}>
      <div className="live-moderation__body">
        {offline ? <div className="form-alert" role="status">Mistet forbindelsen. Prøver igjen …</div> : null}
        {review.isError && review.variables.step === step ? (
          <div className="form-alert form-alert--error" role="alert">
            {getUserFacingErrorMessage(review.error, 'Kunne ikke behandle svaret. Prøv igjen.')}
          </div>
        ) : null}
        {!room.closed && (room.prompt ? (
          <section key={step}>
            <p className="eyebrow">Spørsmål {step + 1}</p>
            <h3>{room.prompt}</h3>
            {room.moderateText ? (
              <>
                <p role="status">{pending.length} til godkjenning · {visible.length} i ordskyen</p>
                {pending.length ? answerList(pending) : <p className="empty-state">Ingen svar venter på godkjenning.</p>}
                <details>
                  <summary>Svar i ordskyen ({visible.length})</summary>
                  {answerList(visible)}
                </details>
              </>
            ) : (
              <>
                <p role="status">{visible.length} svar i ordskyen. Nye svar vises direkte.</p>
                {answerList(visible)}
              </>
            )}
            <p className="live-moderation__hint">Når du fjerner et svar, forsvinner bidraget fra både ordskyen og oppsummeringen.</p>
          </section>
        ) : (
          <div className="empty-state" role="status">
            Fritekstsvar vises her når et spørsmål med ordsky er åpent. Du kan la siden stå åpen.
          </div>
        ))}
        <Link className="button button--secondary" to={routes.editSurvey(room.surveyId)}>
          <ArrowLeft size={16} aria-hidden="true" /> Tilbake til skjema
        </Link>
      </div>
    </Panel>
  );
}
