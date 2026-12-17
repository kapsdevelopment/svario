import type { SurveySummary } from './survey';

export type { SurveyStatus } from './survey';

export const displayStateLabel = {
  draft: 'Utkast',
  scheduled: 'Planlagt',
  active: 'Aktiv',
  lobby: 'Venter på deltakere',
  running: 'Pågår',
  finished: 'Avsluttet',
} as const;

export type SurveyDisplayState = keyof typeof displayStateLabel;

// Publication controls who can respond. A live room has its own lifetime.
export function getSurveyDisplayState(survey: SurveySummary, now = Date.now()): SurveyDisplayState {
  if (survey.status === 'draft') return 'draft';
  if (survey.liveOnly) {
    if (survey.latestSession?.status === 'lobby') return 'lobby';
    if (survey.latestSession?.status === 'question') return 'running';
    return 'finished';
  }
  if (survey.status === 'closed' || (survey.endsAt && Date.parse(survey.endsAt) <= now)) {
    return 'finished';
  }
  if (survey.startsAt && Date.parse(survey.startsAt) > now) return 'scheduled';
  return 'active';
}

export function getSurveyStatusLabel(survey: SurveySummary) {
  return displayStateLabel[getSurveyDisplayState(survey)];
}

export function isActiveSurvey(survey: SurveySummary) {
  const state = getSurveyDisplayState(survey);
  return state === 'active' || state === 'lobby' || state === 'running';
}
