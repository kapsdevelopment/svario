import { CheckCircle2, Gauge, ListChecks, MessageSquareText } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router-dom';

import { getUserFacingErrorMessage } from '../../../application/errors/userFacingError';
import { useLiveSurveyParticipant, useSubmitLiveSurveyVote } from '../../../application/live/useLiveSurvey';
import { liveAnswerWords } from '../../../application/surveys/buildFreeTextWordCloud';
import { isLiveSurveyId, liveTextLimit, type LiveSurveyQuestion } from '../../../domain/live/liveSurvey';
import { instanceBrand } from '../../../infrastructure/config/instanceBrand';
import { getLiveSurveyVoterKey } from '../../../infrastructure/config/liveSurveyVoterKey';
import { Panel } from '../../shared/components/Panel';
import { RespondentPrivacyNotice } from '../respondent/RespondentPrivacyNotice';
import { SurveyChoiceList } from '../respondent/SurveyChoiceList';
import { SurveyScaleInput } from '../respondent/SurveyScaleInput';
import { LiveReactionPicker } from './LiveReactionPicker';

export function LiveSurveyParticipantPage() {
  const { sessionId } = useParams();

  return (
    <main className="respondent-page image-page image-page--fjord">
      <div className="respondent-card">
        <p className="eyebrow">{instanceBrand.name} · Liveøkt</p>
        {isLiveSurveyId(sessionId) ? (
          <LiveSurveyParticipant key={sessionId} sessionId={sessionId} />
        ) : (
          <Panel title="Fant ikke liveøkten" subtitle="Skann QR-koden på nytt." />
        )}
      </div>
    </main>
  );
}

function LiveSurveyParticipant({ sessionId }: { sessionId: string }) {
  const [voterKey] = useState(() => getLiveSurveyVoterKey(sessionId));
  const state = useLiveSurveyParticipant(sessionId, voterKey);

  if (state.isPending) {
    return (
      <Panel
        title="Kobler til liveøkten"
        subtitle={state.fetchStatus === 'paused' ? 'Venter på nett …' : 'Henter økten …'}
      />
    );
  }
  if (!state.data) {
    return state.isError ? (
      <Panel title="Kunne ikke koble til" subtitle="Sjekk at mobilen er på nett.">
        <button className="button button--secondary" onClick={() => void state.refetch()} type="button">
          Prøv igjen
        </button>
      </Panel>
    ) : <Panel title="Liveøkten er ikke tilgjengelig" subtitle="Be verten om riktig lenke." />;
  }

  const { privacy, question, questionCount, selectedOptionId, status, step, title } = state.data;
  const isOffline = state.isRefetchError || state.fetchStatus === 'paused';
  const prompt = status === 'question' && question ? question.prompt : '';
  return (
    <Panel title={title} subtitle="Du svarer anonymt">
      <p className="sr-only" aria-live="polite">
        {prompt ? `Spørsmål ${step + 1} av ${questionCount}. ${prompt}` : ''}
      </p>
      {isOffline ? (
        <div className="form-alert" role="status">Mistet forbindelsen. Vi oppdaterer når du er på nett igjen.</div>
      ) : null}
      {status === 'lobby' ? (
        <div className="empty-state" role="status">
          Du er med! Det første spørsmålet vises her når verten starter.
        </div>
      ) : null}
      {status === 'question' && question ? (
        <LiveVoteForm
          key={step}
          reactionKey={isOffline ? null : state.data.reactionKey}
          moderateText={state.data.moderateText}
          textSubmitted={state.data.textSubmitted}
          question={question}
          questionCount={questionCount}
          savedOptionId={selectedOptionId}
          sessionId={sessionId}
          step={step}
          voterKey={voterKey}
        />
      ) : null}
      {status === 'closed' ? (
        <div className="receipt-state" role="status">
          <CheckCircle2 size={30} aria-hidden="true" />
          <div>
            <h2>Liveøkten er avsluttet</h2>
            <p>Takk for at du deltok.</p>
          </div>
        </div>
      ) : null}
      <RespondentPrivacyNotice isIdentified={false} privacySettings={privacy} />
    </Panel>
  );
}

