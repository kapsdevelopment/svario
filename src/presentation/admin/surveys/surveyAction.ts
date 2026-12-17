import { BarChart3, Pencil, Radio } from 'lucide-react';

import { routes } from '../../../app/routes';
import type { SurveySummary } from '../../../domain/surveys/survey';
import { getSurveyDisplayState } from '../../../domain/surveys/surveyStatus';

export function getSurveyAction(survey: SurveySummary) {
  const state = getSurveyDisplayState(survey);
  if (state === 'draft' || state === 'scheduled') {
    return { to: routes.editSurvey(survey.id), label: survey.liveOnly ? 'Rediger liveøkt' : 'Rediger skjema', Icon: Pencil };
  }
  if ((state === 'lobby' || state === 'running') && survey.latestSession) {
    return {
      to: routes.liveSurveyHost(survey.latestSession.id),
      label: state === 'lobby' ? 'Åpne liveøkt' : 'Fortsett liveøkt',
      Icon: Radio,
    };
  }
  return { to: routes.results(survey.id), label: 'Se resultater', Icon: BarChart3 };
}
