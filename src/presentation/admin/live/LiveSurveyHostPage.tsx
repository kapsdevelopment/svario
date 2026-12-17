import { ArrowLeft, Check, ChevronRight, Copy, Play, Radio, ShieldCheck, Smile, Square } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { routes } from '../../../app/routes';
import { getUserFacingErrorMessage } from '../../../application/errors/userFacingError';
import {
  useAdvanceLiveSurvey,
  useLiveSurveyHost,
  useSetLiveSurveyReactions,
  useSetLiveSurveyWordCloudMode,
} from '../../../application/live/useLiveSurvey';
import {
  getLiveSurveyResults,
  isLiveSurveyId,
  type LiveSurveyHostState,
  type LiveSurveyResult,
} from '../../../domain/live/liveSurvey';
import { Panel } from '../../shared/components/Panel';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import { WordCloudModeSwitch } from '../WordCloudModeSwitch';
import { ChoiceResultView, LikertResultView, LiveWordCloud } from '../results/ResultsPage';
import { LiveReactionStream } from './LiveReactionStream';

export function LiveSurveyHostPage() {
  const { sessionId } = useParams();
  return isLiveSurveyId(sessionId)
    ? <LiveSurveyHost key={sessionId} sessionId={sessionId} />
    : <HostStatus title="Fant ikke liveøkten" />;
}

