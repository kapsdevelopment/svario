// @vitest-environment node
import { strFromU8, unzipSync } from 'fflate';
import { parse } from 'papaparse';
import { expect, it } from 'vitest';

import { buildSurveyResultsCsv, createSurveyResultsCsvFileName } from '../../src/application/surveys/exportSurveyResultsCsv';
import { buildSurveyResultsDocx, createSurveyResultsDocxFileName } from '../../src/application/surveys/exportSurveyResultsDocx';
import { buildSurveyResultsPdf, createSurveyResultsPdfFileName } from '../../src/application/surveys/exportSurveyResultsPdf';
import { buildSurveyResultsPptx, createSurveyResultsPptxFileName } from '../../src/application/surveys/exportSurveyResultsPptx';
import type { SurveyResults } from '../../src/domain/surveys/survey';

const submittedAt = '2026-12-12T12:00:00Z';
const respondentToken = '0123456789abcdef0123456789abcdef';

function surveyResults(text: string): SurveyResults {
  return {
    id: 'survey', title: 'Møte', slug: respondentToken, description: null, status: 'closed',
    ownerAccountId: 'owner', workspaceId: null, visibility: 'private', repeatedFromSurveyId: null,
    responseMode: 'identified', liveOnly: false, createdAt: submittedAt, updatedAt: submittedAt,
    startsAt: null, endsAt: null, publishedAt: submittedAt, privacySettings: null, sections: [],
    responseCount: 1, lastSubmittedAt: submittedAt,
    responses: [{
      id: 'response', submittedAt, respondentName: 'Åse', respondentEmail: 'ase@example.test',
      answers: [{ questionId: 'q', freeText: text, likertValue: null, scaleOptOut: null, optionIds: [] }],
    }],
    questionResults: [{
      question: {
        id: 'q', surveyId: 'survey', sectionId: null, prompt: 'Hvordan gikk det?', description: null,
        type: 'free_text', scaleMin: null, scaleMax: null, scaleOptOut: null, scaleVariant: null,
        allowMultiple: false, sortOrder: 0, isRequired: false, options: [], wordCloudMode: 'answers',
        visualizationType: 'word_cloud', visualizationColorMode: 'muted',
      },
      answeredCount: 1, skippedCount: 0, choiceResults: [], likertAverage: null, likertResults: [],
      freeTextResults: [{ answerId: 'a', responseId: 'response', submittedAt, respondentLabel: 'Åse', text }],
    }],
  };
}

function csvRows(results: SurveyResults) {
  const csv = parse<string[]>(buildSurveyResultsCsv(results), { delimiter: ',' });
  expect(csv.errors).toEqual([]);
  return csv.data;
}

it.each(['=1+1', '+12', '-1', '@tekst', '\ttekst', '\rtekst', '\ntekst', '  =1\nny linje', '＝1'])(
  'exports formula-like answers as text in CSV only (%j)',
  (text) => {
    const results = surveyResults(text);
    expect(csvRows(results)[1]).toEqual(['response', submittedAt, 'Åse', 'ase@example.test', "'" + text]);
    expect(results.responses[0].answers[0].freeText).toBe(text);
  },
);

it('protects identity fields and preserves quotes, commas, line breaks and Norwegian text', () => {
  const text = 'Blå, "grønn"\neller rød';
  const results = surveyResults(text);
  results.responses[0].respondentName = '+Åse';
  results.responses[0].respondentEmail = '=ase@example.test';
  expect(csvRows(results)[1]).toEqual(['response', submittedAt, "'+Åse", "'=ase@example.test", text]);
  results.responseMode = 'anonymous';
  expect(csvRows(results)).toEqual([
    ['response_id', 'submitted_at', 'Q1: Hvordan gikk det?'],
    ['response', submittedAt, text],
  ]);
});

it('does not expose respondent tokens in file names or CSV', () => {
  const results = surveyResults('God stemning');
  for (const name of [createSurveyResultsCsvFileName, createSurveyResultsDocxFileName,
    createSurveyResultsPdfFileName, createSurveyResultsPptxFileName]) {
    expect(name(results)).not.toContain(respondentToken);
  }
  expect(buildSurveyResultsCsv(results)).not.toContain(respondentToken);
});

it('writes a PDF with the survey title and question', async () => {
  const pdf = buildSurveyResultsPdf(surveyResults('God stemning'));
  expect(pdf.type).toBe('application/pdf');
  const content = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
  expect(content).toMatch(/^%PDF-/);
  expect(content).toContain('Møte');
  expect(content).not.toContain(respondentToken);
  expect(content).toContain('Hvordan gikk det?');
});

it.each([
  ['Word', buildSurveyResultsDocx, 'word/document.xml'],
  ['PowerPoint', buildSurveyResultsPptx, 'ppt/slides/slide3.xml'],
] as const)('writes the question, answer and word cloud to %s', async (_, build, part) => {
  const file = await build(surveyResults('God stemning'));
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  for (const [name, entry] of Object.entries(entries)) {
    if (name.endsWith('.xml')) expect(strFromU8(entry)).not.toContain(respondentToken);
  }
  const xml = strFromU8(entries[part]);
  expect(xml).toContain('Hvordan gikk det?');
  expect(xml).toContain('God stemning');
  const svg = Object.keys(entries).find((name) => name.endsWith('.svg'));
  expect(svg).toBeDefined();
  expect(strFromU8(entries[svg!])).toContain('God stemning');
});
