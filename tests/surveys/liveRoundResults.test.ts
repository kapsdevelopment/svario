import { expect, it } from 'vitest';

import {
  getLiveRetentionLabel,
  getLiveSurveyEligibilityIssue,
  latestCompletedRound,
  type LiveSurveySummary,
} from '../../src/domain/live/liveSurvey';
import { getSurveyStatusLabel, isActiveSurvey } from '../../src/domain/surveys/surveyStatus';
import type { SurveySummary } from '../../src/domain/surveys/survey';

const finished: LiveSurveySummary = {
  id: 'previous', surveyId: 'survey', createdAt: '2026-12-17T18:00:00Z',
  endedAt: '2026-12-17T18:30:00Z', purgeAt: '2027-01-16T18:00:00Z',
  status: 'closed', hasAnswers: true, moderateText: true,
};

it('defaults to the latest round with visible answers, skipping a lobby and an empty rehearsal', () => {
  const empty = { ...finished, id: 'empty', hasAnswers: false };
  const active = { ...finished, id: 'active', status: 'lobby' as const, endedAt: null };
  expect(latestCompletedRound([active, empty, finished, { ...finished, id: 'old' }])).toBe(finished);
  expect(latestCompletedRound([active, empty])).toBe(empty);
  expect(latestCompletedRound([active])).toBeUndefined();
  expect(latestCompletedRound([])).toBeUndefined();
});

it('does not count a completed live room, an expired link or a manually closed survey as active', () => {
  const survey: SurveySummary = {
    id: 'survey', slug: 'survey', title: 'Skimmer', status: 'published', liveOnly: true,
    ownerAccountId: 'owner', workspaceId: null, visibility: 'private', description: null,
    repeatedFromSurveyId: null, responseMode: 'anonymous', createdAt: '', updatedAt: '',
    publishedAt: null, startsAt: null, endsAt: null, latestSession: finished,
  };
  for (const item of [
    survey, { ...survey, liveOnly: false, endsAt: '2020-01-01' },
    { ...survey, liveOnly: false, status: 'closed' as const },
  ]) {
    expect(isActiveSurvey(item)).toBe(false);
    expect(getSurveyStatusLabel(item)).toBe('Avsluttet');
  }
});

it('allows a closed live-only survey to start a new round without opening a public link', () => {
  const survey: Parameters<typeof getLiveSurveyEligibilityIssue>[0] = {
    status: 'closed', liveOnly: true, responseMode: 'anonymous', privacySettings: null,
    startsAt: null, endsAt: null,
    questions: [{
      id: 'q', surveyId: 's', sectionId: null, prompt: 'Hva tar du med deg?', description: null,
      type: 'free_text', scaleMin: null, scaleMax: null, scaleOptOut: null, scaleVariant: null,
      allowMultiple: false, sortOrder: 0, isRequired: false, options: [], wordCloudMode: 'answers',
      visualizationType: 'word_cloud', visualizationColorMode: 'muted',
    }],
  };
  expect(getLiveSurveyEligibilityIssue(survey)).toBeNull();
  expect(getLiveSurveyEligibilityIssue({ ...survey, liveOnly: false })).toMatch(/Åpne skjemaet/);
  expect(getLiveSurveyEligibilityIssue({ ...survey, responseMode: 'identified' })).toMatch(/anonym/);
  expect(getLiveRetentionLabel(null)).toBe('2 år');
});