function LiveSurveyHost({ sessionId }: { sessionId: string }) {
  const session = useLiveSurveyHost(sessionId);
  const advance = useAdvanceLiveSurvey(sessionId);
  const reactions = useSetLiveSurveyReactions(sessionId);
  const cloud = useSetLiveSurveyWordCloudMode(sessionId);
  const [confirmation, setConfirmation] = useState<{ action: 'finish' | 'next' | 'moderate'; step: number } | null>(null);

  if (session.isPending) {
    return <HostStatus title="Laster liveøkt" />;
  }
  if (!session.data) {
    return (
      <HostStatus
        title="Liveøkten er ikke tilgjengelig"
        detail={session.isError ? 'Sjekk forbindelsen og prøv igjen.' : 'Lenken kan være utløpt.'}
        retry={session.isError ? () => { void session.refetch(); } : undefined}
      />
    );
  }

  const current = session.data;
  const reactionsOn = reactions.isPending ? reactions.variables : Boolean(current.reactionKey);
  const updating = advance.isPending || reactions.isPending || cloud.isPending;
  const dialog = confirmation?.step === current.step ? confirmation.action : null;
  function setDialog(action: 'finish' | 'next' | 'moderate' | null) {
    setConfirmation(action && { action, step: current.step });
  }
  const isLobby = current.status === 'lobby';
  const isClosed = current.status === 'closed';
  const isLast = current.step === current.questionCount - 1;
  const currentResult = current.results[0];
  const pending = currentResult?.pendingCount ?? 0;
  const pendingNotice = pending > 0 ? `${pending} svar venter på godkjenning og blir forkastet hvis du går videre.` : '';
  const participantUrl = new URL(window.location.href);
  participantUrl.hash = routes.liveSurveyParticipant(sessionId);
  const joinUrl = participantUrl.toString();

  function changeQuestion(finish: boolean) {
    reactions.reset();
    cloud.reset();
    const discardPending = (dialog === 'finish' || dialog === 'next') && pending > 0;
    advance.mutate({ step: current.step, finish, discardPending }, {
      onSuccess: (updated) => {
        const waiting = updated.status === 'question' && updated.step === current.step;
        setDialog(waiting ? (finish ? 'finish' : 'next') : null);
      },
      onError: () => setDialog(null),
    });
  }

  return (
    <main className="presentation-mode live-survey-host">
      <header className="presentation-mode__topbar">
        <div>
          <span>Svario · Liveøkt</span>
          <strong>{current.title}</strong>
        </div>
        {!isClosed && currentResult?.question.type === 'free_text' ? (
          <WordCloudModeSwitch
            mode={currentResult.question.wordCloudMode ?? 'words'}
            disabled={updating}
            onChange={(mode) => cloud.mutate({ step: current.step, mode })}
          />
        ) : null}
        {!isClosed && current.reactionKey !== undefined ? (
          <button
            type="button"
            role="switch"
            aria-checked={reactionsOn}
            className="live-reaction-toggle"
            disabled={updating}
            onClick={() => reactions.mutate(!reactionsOn)}
          >
            <Smile size={18} aria-hidden="true" />
            Reaksjoner
            <span aria-hidden="true">{reactionsOn ? 'På' : 'Av'}</span>
          </button>
        ) : null}
        {!isClosed && current.moderateText != null ? (
          <button className="live-moderation-link" type="button" onClick={() => setDialog('moderate')}>
            <ShieldCheck size={18} aria-hidden="true" />
            Moderer ordsky{pending > 0 ? ` (${pending})` : ''}
          </button>
        ) : null}
        <Link
          aria-label="Tilbake til skjema"
          className="presentation-mode__close"
          title="Tilbake til skjema"
          to={routes.editSurvey(current.surveyId)}
        >
          <ArrowLeft size={20} aria-hidden="true" />
        </Link>
      </header>

      {isLobby ? (
        <section className="presentation-slide live-survey-lobby">
          <div>
            <p className="eyebrow">Klar til å bli med?</p>
            <h1>Skann QR-koden</h1>
            <p>Åpne kameraet på mobilen. Spørsmålene vises når verten starter.</p>
          </div>
          <JoinCode url={joinUrl} size={320} />
          <CopyJoinLink url={joinUrl} />
        </section>
      ) : isClosed ? (
        <LiveSurveySummary session={current} />
      ) : currentResult ? (
        <LiveQuestionSlide session={current} result={currentResult} url={joinUrl} showReactions={reactionsOn} />
      ) : null}

      <footer className="presentation-mode__footer live-survey-controls">
        {!isClosed ? (
          <>
            {!isLast ? (
              <button
                className="button button--secondary"
                disabled={updating}
                onClick={() => setDialog('finish')}
                type="button"
              >
                <Square size={16} aria-hidden="true" />
                Avslutt økt
              </button>
            ) : <span />}
            <div className="live-survey-host__status" aria-live="polite">
              {(session.isRefetchError || session.fetchStatus === 'paused')
                ? 'Mistet forbindelsen. Prøver igjen …'
                : cloud.isError
                  ? 'Kunne ikke endre ordskyen. Prøv igjen.'
                  : reactions.isError
                    ? 'Kunne ikke endre reaksjonene. Prøv igjen.'
                    : advance.isError
                      ? getUserFacingErrorMessage(advance.error, 'Kunne ikke oppdatere økten. Prøv igjen.')
                      : isLobby
                        ? `${current.questionCount} spørsmål i økten`
                        : 'Tar imot svar'}
            </div>
            <button
              className="button button--primary"
              disabled={updating}
              onClick={() => isLast ? setDialog('finish') : pending > 0 ? setDialog('next') : changeQuestion(false)}
              type="button"
            >
              {isLobby ? <Play size={18} aria-hidden="true" /> : null}
              {isLobby ? 'Vis første spørsmål' : isLast ? 'Avslutt økt' : 'Neste spørsmål'}
              {!isLobby && !isLast ? <ChevronRight size={18} aria-hidden="true" /> : null}
            </button>
          </>
        ) : (
          <div className="inline-actions">
            <Link className="button button--secondary" to={routes.editSurvey(current.surveyId)}>
              Se skjema
            </Link>
            <Link className="button button--primary" to={routes.roundResults(current.surveyId, sessionId)}>
              Se resultater
            </Link>
          </div>
        )}
      </footer>

      <ConfirmDialog
        open={(dialog === 'finish' || dialog === 'next') && !isClosed}
        title={dialog === 'finish' ? 'Avslutte liveøkten?' : 'Gå videre til neste spørsmål?'}
        description={dialog === 'finish'
          ? `Svar stenges på deltakernes mobiler. Resultatene vises når du åpner skjemaet i oversikten. ${pendingNotice}`
          : pendingNotice || 'Alle svar er behandlet.'}
        confirmLabel={dialog === 'finish' ? 'Avslutt økt' : 'Neste spørsmål'}
        isPending={advance.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => changeQuestion(dialog === 'finish')}
      />
      <ConfirmDialog
        open={dialog === 'moderate' && !isClosed}
        title="Moderer på en egen skjerm"
        description="Logg inn på mobilen, åpne skjemaet og velg «Moderer ordsky». Åpne bare modereringen her hvis du ikke deler skjermen. Den viser hele fritekstsvar."
        confirmLabel="Åpne i ny fane"
        cancelLabel="Tilbake"
        onCancel={() => setDialog(null)}
        onConfirm={() => {
          setDialog(null);
          window.open(`#${routes.liveSurveyModeration(sessionId)}`, '_blank', 'noopener,noreferrer');
        }}
      />
    </main>
  );
}

