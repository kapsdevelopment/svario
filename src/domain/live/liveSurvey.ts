import type {
  QuestionVisualizationColorMode,
  QuestionScaleVariant,
  QuestionType,
  ScaleValue,
  SurveyChoiceResult,
  SurveyEditor,
  SurveyPrivacySettings,
  SurveyQuestion,
  WordCloudMode,
} from '../surveys/survey';
import { getScaleStats } from '../surveys/scaleResults';
import type { ReactionCounts } from './liveReactions';

export type LiveSurveyStatus = 'lobby' | 'question' | 'closed';
export const liveTextLimit = 140;

type LiveSurveyOption = { id: string; label: string };

export type LiveSurveyQuestion = {
  id: string;
  // Older choice/scale snapshots predate the explicit question type.
  type?: QuestionType;
  prompt: string;
  description: string | null;
  wordCloudMode?: WordCloudMode | null;
  chartType: 'bar' | 'pie';
  colorMode: QuestionVisualizationColorMode;
} & (
  | { scaleVariant?: null; options: LiveSurveyOption[] }
  | { scaleVariant: QuestionScaleVariant; options: Array<LiveSurveyOption & { value: ScaleValue }> }
);

export type LiveSurveyResult = {
  step: number;
  question: LiveSurveyQuestion;
  counts: Record<string, number>;
  texts?: { text: string }[];
  pendingCount?: number;
};

type LiveSurveyState = {
  // Absent on older servers, null when reactions are switched off.
  reactionKey?: string | null;
  title: string;
  status: LiveSurveyStatus;
  step: number;
  questionCount: number;
  moderateText: boolean | null;
};

export type LiveSurveyHostState = LiveSurveyState & {
  reactionCounts?: ReactionCounts | null;
  id: string;
  surveyId: string;
  results: LiveSurveyResult[];
};

export type LiveSurveyParticipantState = LiveSurveyState & {
  question: LiveSurveyQuestion | null;
  selectedOptionId: string | null;
  textSubmitted: boolean;
  privacy: Pick<
    SurveyPrivacySettings,
    'controllerName' | 'controllerContact' | 'purpose' | 'legalBasis' | 'retentionDays' | 'respondentNotice'
  >;
};

export type LiveSurveySummary = {
  surveyId: string;
  endedAt: string | null;
  purgeAt: string;
  hasAnswers: boolean;
  id: string;
  createdAt: string;
  status: LiveSurveyStatus;
  moderateText: boolean | null;
};

// Skip an empty rehearsal when opening results, but keep it in the selector.
export function latestCompletedRound(sessions: LiveSurveySummary[]) {
  const closed = sessions.filter((session) => session.status === 'closed');
  return closed.find((session) => session.hasAnswers) ?? closed[0];
}

export type LiveSurveyModeration = {
  surveyId: string;
  title: string;
  step: number;
  closed: boolean;
  moderateText: boolean;
  prompt: string | null;
  answers: { id: string; text: string; approved: boolean }[];
};

export type LiveSurveyAnswer = { text: string } | { optionId: string };

export const defaultLiveRetentionDays = 730;

export function getLiveRetentionLabel(privacy: SurveyPrivacySettings | null) {
  const days = privacy?.enabled ? privacy.retentionDays : null;
  return days && days < defaultLiveRetentionDays ? `${days} dager` : '2 år';
}

export function getLiveSurveyEligibilityIssue(
  survey: Pick<SurveyEditor, 'status' | 'liveOnly' | 'responseMode' | 'privacySettings' | 'startsAt' | 'endsAt'> &
    { questions: SurveyQuestion[] },
) {
  if (!survey.liveOnly && survey.status !== 'published') {
    return survey.status === 'closed'
      ? 'Åpne skjemaet for nye svar før du starter en liveøkt.'
      : 'Publiser skjemaet for å kunne holde en liveøkt.';
  }
  if (survey.responseMode !== 'anonymous') {
    return 'Liveøkter krever at svarmodus er satt til anonym.';
  }
  const privacy = survey.privacySettings;
  if (privacy?.enabled && (privacy.personalDataExpected || privacy.legalBasis === 'consent')) {
    return 'Liveøkter støtter skjema uten personopplysninger eller krav om samtykke.';
  }
  if (survey.questions.length === 0 || survey.questions.length > 250) {
    return 'Liveøkter krever mellom 1 og 250 spørsmål.';
  }
  if (survey.questions.some((question) =>
    question.type !== 'free_text' &&
    question.type !== 'likert_scale' &&
    (question.type !== 'multiple_choice' || question.allowMultiple || question.options.length < 2),
  )) {
    return 'Bruk fritekst, skala eller flervalg med minst to svaralternativer og «Flere valg» avslått.';
  }
  const now = Date.now();
  if (
    (survey.startsAt && Date.parse(survey.startsAt) > now) ||
    (survey.endsAt && Date.parse(survey.endsAt) <= now)
  ) {
    return 'Liveøkten kan startes mens skjemaet er åpent for svar.';
  }
  return null;
}

export function getLiveSurveyResults({ question, counts, texts }: LiveSurveyResult) {
  if (question.type === 'free_text') {
    return { total: texts?.length ?? 0, results: [], scale: null };
  }
  const total = question.options.reduce((sum, option) => sum + (counts[option.id] ?? 0), 0);
  const results: SurveyChoiceResult[] = question.options.map((option) => {
    const count = counts[option.id] ?? 0;
    return {
      optionId: option.id,
      label: option.label,
      count,
      percentage: total === 0 ? 0 : Math.round((count / total) * 100),
    };
  });
  if (!question.scaleVariant) {
    return { total, results, scale: null };
  }

  const scaleResults = question.options.map(({ value }, index) => ({
    value,
    count: results[index].count,
    percentage: results[index].percentage,
  }));
  return {
    total,
    results,
    scale: {
      variant: question.scaleVariant,
      results: scaleResults,
      average: getScaleStats(scaleResults).average,
    },
  };
}

export function isLiveSurveyId(value: string | undefined): value is string {
  return Boolean(value && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value));
}
