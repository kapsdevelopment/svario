import { Plus, Save } from 'lucide-react';
import { useState, type FormEvent, type Ref } from 'react';

import { getUserFacingErrorMessage } from '../../../application/errors/userFacingError';
import { liveTextLimit } from '../../../domain/live/liveSurvey';
import {
  questionScaleDefaults,
  questionScaleLimits,
  scaleOptOutLabels,
  type ScaleOptOut,
  type QuestionScaleVariant,
  type QuestionType,
  type SurveyQuestion,
  type SurveyQuestionFields,
  type SurveySection,
  type WordCloudMode,
} from '../../../domain/surveys/survey';
import { WordCloudModeSwitch } from '../WordCloudModeSwitch';

const scalePresets = [
  { label: 'Likert 1-5', min: 1, max: 5, variant: 'buttons' },
  { label: 'Likert 1-7', min: 1, max: 7, variant: 'buttons' },
  { label: 'Skala 1-4', min: 1, max: 4, variant: 'buttons' },
  { label: 'Stjerner 1-5', min: 1, max: 5, variant: 'stars' },
  { label: 'NPS 0-10', min: 0, max: 10, variant: 'nps' },
] as const;

export const defaultOptionText = 'Ja\nNei';

export type QuestionDraft = {
  type: QuestionType;
  sectionId: string | null;
  prompt: string;
  description: string;
  isRequired: boolean;
  allowMultiple: boolean;
  optionText: string;
  scaleMin: number;
  scaleMax: number;
  scaleVariant: QuestionScaleVariant;
  wordCloudMode?: WordCloudMode;
  scaleOptOut?: ScaleOptOut | null;
};

export function createQuestionDraft(question?: SurveyQuestion): QuestionDraft {
  return {
    type: question?.type ?? 'multiple_choice',
    sectionId: question?.sectionId ?? null,
    prompt: question?.prompt ?? '',
    description: question?.description ?? '',
    isRequired: question?.isRequired ?? true,
    allowMultiple: question?.allowMultiple ?? false,
    optionText: question?.type === 'multiple_choice'
      ? question.options.map((option) => option.label).join('\n')
      : defaultOptionText,
    scaleMin: question?.scaleMin ?? questionScaleDefaults.min,
    scaleMax: question?.scaleMax ?? questionScaleDefaults.max,
    scaleVariant: question?.scaleVariant ?? 'buttons',
    wordCloudMode: question?.type === 'free_text' ? question.wordCloudMode : 'answers',
    scaleOptOut: question?.scaleOptOut ?? null,
  };
}

type QuestionFormProps = {
  draft: QuestionDraft;
  liveOnly?: boolean;
  disabled: boolean;
  isSaving: boolean;
  sections?: SurveySection[];
  promptRef?: Ref<HTMLInputElement>;
  original?: SurveyQuestion;
  onChange: (draft: QuestionDraft) => void;
  onSave: (fields: SurveyQuestionFields) => Promise<void>;
  onCancel?: () => void;
};