function HostStatus({ title, detail, retry }: { title: string; detail?: string; retry?: () => void }) {
  return (
    <main className="presentation-mode presentation-mode--status">
      <Panel title={title} subtitle={detail}>
        <div className="inline-actions">
          {retry ? <button className="button button--primary" onClick={retry} type="button">Prøv igjen</button> : null}
          <Link className="button button--secondary" to={routes.surveys}>Til skjemaene</Link>
        </div>
      </Panel>
    </main>
  );
}

function LiveQuestionSlide({ session, result, url, showReactions }: {
  session: LiveSurveyHostState;
  result: LiveSurveyResult;
  url: string;
  showReactions: boolean;
}) {
  const { questionCount, reactionKey, reactionCounts } = session;
  const { total, results, scale } = getLiveSurveyResults(result);
  const { question } = result;

  return (
    <section
      className={`presentation-slide live-survey-slide${question.description ? ' presentation-slide--with-description' : ''}`}
    >
      <div className="presentation-slide__header">
        <div>
          <p className="eyebrow">Spørsmål {result.step + 1} av {questionCount}</p>
          <h2>{question.prompt}</h2>
          <p><Radio size={16} aria-hidden="true" />
            {question.type === 'free_text' ? `${total} svar i ordskyen` : `${total} svar mottatt`}
          </p>
        </div>
        <div className="live-survey-slide__join">
          <JoinCode url={url} size={104} />
          <a href={url} target="_blank" rel="noreferrer">Bli med</a>
        </div>
      </div>
      {question.description ? <p className="presentation-slide__description">{question.description}</p> : null}
      <div className="presentation-slide__visual">
        {question.type === 'free_text' ? (
          <LiveWordCloud key={question.id} result={result} />
        ) : total === 0 ? (
          <div className="empty-state live-survey-slide__waiting">Venter på de første svarene …</div>
        ) : scale ? (
          <LikertResultView
            average={scale.average}
            chartType={question.chartType}
            colorMode={question.colorMode}
            results={scale.results}
            scaleVariant={scale.variant}
          />
        ) : (
          <ChoiceResultView chartType={question.chartType} colorMode={question.colorMode} results={results} />
        )}
      </div>
      {showReactions && reactionKey && reactionCounts ? (
        <LiveReactionStream key={result.step + reactionKey} counts={reactionCounts} />
      ) : null}
    </section>
  );
}

function JoinCode({ url, size }: { url: string; size: number }) {
  return <QRCodeSVG className="live-survey-qr" value={url} size={size} marginSize={4} level="M" title="QR-kode for å bli med i liveøkten" />;
}

function CopyJoinLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="share-link-row live-survey-share">
      <input
        aria-label="Lenke til liveøkten"
        onFocus={(event) => event.currentTarget.select()}
        readOnly
        value={url}
      />
      {navigator.clipboard ? (
        <button
          className="button button--secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
          type="button"
        >
          {copied ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
          {copied ? 'Kopiert' : 'Kopier lenke'}
        </button>
      ) : null}
    </div>
  );
}

function LiveSurveySummary({ session }: { session: LiveSurveyHostState }) {
  return (
    <section className="presentation-slide live-survey-summary">
      <header className="presentation-slide__header">
        <div>
          <p className="eyebrow">Oppsummering</p>
          <h2>Liveøkten er avsluttet</h2>
        </div>
      </header>
      {session.results.length === 0 ? <p>Ingen spørsmål ble åpnet.</p> : null}
      <div className="live-survey-summary__results">
        {session.results.map((result) => {
          const { total, results } = getLiveSurveyResults(result);
          return (
            <details key={result.question.id} open>
              <summary>
                <span>{result.step + 1}. {result.question.prompt}</span>
                <span>{total} svar</span>
              </summary>
              {result.question.type === 'free_text' ? (
                <LiveWordCloud result={result} closed />
              ) : (
                <dl>
                  {results.map((choice) => (
                    <div key={choice.optionId}>
                      <dt>{choice.label}</dt>
                      <dd>{choice.count}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </details>
          );
        })}
      </div>
    </section>
  );
}