function LiveVoteForm({
  reactionKey,
  moderateText,
  textSubmitted,
  question,
  questionCount,
  savedOptionId,
  sessionId,
  step,
  voterKey,
}: {
  reactionKey?: string | null;
  moderateText: boolean | null;
  textSubmitted: boolean;
  question: LiveSurveyQuestion;
  questionCount: number;
  savedOptionId: string | null;
  sessionId: string;
  step: number;
  voterKey: string;
}) {
  const [optionId, setOptionId] = useState('');
  const [text, setText] = useState('');
  const isText = question.type === 'free_text';
  const vote = useSubmitLiveSurveyVote(sessionId, voterKey, step, question.id);
  const confirmedOption = vote.data ?? savedOptionId;
  const confirmed = isText ? textSubmitted || vote.isSuccess : Boolean(confirmedOption);
  const disabled = vote.isPending;
  const wholeAnswers = question.wordCloudMode === 'answers';
  const valid = isText
    ? wholeAnswers ? /\p{L}/u.test(text) : liveAnswerWords(text).size > 0
    : Boolean(optionId);
  const QuestionIcon = isText ? MessageSquareText : question.scaleVariant ? Gauge : ListChecks;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (valid && !disabled) {
      vote.mutate(isText ? { text: text.trim() } : { optionId });
    }
  }

  if (confirmed) {
    const choice = question.options.find(option => option.id === confirmedOption);
    return (
      <div className="live-survey-receipt">
        <p className="eyebrow">Spørsmål {step + 1} av {questionCount}</p>
        <div className="receipt-state" role="status">
          <CheckCircle2 size={30} aria-hidden="true" />
          <div>
            <strong>Svar registrert</strong>
            {choice ? <p>Ditt svar: {choice.label}</p> : null}
            <p>
              {step + 1 < questionCount
                ? 'Neste spørsmål vises automatisk.'
                : 'Venter på at verten avslutter økten.'}
            </p>
          </div>
        </div>
        {reactionKey ? (
          <LiveReactionPicker
            key={reactionKey}
            sessionId={sessionId}
            step={step}
            voterKey={voterKey}
            reactionKey={reactionKey}
          />
        ) : null}
      </div>
    );
  }

  return (
    <form className="respondent-form" onSubmit={handleSubmit}>
      <p className="eyebrow">Spørsmål {step + 1} av {questionCount}</p>
      <div className="respondent-question">
        <div className="respondent-question__header">
          <div className="question-card__icon" aria-hidden="true"><QuestionIcon size={20} /></div>
          <div>
            <h2 id="live-question-prompt">{question.prompt}</h2>
            {question.description ? <p>{question.description}</p> : null}
          </div>
        </div>
        {isText ? (
          <div className="live-text-field">
            <textarea
              aria-labelledby="live-question-prompt"
              aria-describedby="live-text-hint live-text-length"
              disabled={disabled}
              maxLength={liveTextLimit}
              rows={3}
              onChange={(event) => setText(event.target.value)}
              placeholder="Skriv et ord eller en kort setning"
              value={text}
            />
            <small id="live-text-length">{text.length} / {liveTextLimit} tegn</small>
            <p id="live-text-hint">
              {moderateText
                ? 'Verten godkjenner svar før de vises i ordskyen.'
                : 'Svaret vises direkte i ordskyen på storskjermen.'}
              {' '}Unngå navn og personopplysninger.
            </p>
            {text.trim() && !valid ? (
              <p role="status">
                {wholeAnswers ? 'Skriv et svar med bokstaver.' : 'Skriv et beskrivende ord med minst to tegn.'}
              </p>
            ) : null}
          </div>
        ) : question.scaleVariant ? (
          <SurveyScaleInput
            disabled={disabled}
            name={question.id}
            onChange={(value) => setOptionId(question.options.find((option) => option.value === value)?.id ?? '')}
            prompt={question.prompt}
            selectedValue={question.options.find((option) => option.id === optionId)?.value ?? null}
            values={question.options.map((option) => option.value)}
            variant={question.scaleVariant}
          />
        ) : (
          <div role="group" aria-labelledby="live-question-prompt">
            <SurveyChoiceList
              disabled={disabled}
              name={question.id}
              onChange={(ids) => setOptionId(ids[0] ?? '')}
              options={question.options}
              selectedIds={optionId ? [optionId] : []}
            />
          </div>
        )}
      </div>
      {vote.isError ? (
        <div className="form-alert form-alert--error" role="alert">
          {getUserFacingErrorMessage(vote.error, 'Kunne ikke sende svaret. Prøv igjen.')}
        </div>
      ) : null}
      <div className="form-actions">
        <button className="button button--primary" disabled={!valid || vote.isPending} type="submit">
          {vote.isPaused ? 'Venter på nett …' : vote.isPending ? 'Sender …' : 'Send svar'}
        </button>
      </div>
    </form>
  );
}