export function QuestionForm({
  draft, liveOnly, disabled, isSaving, sections, promptRef, original, onChange, onSave, onCancel,
}: QuestionFormProps) {
  const [error, setError] = useState<string | null>(null);
  const [customScale, setCustomScale] = useState(false);
  const { type, scaleMin, scaleMax, scaleVariant } = draft;
  const isChoice = type === 'multiple_choice';
  const isScale = type === 'likert_scale';
  const discardsOptions = !isChoice && (
    original?.type === 'multiple_choice' ||
    (draft.optionText !== defaultOptionText && draft.optionText.trim().length > 0)
  );
  const locked = disabled || isSaving;
  const preset = scalePresets.find((item) =>
    item.min === scaleMin && item.max === scaleMax && item.variant === scaleVariant,
  );

  function change(fields: Partial<QuestionDraft>) {
    setError(null);
    onChange({ ...draft, ...fields });
  }

  function selectPreset(label: string) {
    const next = scalePresets.find((item) => item.label === label);
    setCustomScale(!next);
    change(next
      ? { scaleMin: next.min, scaleMax: next.max, scaleVariant: next.variant }
      : { scaleVariant: 'buttons' });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    const optionLabels = isChoice
      ? draft.optionText.split('\n').map((line) => line.trim()).filter(Boolean)
      : [];
    if (new Set(optionLabels).size !== optionLabels.length) {
      setError('Svaralternativene må være ulike.');
      return;
    }
    if (optionLabels.some((label) => label.length > 250)) {
      setError('Hvert svaralternativ kan ha maks 250 tegn.');
      return;
    }

    setError(null);
    try {
      await onSave({
        type,
        prompt: draft.prompt,
        description: draft.description,
        isRequired: draft.isRequired,
        allowMultiple: isChoice && draft.allowMultiple,
        scaleMin: isScale ? scaleMin : null,
        scaleMax: isScale ? scaleMax : null,
        scaleVariant: isScale ? scaleVariant : null,
        scaleOptOut: isScale ? draft.scaleOptOut ?? null : null,
        ...(type === 'free_text' ? { wordCloudMode: draft.wordCloudMode ?? 'answers' } : {}),
        optionLabels,
      });
      setCustomScale(false);
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, 'Kunne ikke lagre spørsmålet. Prøv igjen.'));
    }
  }

  return (
    <form
      className="form-stack question-form"
      onSubmit={submit}
      aria-label={original ? 'Rediger spørsmål' : 'Legg til spørsmål'}
    >
      <div className={sections?.length ? 'form-grid' : 'form-grid form-grid--two'}>
        <label>
          Spørsmålstype
          <select
            value={type}
            disabled={locked}
            onChange={(event) => change({ type: event.target.value as QuestionType })}
          >
            <option value="multiple_choice">Flervalg</option>
            <option value="free_text">{liveOnly ? 'Fritekst (ordsky)' : 'Fritekst'}</option>
            <option value="likert_scale">Skala/rating</option>
          </select>
        </label>
        {sections?.length ? (
          <label>
            Seksjon
            <select
              value={draft.sectionId ?? ''}
              disabled={locked}
              onChange={(event) => change({ sectionId: event.target.value || null })}
            >
              <option value="">Uten seksjon</option>
              {sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.title ?? 'Uten tittel'}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          Spørsmål
          {original ? (
            <textarea
              autoFocus
              className="question-form__prompt"
              rows={3}
              maxLength={500}
              value={draft.prompt}
              disabled={locked}
              onChange={(event) => change({ prompt: event.target.value })}
            />
          ) : (
            <input
              ref={promptRef}
              type="text"
              maxLength={500}
              value={draft.prompt}
              disabled={locked}
              placeholder={liveOnly && type === 'free_text' ? 'Hva tar du med deg fra dagen?' : 'Hva bør vi prioritere neste kvartal?'}
              onChange={(event) => change({ prompt: event.target.value })}
            />
          )}
        </label>
      </div>
      {type === 'free_text' ? (
        <div className="question-form__cloud">
          <strong>Ordsky</strong>
          <WordCloudModeSwitch
            mode={draft.wordCloudMode ?? 'answers'}
            disabled={locked}
            onChange={(wordCloudMode) => change({ wordCloudMode })}
          />
          <p>
            {draft.wordCloudMode === 'words'
              ? '«Godt samarbeid» telles som to ord. Vanlige småord filtreres bort.'
              : '«Godt samarbeid» vises samlet. Like svar vises større.'}
            {liveOnly ? ` Hver deltaker kan skrive inntil ${liveTextLimit} tegn.` : ''}
          </p>
        </div>
      ) : null}
      <label>
        Beskrivelse
        <textarea
          rows={3}
          maxLength={1000}
          value={draft.description}
          disabled={locked}
          placeholder="Valgfri kontekst til respondenten"
          onChange={(event) => change({ description: event.target.value })}
        />
      </label>
      {isChoice ? (
        <label>
          Alternativer
          <textarea
            rows={4}
            value={draft.optionText}
            disabled={locked}
            onChange={(event) => change({ optionText: event.target.value })}
          />
        </label>
      ) : null}
      {isScale ? (
        <div className="form-grid question-form__scale">
          <label>
            Hurtigvalg
            <select
              value={customScale || !preset ? 'custom' : preset.label}
              disabled={locked}
              onChange={(event) => selectPreset(event.target.value)}
            >
              {scalePresets.map((item) => (
                <option key={item.label}>{item.label}</option>
              ))}
              <option value="custom">Egendefinert</option>
            </select>
          </label>
          {(['scaleMin', 'scaleMax'] as const).map((key) => (
            <label key={key}>
              {key === 'scaleMin' ? 'Fra' : 'Til'}
              <input
                type="number"
                min={questionScaleLimits.min}
                max={questionScaleLimits.max}
                value={draft[key]}
                disabled={locked || scaleVariant !== 'buttons'}
                onChange={(event) => {
                  if (event.target.value !== '') change({ [key]: event.target.valueAsNumber });
                }}
              />
            </label>
          ))}
        </div>
      ) : null}
      <div className="checkbox-row">
        <label>
          <input
            type="checkbox"
            checked={draft.isRequired}
            disabled={locked}
            onChange={(event) => change({ isRequired: event.target.checked })}
          />
          Påkrevd
        </label>
        {isScale ? (
          <div className="question-form__opt-out">
            <label>
              <input
                type="checkbox"
                checked={Boolean(draft.scaleOptOut)}
                disabled={locked}
                onChange={(event) => change({ scaleOptOut: event.target.checked ? 'dont_know' : null })}
              />
              <span className={draft.scaleOptOut ? 'sr-only' : undefined}>
                Tillat «{scaleOptOutLabels[draft.scaleOptOut ?? 'dont_know']}»
              </span>
            </label>
            {draft.scaleOptOut ? (
              <select
                aria-label="Svaralternativ uten tallverdi"
                value={draft.scaleOptOut}
                disabled={locked}
                onChange={(event) => change({ scaleOptOut: event.target.value as ScaleOptOut })}
              >
                {Object.entries(scaleOptOutLabels).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            ) : null}
          </div>
        ) : null}
        {isChoice ? (
          <label>
            <input
              type="checkbox"
              checked={draft.allowMultiple}
              disabled={locked}
              onChange={(event) => change({ allowMultiple: event.target.checked })}
            />
            Flere valg
          </label>
        ) : null}
      </div>
      {discardsOptions ? (
        <div className="form-alert form-alert--info" role="status">
          Svaralternativene fjernes når du lagrer spørsmålet.
        </div>
      ) : null}
      {error ? <div className="form-alert form-alert--error" role="alert">{error}</div> : null}
      <div className="form-actions">
        {onCancel ? (
          <button className="button button--secondary" type="button" disabled={isSaving} onClick={onCancel}>
            Avbryt
          </button>
        ) : null}
        <button className="button button--primary" type="submit" disabled={locked}>
          {original ? <Save size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
          {isSaving ? 'Lagrer...' : original ? 'Lagre endringer' : 'Lagre spørsmål'}
        </button>
      </div>
    </form>
  );
}
