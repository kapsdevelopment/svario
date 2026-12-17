import { Save } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';

import { routes } from '../../../app/routes';
import { useAuth } from '../../../application/auth/AuthProvider';
import { getUserFacingErrorMessage } from '../../../application/errors/userFacingError';
import { useCreateSurveyDraft } from '../../../application/surveys/useCreateSurveyDraft';
import { useWorkspaceScope } from '../../../application/workspaces/WorkspaceScopeProvider';
import type { SurveyResponseMode } from '../../../domain/surveys/survey';
import { Panel } from '../../shared/components/Panel';
import { LiveSurveySetupNote, SurveyDurationPresets, type SurveyDurationPreset } from './SurveyDurationPresets';

export function SurveyCreatePage() {
  const { account } = useAuth();
  const workspaceScope = useWorkspaceScope();
  const createSurveyDraft = useCreateSurveyDraft();
  const navigate = useNavigate();
  const liveSetup = useMatch(routes.newLiveSurvey) !== null;

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectedResponseMode, setResponseMode] =
    useState<SurveyResponseMode>('anonymous');
  const [selectedLiveOnly, setLiveOnly] = useState(false);
  const liveOnly = liveSetup || selectedLiveOnly;
  const responseMode = liveSetup ? 'anonymous' : selectedResponseMode;
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const isSaving = createSurveyDraft.isPending || workspaceScope.isLoading;

  function handleDurationPreset(preset: SurveyDurationPreset) {
    setValidationError(null);
    setLiveOnly(false);

    const startDate = parseDateTimeInputValue(startsAt) ?? new Date();
    const endDate = addDuration(startDate, preset);

    setStartsAt(formatDateTimeInputValue(startDate));
    setEndsAt(formatDateTimeInputValue(endDate));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      setValidationError(liveSetup ? 'Liveøkten må ha en tittel.' : 'Skjemaet må ha en tittel.');
      return;
    }

    if (!account) {
      setValidationError('Domenekontoen er ikke klar ennå.');
      return;
    }

    if (liveOnly && responseMode !== 'anonymous') {
      setValidationError('Liveøkter krever at svarmodus er satt til anonym.');
      return;
    }

    const normalizedStartsAt = liveOnly ? null : toIsoDateTime(startsAt);
    const normalizedEndsAt = liveOnly ? null : toIsoDateTime(endsAt);

    if (
      normalizedStartsAt &&
      normalizedEndsAt &&
      new Date(normalizedEndsAt) <= new Date(normalizedStartsAt)
    ) {
      setValidationError('Slutttidspunkt må være etter starttidspunkt.');
      return;
    }

    let createdSurveyId: string;

    try {
      const createdSurvey = await createSurveyDraft.mutateAsync({
        workspaceId: workspaceScope.workspaceId,
        visibility:
          workspaceScope.scope.type === 'personal' ? 'private' : 'workspace',
        title: normalizedTitle,
        description,
        responseMode,
        liveOnly,
        startsAt: normalizedStartsAt,
        endsAt: normalizedEndsAt,
      });
      createdSurveyId = createdSurvey.id;
    } catch {
      return;
    }

    navigate(routes.editSurveyQuestions(createdSurveyId), { state: { liveSetup } });
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Skjemabygger</p>
          <h1>{liveSetup ? 'Ny liveøkt' : 'Nytt skjema'}</h1>
        </div>
      </header>

      <Panel
        title="Grunninfo"
        subtitle={getCreatePanelSubtitle(workspaceScope)}
      >
        <form className={liveSetup ? 'form-stack live-setup-form' : 'form-stack'} onSubmit={handleSubmit}>
          <label>
            Tittel
            <input
              type="text"
              value={title}
              placeholder={liveSetup ? 'Fagdag i juni' : 'Medarbeiderpuls juni'}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label>
            Beskrivelse
            <textarea
              rows={liveSetup ? 2 : 4}
              value={description}
              placeholder={liveSetup ? 'Kort beskrivelse av økten (valgfritt)' : 'Kort intro til respondentene'}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          {liveSetup ? (
            <LiveSurveySetupNote />
          ) : (
            <>
              <div className="survey-create-meta-grid">
                <label>
                  Besvarelser
                  <select
                    value={responseMode}
                    onChange={(event) =>
                      setResponseMode(event.target.value as SurveyResponseMode)
                    }
                  >
                    <option value="anonymous">Anonyme</option>
                    <option value="identified">Identifiserte</option>
                  </select>
                </label>
              </div>
              {!liveOnly ? (
                <div className="survey-create-date-grid">
                  <label>
                    Starter
                    <input
                      type="datetime-local"
                      value={startsAt}
                      onChange={(event) => setStartsAt(event.target.value)}
                    />
                  </label>
                  <label>
                    Slutter
                    <input
                      type="datetime-local"
                      value={endsAt}
                      onChange={(event) => setEndsAt(event.target.value)}
                    />
                  </label>
                </div>
              ) : null}
              <SurveyDurationPresets
                disabled={isSaving}
                liveOnly={liveOnly}
                onDurationPreset={handleDurationPreset}
                onLiveOnlyChange={(selected) => {
                  setLiveOnly(selected);
                  setValidationError(null);
                }}
              />
              {liveOnly ? <p>Verten åpner og avslutter svaringen. Liveøkter bruker anonyme svar.</p> : null}
            </>
          )}
          {validationError ? (
            <div className="form-alert form-alert--error" role="alert">
              {validationError}
            </div>
          ) : null}
          {createSurveyDraft.isError ? (
            <div className="form-alert form-alert--error" role="alert">
              {getUserFacingErrorMessage(
                createSurveyDraft.error,
                'Kunne ikke lagre skjemaet.',
              )}
            </div>
          ) : null}
          <div className="form-actions">
            <button
              className="button button--primary"
              type="submit"
              disabled={isSaving}
            >
              <Save size={18} aria-hidden="true" />
              {isSaving ? 'Lagrer...' : liveSetup ? 'Lagre og legg til spørsmål' : 'Lagre utkast'}
            </button>
          </div>
        </form>
      </Panel>
    </div>
  );
}

function getWorkspaceScopeDescription({
  scope,
  workspaceLabel,
}: ReturnType<typeof useWorkspaceScope>) {
  return scope.type === 'personal'
    ? 'på din personlige konto'
    : `i ${workspaceLabel}`;
}

function getCreatePanelSubtitle(workspaceScope: ReturnType<typeof useWorkspaceScope>) {
  if (!workspaceScope.hasWorkspaceChoices) {
    return undefined;
  }

  return `Opprettes ${getWorkspaceScopeDescription(workspaceScope)}.`;
}

function toIsoDateTime(value: string) {
  if (!value) {
    return null;
  }

  return new Date(value).toISOString();
}

function parseDateTimeInputValue(value: string) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDateTimeInputValue(date: Date) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

function addDuration(
  startDate: Date,
  preset: SurveyDurationPreset,
) {
  const endDate = new Date(startDate);

  if ('months' in preset) {
    endDate.setMonth(endDate.getMonth() + preset.months);
    return endDate;
  }

  endDate.setDate(endDate.getDate() + preset.days);
  return endDate;
}
