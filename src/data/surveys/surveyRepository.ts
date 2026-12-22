import {
  getQuestionScaleValues,
  questionScaleDefaults,
  questionScaleLimits,
  type AddSurveySectionInput,
  type AddSurveyQuestionInput,
  type CreateSurveyDraftInput,
  type MoveSurveyQuestionInput,
  type PublishedSurvey,
  type QuestionScaleVariant,
  type QuestionVisualizationType,
  type QuestionType,
  type ReorderSurveyQuestionsInput,
  type SubmitSurveyResponseInput,
  type SurveyEditor,
  type SurveyFreeTextResult,
  type SurveyPrivacySettings,
  type SurveyPublicationAction,
  type SurveyRetentionWarning,
  type SurveyLikertResult,
  type SurveyQuestion,
  type SurveyQuestionFields,
  type SurveyQuestionOption,
  type SurveyQuestionResult,
  type SurveyResponseAnswerResult,
  type SurveyResponseResult,
  type SurveyResults,
  type SurveySection,
  type SurveySummary,
  type UpdateSurveyBasicInfoInput,
  type UpdateSurveyQuestionInput,
  type UpdateSurveyVisibilityInput,
  type UpsertSurveyPrivacySettingsInput,
  type UpdateQuestionVisualizationInput,
} from '../../domain/surveys/survey';
import { getScaleStats } from '../../domain/surveys/scaleResults';
import { publicSupabase, supabase } from '../supabase/client';
import type { Json, Tables, TablesInsert, TablesUpdate } from '../supabase/database.types';

type SurveyRow = Pick<
  Tables<'surveys'>,
  | 'id'
  | 'owner_account_id'
  | 'workspace_id'
  | 'visibility'
  | 'repeated_from_survey_id'
  | 'title'
  | 'description'
  | 'slug'
  | 'status'
  | 'response_mode'
  | 'live_only'
  | 'starts_at'
  | 'ends_at'
  | 'published_at'
  | 'closed_at'
  | 'created_at'
  | 'updated_at'
>;

type QuestionRow = Pick<
  Tables<'questions'>,
  | 'id'
  | 'survey_id'
  | 'section_id'
  | 'type'
  | 'prompt'
  | 'description'
  | 'is_required'
  | 'allow_multiple'
  | 'scale_min'
  | 'scale_max'
  | 'scale_variant'
  | 'scale_opt_out'
  | 'sort_order'
  | 'visualization_type'
  | 'word_cloud_mode'
  | 'visualization_color_mode'
>;

type SectionRow = Pick<
  Tables<'survey_sections'>,
  'id' | 'survey_id' | 'title' | 'description' | 'sort_order'
>;

type SurveyPrivacySettingsRow = Pick<
  Tables<'survey_privacy_settings'>,
  | 'survey_id'
  | 'enabled'
  | 'personal_data_expected'
  | 'controller_name'
  | 'controller_contact'
  | 'purpose'
  | 'legal_basis'
  | 'legal_basis_note'
  | 'consent_text'
  | 'retention_days'
  | 'retention_action'
  | 'respondent_notice'
  | 'created_at'
  | 'updated_at'
>;

type QuestionOptionRow = Pick<
  Tables<'question_options'>,
  'id' | 'question_id' | 'label' | 'value' | 'sort_order'
>;

type SurveyResponseRow = Pick<
  Tables<'survey_responses'>,
  | 'id'
  | 'survey_id'
  | 'response_mode'
  | 'respondent_name'
  | 'respondent_email'
  | 'submitted_at'
>;

type SurveyResponseRetentionRow = Pick<
  Tables<'survey_responses'>,
  'survey_id' | 'retention_due_at'
>;

type ListMySurveysInput = {
  workspaceId: string | null;
};

type AnswerRow = Pick<
  Tables<'answers'>,
  'id' | 'response_id' | 'question_id' | 'free_text' | 'likert_value' | 'scale_opt_out'
>;

type AnswerOptionRow = Pick<
  Tables<'answer_options'>,
  'answer_id' | 'option_id'
>;

const surveySummarySelect =
  'id, owner_account_id, workspace_id, visibility, repeated_from_survey_id, title, description, slug, status, response_mode, live_only, starts_at, ends_at, published_at, closed_at, created_at, updated_at';
const surveyPrivacySettingsSelect =
  'survey_id, enabled, personal_data_expected, controller_name, controller_contact, purpose, legal_basis, legal_basis_note, consent_text, retention_days, retention_action, respondent_notice, created_at, updated_at';
const sectionSelect = 'id, survey_id, title, description, sort_order';
const questionSelect =
  'id, survey_id, section_id, type, prompt, description, is_required, allow_multiple, scale_min, scale_max, scale_variant, scale_opt_out, sort_order, word_cloud_mode, visualization_type, visualization_color_mode';
const questionOptionSelect = 'id, question_id, label, value, sort_order';
const surveyResponseSelect =
  'id, survey_id, response_mode, respondent_name, respondent_email, submitted_at';
const answerSelect = 'id, response_id, question_id, free_text, likert_value, scale_opt_out';
const answerOptionSelect = 'answer_id, option_id';

export async function listMySurveys(
  input?: ListMySurveysInput,
): Promise<SurveySummary[]> {
  const client = requireSurveyClient();
  let query = client
    .from('surveys')
    .select(surveySummarySelect)
    .order('updated_at', { ascending: false });

  if (input) {
    query =
      input.workspaceId === null
        ? query.is('workspace_id', null)
        : query.eq('workspace_id', input.workspaceId);
  }

  const { data, error } = await query;

  if (error) {
    throw error;
  }

  return (data ?? []).map(mapSurveySummary);
}

export async function listSurveyRetentionWarnings(
  surveyIds: string[],
  windowDays = 10,
): Promise<SurveyRetentionWarning[]> {
  if (surveyIds.length === 0) {
    return [];
  }

  const client = requireSurveyClient();
  const dueBefore = new Date();
  dueBefore.setDate(dueBefore.getDate() + windowDays);

  const { data, error } = await client
    .from('survey_responses')
    .select('survey_id, retention_due_at')
    .in('survey_id', surveyIds)
    .not('retention_due_at', 'is', null)
    .lte('retention_due_at', dueBefore.toISOString())
    .order('retention_due_at', { ascending: true });

  if (error) {
    throw error;
  }

  return mapSurveyRetentionWarnings(data ?? []);
}

export async function createSurveyDraft(
  input: CreateSurveyDraftInput,
): Promise<SurveySummary> {
  const client = requireSurveyClient();
  const title = input.title.trim();

  if (!title) {
    throw new Error('Skjemaet må ha en tittel.');
  }

  const { data, error } = await client.rpc('create_survey_draft', {
    p_workspace_id: input.workspaceId,
    p_visibility: input.visibility,
    p_title: title,
    p_description: normalizeOptionalText(input.description),
    p_slug: createSurveySlug(title),
    p_response_mode: input.responseMode,
    p_live_only: input.liveOnly,
    p_starts_at: input.startsAt,
    p_ends_at: input.endsAt,
  });

  if (error) {
    throw error;
  }

  if (!data) {
    throw new Error('Kunne ikke lagre skjemaet.');
  }

  return mapSurveySummary(data);
}

export async function getSurveyEditor(surveyId: string): Promise<SurveyEditor | null> {
  const client = requireSurveyClient();

  const { data: survey, error: surveyError } = await client
    .from('surveys')
    .select(surveySummarySelect)
    .eq('id', surveyId)
    .maybeSingle();

  // RLS hides the row after revocation. A null result replaces any cached
  // editor or answers, whereas throwing would retain the last successful data.
  if (surveyError?.code === '42501') return null;
  if (surveyError) {
    throw surveyError;
  }
  if (!survey) return null;

  const { data: sections, error: sectionsError } = await client
    .from('survey_sections')
    .select(sectionSelect)
    .eq('survey_id', surveyId)
    .order('sort_order', { ascending: true });

  if (sectionsError) {
    throw sectionsError;
  }

  const { data: questions, error: questionsError } = await client
    .from('questions')
    .select(`${questionSelect}, updated_at`)
    .eq('survey_id', surveyId)
    .order('sort_order', { ascending: true });

  if (questionsError) {
    throw questionsError;
  }

  const questionIds = (questions ?? []).map((question) => question.id);
  const options = await listQuestionOptions(questionIds);
  const responseCount = await countSurveyResponses(surveyId);
  const privacySettings = await getSurveyPrivacySettings(surveyId);

  return {
    ...mapSurveySummary(survey),
    sections: (sections ?? []).map(mapSection),
    questions: (questions ?? []).map((question) => ({
      ...mapQuestion(question, options.get(question.id) ?? []),
      updatedAt: question.updated_at,
    })),
    privacySettings,
    responseCount,
  };
}

export async function publishSurvey(surveyId: string): Promise<SurveySummary> {
  const client = requireSurveyClient();
  const { data, error } = await client.rpc('publish_survey', {
    p_survey_id: surveyId,
  });

  if (error) {
    throw error;
  }

  if (!data) {
    throw new Error('Kunne ikke publisere skjemaet.');
  }

  return mapSurveySummary(data);
}

export async function listSurveyPublicationActions(
  surveyIds: string[],
): Promise<Partial<Record<string, SurveyPublicationAction>>> {
  const { data, error } = await requireSurveyClient().rpc('list_survey_publication_actions', {
    p_survey_ids: surveyIds,
  });

  if (error) throw new Error(error.message);

  const actions: Partial<Record<string, SurveyPublicationAction>> = {};
  for (const row of data) {
    if (row.action === 'unpublish' || row.action === 'close' || row.action === 'reopen') {
      actions[row.survey_id] = row.action;
    }
  }
  return actions;
}

export async function changeSurveyPublication(surveyId: string, action: SurveyPublicationAction) {
  const client = requireSurveyClient();
  const { error } = action === 'reopen'
    ? await client.rpc('reopen_survey', { p_survey_id: surveyId })
    : await client.rpc('stop_survey_publication', { p_survey_id: surveyId, p_action: action });

  if (error) throw new Error(error.message);
}

export async function updateSurveyBasicInfo(
  input: UpdateSurveyBasicInfoInput,
): Promise<SurveySummary> {
  const client = requireSurveyClient();
  const title = input.title.trim();

  if (!title) {
    throw new Error('Skjemaet må ha en tittel.');
  }

  const payload: TablesUpdate<'surveys'> = {
    title,
    description: normalizeOptionalText(input.description),
    response_mode: input.responseMode,
    live_only: input.liveOnly,
    starts_at: input.startsAt,
    ends_at: input.endsAt,
  };

  const { data, error } = await client
    .from('surveys')
    .update(payload)
    .eq('id', input.surveyId)
    .select(surveySummarySelect)
    .single();

  if (error) {
    throw error;
  }

  return mapSurveySummary(data);
}

export async function updateSurveyVisibility(
  input: UpdateSurveyVisibilityInput,
): Promise<SurveySummary> {
  const client = requireSurveyClient();
  const payload: TablesUpdate<'surveys'> = {
    visibility: input.visibility,
  };

  const { data, error } = await client
    .from('surveys')
    .update(payload)
    .eq('id', input.surveyId)
    .select(surveySummarySelect)
    .single();

  if (error) {
    throw error;
  }

  return mapSurveySummary(data);
}

export async function updateSurveyPrivacySettings(
  input: UpsertSurveyPrivacySettingsInput,
): Promise<SurveyPrivacySettings> {
  const client = requireSurveyClient();
  const { data, error } = await client
    .rpc('update_survey_privacy_settings', {
      p_survey_id: input.surveyId,
      p_enabled: input.enabled,
      p_personal_data_expected: input.personalDataExpected,
      p_controller_name: input.controllerName,
      p_controller_contact: input.controllerContact,
      p_purpose: input.purpose,
      p_legal_basis: input.legalBasis,
      p_legal_basis_note: input.legalBasisNote,
      p_consent_text: input.consentText,
      p_retention_days: input.retentionDays,
      p_retention_action: input.retentionAction,
      p_respondent_notice: input.respondentNotice,
      p_retention_change_reason: input.retentionChangeReason ?? null,
    });

  if (error) {
    throw error;
  }

  return mapSurveyPrivacySettings(data);
}

export async function getPublishedSurveyBySlug(
  slug: string,
): Promise<PublishedSurvey> {
  const client = requirePublicSurveyClient();
  const normalizedSlug = slug.trim().toLocaleLowerCase('nb-NO');

  const { data: survey, error: surveyError } = await client
    .from('surveys')
    .select(
      'id, title, description, slug, status, response_mode, starts_at, ends_at, published_at',
    )
    .eq('slug', normalizedSlug)
    .single();

  if (surveyError) {
    throw surveyError;
  }

  const { data: sections, error: sectionsError } = await client
    .from('survey_sections')
    .select(sectionSelect)
    .eq('survey_id', survey.id)
    .order('sort_order', { ascending: true });

  if (sectionsError) {
    throw sectionsError;
  }

  const { data: questions, error: questionsError } = await client
    .from('questions')
    .select(questionSelect)
    .eq('survey_id', survey.id)
    .order('sort_order', { ascending: true });

  if (questionsError) {
    throw questionsError;
  }

  const questionIds = (questions ?? []).map((question) => question.id);
  const options = await listQuestionOptions(questionIds, client);
  const privacySettings = await getSurveyPrivacySettings(survey.id, client);

  return {
    id: survey.id,
    ownerAccountId: null,
    workspaceId: null,
    visibility: 'private',
    repeatedFromSurveyId: null,
    title: survey.title,
    description: survey.description,
    slug: survey.slug,
    status: survey.status,
    responseMode: survey.response_mode,
    startsAt: survey.starts_at,
    endsAt: survey.ends_at,
    publishedAt: survey.published_at,
    sections: (sections ?? []).map(mapSection),
    questions: (questions ?? []).map((question) =>
      mapQuestion(question, options.get(question.id) ?? []),
    ),
    privacySettings,
  };
}

export async function submitSurveyResponse(
  input: SubmitSurveyResponseInput,
): Promise<string> {
  const client = requirePublicSurveyClient();
  const { data, error } = await client.rpc('submit_survey_response', {
    p_survey_slug: input.surveySlug,
    p_answers: input.answers.map((answer) => ({
      questionId: answer.questionId,
      freeText: answer.freeText ?? null,
      likertValue: answer.likertValue ?? null,
      ...(answer.scaleOptOut ? { scaleOptOut: answer.scaleOptOut } : {}),
      optionIds: answer.optionIds ?? [],
    })) as Json,
    p_respondent_name: normalizeOptionalText(input.respondentName),
    p_respondent_email: normalizeOptionalText(input.respondentEmail),
    p_metadata: (input.metadata ?? {}) as Json,
    p_privacy_consent_given: input.privacyConsentGiven ?? false,
  });

  if (error) {
    throw error;
  }

  return data;
}

export async function getSurveyResults(surveyId: string): Promise<SurveyResults | null> {
  const editor = await getSurveyEditor(surveyId);
  if (!editor) return null;
  const responses = await listSurveyResponses(surveyId);
  const responseIds = responses.map((response) => response.id);
  const answers = await listAnswers(responseIds);
  const answerIds = answers.map((answer) => answer.id);
  const answerOptions = await listAnswerOptions(answerIds);
  const { questions, ...survey } = editor;

  return {
    ...survey,
    responseCount: responses.length,
    lastSubmittedAt: responses[0]?.submitted_at ?? null,
    responses: buildResponseResults(responses, answers, answerOptions),
    questionResults: buildQuestionResults(questions, responses, answers, answerOptions),
  };
}

export async function addSurveySection(
  input: AddSurveySectionInput,
): Promise<SurveySection> {
  const client = requireSurveyClient();
  const title = input.title.trim();

  if (!title) {
    throw new Error('Seksjonen må ha en tittel.');
  }

  const { data, error } = await client
    .from('survey_sections')
    .insert({
      survey_id: input.surveyId,
      title,
      description: normalizeOptionalText(input.description),
      sort_order: await getNextSectionSortOrder(input.surveyId),
    })
    .select(sectionSelect)
    .single();

  if (error) {
    throw error;
  }

  return mapSection(data);
}

export async function deleteSurveySection(sectionId: string): Promise<void> {
  const client = requireSurveyClient();
  const { error } = await client
    .from('survey_sections')
    .delete()
    .eq('id', sectionId);

  if (error) {
    throw error;
  }
}

export async function deleteSurvey(surveyId: string): Promise<void> {
  const client = requireSurveyClient();
  const { error } = await client.rpc('delete_survey', {
    p_survey_id: surveyId,
  });

  if (error) {
    throw error;
  }
}

export async function repeatSurveyOnce(surveyId: string): Promise<string> {
  const client = requireSurveyClient();
  const { data, error } = await client.rpc('repeat_survey_once', {
    p_survey_id: surveyId,
  });

  if (error) {
    throw error;
  }

  return data;
}

function normalizeQuestionFields(input: SurveyQuestionFields) {
  const prompt = input.prompt.trim();

  if (!prompt) {
    throw new Error('Spørsmålet må ha en tekst.');
  }

  const optionLabels =
    input.type === 'multiple_choice' ? normalizeOptionLabels(input.optionLabels) : [];

  if (input.type === 'multiple_choice' && optionLabels.length < 2) {
    throw new Error('Flervalgsspørsmål må ha minst to alternativer.');
  }

  const scaleVariant =
    input.type === 'likert_scale'
      ? normalizeQuestionScaleVariant(input.scaleVariant)
      : null;
  const scale =
    input.type === 'likert_scale'
      ? normalizeQuestionScale(
          input.scaleMin,
          input.scaleMax,
          scaleVariant ?? 'buttons',
        )
      : { scaleMin: null, scaleMax: null };

  return {
    type: input.type,
    prompt,
    description: normalizeOptionalText(input.description),
    is_required: input.isRequired,
    allow_multiple: input.type === 'multiple_choice' ? input.allowMultiple : false,
    scale_min: scale.scaleMin,
    scale_max: scale.scaleMax,
    scale_variant: scaleVariant,
    scale_opt_out: input.type === 'likert_scale' ? input.scaleOptOut ?? null : null,
    optionLabels,
  };
}

export async function updateSurveyQuestion(input: UpdateSurveyQuestionInput): Promise<void> {
  const client = requireSurveyClient();
  const fields = normalizeQuestionFields(input);
  const { error } = await client.rpc('update_survey_question', {
    p_survey_id: input.surveyId,
    p_question_id: input.questionId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_type: fields.type,
    p_prompt: fields.prompt,
    p_description: fields.description,
    p_is_required: fields.is_required,
    p_allow_multiple: fields.allow_multiple,
    p_scale_min: fields.scale_min,
    p_scale_max: fields.scale_max,
    p_scale_variant: fields.scale_variant,
    p_scale_opt_out: fields.scale_opt_out,
    ...(input.type === 'free_text' && input.wordCloudMode ? { p_word_cloud_mode: input.wordCloudMode } : {}),
    p_options: fields.optionLabels.map((label) => ({ label, value: createOptionValue(label) })),
  });

  if (error?.code === 'PGRST202') {
    throw new Error(
      'Endringene er ikke lagret. Serveren støtter ikke redigering av spørsmål ennå.',
    );
  }
  if (error) {
    throw new Error(error.message);
  }
}

export async function addSurveyQuestion(
  input: AddSurveyQuestionInput,
): Promise<SurveyQuestion> {
  const client = requireSurveyClient();
  const { optionLabels, ...fields } = normalizeQuestionFields(input);
  const sortOrder = await getNextQuestionSortOrder(input.surveyId);
  const questionPayload: TablesInsert<'questions'> = {
    survey_id: input.surveyId,
    section_id: input.sectionId,
    ...fields,
    sort_order: sortOrder,
    ...(input.type === 'free_text' ? { word_cloud_mode: input.wordCloudMode ?? 'answers' } : {}),
    visualization_type: getDefaultQuestionVisualizationType(input.type),
    visualization_color_mode: 'muted',
  };

  const { data: question, error: questionError } = await client
    .from('questions')
    .insert(questionPayload)
    .select(questionSelect)
    .single();

  if (questionError) {
    throw questionError;
  }

  try {
    const options = await insertQuestionOptions(question.id, optionLabels);
    return mapQuestion(question, options);
  } catch (error) {
    await client.from('questions').delete().eq('id', question.id);
    throw error;
  }
}

export async function deleteSurveyQuestion(questionId: string): Promise<void> {
  const client = requireSurveyClient();
  const { error } = await client.from('questions').delete().eq('id', questionId);

  if (error) {
    throw error;
  }
}

export async function reorderSurveyQuestions(
  input: ReorderSurveyQuestionsInput,
): Promise<void> {
  const client = requireSurveyClient();
  const { error } = await client.rpc('reorder_survey_questions', {
    p_survey_id: input.surveyId,
    p_section_id: input.sectionId,
    p_question_ids: input.questionIds,
  });

  if (error) {
    throw error;
  }
}

export async function moveSurveyQuestion(
  input: MoveSurveyQuestionInput,
): Promise<void> {
  const client = requireSurveyClient();
  const { error } = await client.rpc('move_survey_question', {
    p_survey_id: input.surveyId,
    p_question_id: input.questionId,
    p_source_section_id: input.sourceSectionId,
    p_target_section_id: input.targetSectionId,
    p_source_question_ids: input.sourceQuestionIds,
    p_target_question_ids: input.targetQuestionIds,
  });

  if (error) {
    throw error;
  }
}

export async function updateQuestionVisualization(
  input: UpdateQuestionVisualizationInput,
): Promise<void> {
  const client = requireSurveyClient();
  const payload: TablesUpdate<'questions'> = {
    ...(input.wordCloudMode ? { word_cloud_mode: input.wordCloudMode } : {}),
    visualization_type: input.visualizationType,
    visualization_color_mode: input.visualizationColorMode,
  };

  const { error } = await client
    .from('questions')
    .update(payload)
    .eq('id', input.questionId)
    .select('id')
    .single();

  if (error) {
    throw error;
  }
}

async function getSurveyPrivacySettings(
  surveyId: string,
  client = requireSurveyClient(),
): Promise<SurveyPrivacySettings | null> {
  const { data, error } = await client
    .from('survey_privacy_settings')
    .select(surveyPrivacySettingsSelect)
    .eq('survey_id', surveyId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data ? mapSurveyPrivacySettings(data) : null;
}

function mapSurveySummary(row: SurveyRow): SurveySummary {
  return {
    id: row.id,
    ownerAccountId: row.owner_account_id,
    workspaceId: row.workspace_id,
    visibility: row.visibility,
    repeatedFromSurveyId: row.repeated_from_survey_id,
    title: row.title,
    description: row.description,
    slug: row.slug,
    status: row.status,
    responseMode: row.response_mode,
    liveOnly: row.live_only,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    publishedAt: row.published_at,
    closedAt: row.closed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSurveyRetentionWarnings(
  rows: SurveyResponseRetentionRow[],
): SurveyRetentionWarning[] {
  const warningsBySurveyId = new Map<string, SurveyRetentionWarning>();

  for (const row of rows) {
    if (!row.retention_due_at) {
      continue;
    }

    const existing = warningsBySurveyId.get(row.survey_id);

    if (!existing) {
      warningsBySurveyId.set(row.survey_id, {
        surveyId: row.survey_id,
        responseCountDueSoon: 1,
        earliestRetentionDueAt: row.retention_due_at,
      });
      continue;
    }

    existing.responseCountDueSoon += 1;

    if (row.retention_due_at < existing.earliestRetentionDueAt) {
      existing.earliestRetentionDueAt = row.retention_due_at;
    }
  }

  return [...warningsBySurveyId.values()].sort((left, right) =>
    left.earliestRetentionDueAt.localeCompare(right.earliestRetentionDueAt),
  );
}

function mapSurveyPrivacySettings(
  row: SurveyPrivacySettingsRow,
): SurveyPrivacySettings {
  return {
    surveyId: row.survey_id,
    enabled: row.enabled,
    personalDataExpected: row.personal_data_expected,
    controllerName: row.controller_name,
    controllerContact: row.controller_contact,
    purpose: row.purpose,
    legalBasis: row.legal_basis,
    legalBasisNote: row.legal_basis_note,
    consentText: row.consent_text,
    retentionDays: row.retention_days,
    retentionAction: row.retention_action,
    respondentNotice: row.respondent_notice,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSection(row: SectionRow): SurveySection {
  return {
    id: row.id,
    surveyId: row.survey_id,
    title: row.title,
    description: row.description,
    sortOrder: row.sort_order,
  };
}

function mapQuestion(
  row: QuestionRow,
  options: SurveyQuestionOption[],
): SurveyQuestion {
  const type = mapQuestionType(row.type);

  return {
    id: row.id,
    surveyId: row.survey_id,
    sectionId: row.section_id,
    type,
    prompt: row.prompt,
    description: row.description,
    isRequired: row.is_required,
    allowMultiple: row.allow_multiple,
    scaleMin:
      type === 'likert_scale'
        ? row.scale_min ?? questionScaleDefaults.min
        : null,
    scaleMax:
      type === 'likert_scale'
        ? row.scale_max ?? questionScaleDefaults.max
        : null,
    scaleVariant:
      type === 'likert_scale'
        ? mapQuestionScaleVariant(row.scale_variant)
        : null,
    sortOrder: row.sort_order,
    scaleOptOut: row.scale_opt_out,
    wordCloudMode: row.word_cloud_mode,
    visualizationType: mapQuestionVisualizationType(
      row.visualization_type,
      type,
    ),
    visualizationColorMode: row.visualization_color_mode ?? 'muted',
    options,
  };
}

function mapQuestionType(type: QuestionRow['type']): QuestionType {
  if (type === 'likert_1_5') {
    return 'likert_scale';
  }

  return type;
}

function mapQuestionVisualizationType(
  visualizationType: QuestionRow['visualization_type'] | null,
  questionType: QuestionType,
): QuestionVisualizationType {
  if (visualizationType) {
    return visualizationType;
  }

  return getDefaultQuestionVisualizationType(questionType);
}

function mapQuestionScaleVariant(
  scaleVariant: QuestionRow['scale_variant'] | null,
): QuestionScaleVariant {
  return scaleVariant ?? 'buttons';
}

function getDefaultQuestionVisualizationType(
  questionType: QuestionType,
): QuestionVisualizationType {
  return questionType === 'free_text' ? 'word_cloud' : 'bar';
}

function mapQuestionOption(row: QuestionOptionRow): SurveyQuestionOption {
  return {
    id: row.id,
    questionId: row.question_id,
    label: row.label,
    value: row.value,
    sortOrder: row.sort_order,
  };
}

async function listQuestionOptions(
  questionIds: string[],
  client = requireSurveyClient(),
) {
  if (questionIds.length === 0) {
    return new Map<string, SurveyQuestionOption[]>();
  }

  const { data, error } = await client
    .from('question_options')
    .select(questionOptionSelect)
    .in('question_id', questionIds)
    .order('sort_order', { ascending: true });

  if (error) {
    throw error;
  }

  const optionsByQuestion = new Map<string, SurveyQuestionOption[]>();

  for (const option of data ?? []) {
    const mappedOption = mapQuestionOption(option);
    const existingOptions = optionsByQuestion.get(mappedOption.questionId) ?? [];
    existingOptions.push(mappedOption);
    optionsByQuestion.set(mappedOption.questionId, existingOptions);
  }

  return optionsByQuestion;
}

async function countSurveyResponses(surveyId: string) {
  const client = requireSurveyClient();
  const { count, error } = await client
    .from('survey_responses')
    .select('id', { count: 'exact', head: true })
    .eq('survey_id', surveyId);

  if (error) {
    throw error;
  }

  return count ?? 0;
}

async function listSurveyResponses(surveyId: string): Promise<SurveyResponseRow[]> {
  const client = requireSurveyClient();
  const { data, error } = await client
    .from('survey_responses')
    .select(surveyResponseSelect)
    .eq('survey_id', surveyId)
    .order('submitted_at', { ascending: false });

  if (error) {
    throw error;
  }

  return data ?? [];
}

async function listAnswers(responseIds: string[]): Promise<AnswerRow[]> {
  if (responseIds.length === 0) {
    return [];
  }

  const client = requireSurveyClient();
  const { data, error } = await client
    .from('answers')
    .select(answerSelect)
    .in('response_id', responseIds);

  if (error) {
    throw error;
  }

  return data ?? [];
}

async function listAnswerOptions(answerIds: string[]): Promise<AnswerOptionRow[]> {
  if (answerIds.length === 0) {
    return [];
  }

  const client = requireSurveyClient();
  const { data, error } = await client
    .from('answer_options')
    .select(answerOptionSelect)
    .in('answer_id', answerIds);

  if (error) {
    throw error;
  }

  return data ?? [];
}

function buildQuestionResults(
  questions: SurveyQuestion[],
  responses: SurveyResponseRow[],
  answers: AnswerRow[],
  answerOptions: AnswerOptionRow[],
): SurveyQuestionResult[] {
  const answersByQuestion = groupBy(answers, (answer) => answer.question_id);
  const answerOptionsByAnswer = groupBy(
    answerOptions,
    (answerOption) => answerOption.answer_id,
  );
  const responseById = new Map(
    responses.map((response) => [response.id, response]),
  );

  return questions.map((question) => {
    const questionAnswers = answersByQuestion.get(question.id) ?? [];
    const answeredCount = questionAnswers.length;
    const skippedCount = Math.max(0, responses.length - answeredCount);
    const likertResults = buildLikertResults(question, questionAnswers);

    return {
      question,
      answeredCount,
      skippedCount,
      choiceResults: buildChoiceResults(
        question,
        questionAnswers,
        answerOptionsByAnswer,
      ),
      likertAverage: getScaleStats(likertResults).average,
      likertResults,
      freeTextResults: buildFreeTextResults(questionAnswers, responseById),
    };
  });
}

function buildResponseResults(
  responses: SurveyResponseRow[],
  answers: AnswerRow[],
  answerOptions: AnswerOptionRow[],
): SurveyResponseResult[] {
  const answersByResponse = groupBy(answers, (answer) => answer.response_id);
  const answerOptionsByAnswer = groupBy(
    answerOptions,
    (answerOption) => answerOption.answer_id,
  );

  return responses.map((response) => ({
    id: response.id,
    submittedAt: response.submitted_at,
    respondentName: response.respondent_name,
    respondentEmail: response.respondent_email,
    answers: (answersByResponse.get(response.id) ?? []).map((answer) =>
      mapResponseAnswer(answer, answerOptionsByAnswer.get(answer.id) ?? []),
    ),
  }));
}

function mapResponseAnswer(
  answer: AnswerRow,
  answerOptions: AnswerOptionRow[],
): SurveyResponseAnswerResult {
  return {
    questionId: answer.question_id,
    freeText: answer.free_text,
    likertValue: answer.likert_value,
    scaleOptOut: answer.scale_opt_out,
    optionIds: answerOptions.map((answerOption) => answerOption.option_id),
  };
}

function buildChoiceResults(
  question: SurveyQuestion,
  answers: AnswerRow[],
  answerOptionsByAnswer: Map<string, AnswerOptionRow[]>,
) {
  if (question.type !== 'multiple_choice') {
    return [];
  }

  const optionCounts = new Map<string, number>();
  let selectedOptionCount = 0;

  for (const answer of answers) {
    for (const answerOption of answerOptionsByAnswer.get(answer.id) ?? []) {
      selectedOptionCount += 1;
      optionCounts.set(
        answerOption.option_id,
        (optionCounts.get(answerOption.option_id) ?? 0) + 1,
      );
    }
  }

  return question.options.map((option) => {
    const count = optionCounts.get(option.id) ?? 0;

    return {
      optionId: option.id,
      label: option.label,
      count,
      percentage: calculatePercentage(count, selectedOptionCount),
    };
  });
}

function buildLikertResults(
  question: SurveyQuestion,
  answers: AnswerRow[],
): SurveyLikertResult[] {
  if (question.type !== 'likert_scale') {
    return [];
  }

  const values = answers.map((answer) => answer.likert_value ?? answer.scale_opt_out);

  return getQuestionScaleValues(question).map((value) => {
    const count = values.filter((answerValue) => answerValue === value).length;

    return {
      value,
      count,
      percentage: calculatePercentage(count, values.length),
    };
  });
}

function buildFreeTextResults(
  answers: AnswerRow[],
  responseById: Map<string, SurveyResponseRow>,
): SurveyFreeTextResult[] {
  return answers
    .filter((answer) => answer.free_text !== null && answer.free_text.trim() !== '')
    .map((answer) => {
      const response = responseById.get(answer.response_id);

      return {
        answerId: answer.id,
        responseId: answer.response_id,
        submittedAt: response?.submitted_at ?? '',
        respondentLabel: response ? getRespondentLabel(response) : null,
        text: answer.free_text ?? '',
      };
    })
    .sort((left, right) => right.submittedAt.localeCompare(left.submittedAt));
}

function getRespondentLabel(response: SurveyResponseRow) {
  if (response.response_mode === 'anonymous') {
    return null;
  }

  return response.respondent_name ?? response.respondent_email ?? 'Identifisert svar';
}

function calculatePercentage(count: number, total: number) {
  if (total === 0) {
    return 0;
  }

  return Math.round((count / total) * 100);
}

function groupBy<TValue>(
  values: TValue[],
  getKey: (value: TValue) => string,
) {
  const groupedValues = new Map<string, TValue[]>();

  for (const value of values) {
    const key = getKey(value);
    const existingValues = groupedValues.get(key) ?? [];
    existingValues.push(value);
    groupedValues.set(key, existingValues);
  }

  return groupedValues;
}

async function getNextQuestionSortOrder(surveyId: string) {
  const client = requireSurveyClient();
  const { data, error } = await client
    .from('questions')
    .select('sort_order')
    .eq('survey_id', surveyId)
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data ? data.sort_order + 1 : 0;
}

async function getNextSectionSortOrder(surveyId: string) {
  const client = requireSurveyClient();
  const { data, error } = await client
    .from('survey_sections')
    .select('sort_order')
    .eq('survey_id', surveyId)
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data ? data.sort_order + 1 : 0;
}

async function insertQuestionOptions(questionId: string, labels: string[]) {
  if (labels.length === 0) {
    return [];
  }

  const client = requireSurveyClient();
  const payload: TablesInsert<'question_options'>[] = labels.map((label, index) => ({
    question_id: questionId,
    label,
    value: createOptionValue(label),
    sort_order: index,
  }));

  const { data, error } = await client
    .from('question_options')
    .insert(payload)
    .select(questionOptionSelect);

  if (error) {
    throw error;
  }

  return (data ?? []).map(mapQuestionOption);
}

function normalizeOptionalText(value: string | null) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function normalizeQuestionScale(
  scaleMin: number | null | undefined,
  scaleMax: number | null | undefined,
  scaleVariant: QuestionScaleVariant,
) {
  if (scaleVariant === 'stars') {
    return {
      scaleMin: 1,
      scaleMax: 5,
    };
  }

  if (scaleVariant === 'nps') {
    return {
      scaleMin: 0,
      scaleMax: 10,
    };
  }

  const normalizedMin = scaleMin ?? questionScaleDefaults.min;
  const normalizedMax = scaleMax ?? questionScaleDefaults.max;

  if (!Number.isInteger(normalizedMin) || !Number.isInteger(normalizedMax)) {
    throw new Error('Skalaen må bruke hele tall.');
  }

  if (
    normalizedMin < questionScaleLimits.min ||
    normalizedMax > questionScaleLimits.max
  ) {
    throw new Error(
      `Skalaen må være mellom ${questionScaleLimits.min} og ${questionScaleLimits.max}.`,
    );
  }

  if (normalizedMin >= normalizedMax) {
    throw new Error('Skalaen må ha lavere minimumsverdi enn maksimumsverdi.');
  }

  return {
    scaleMin: normalizedMin,
    scaleMax: normalizedMax,
  };
}

function normalizeQuestionScaleVariant(
  scaleVariant: QuestionScaleVariant | null | undefined,
): QuestionScaleVariant {
  return scaleVariant ?? 'buttons';
}

function normalizeOptionLabels(values: string[]) {
  return values
    .map((value) => value.trim())
    .filter((value, index, allValues) => value.length > 0 && allValues.indexOf(value) === index);
}

function createSurveySlug(title: string) {
  const slugBase = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('nb-NO')
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o')
    .replace(/å/g, 'a')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');

  const safeBase = slugBase.length >= 3 ? slugBase : 'skjema';
  return `${safeBase}-${randomSuffix()}`;
}

function createOptionValue(label: string) {
  return label
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('nb-NO')
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o')
    .replace(/å/g, 'a')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

function randomSuffix() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID().slice(0, 8);
  }

  return Math.random().toString(36).slice(2, 10);
}

function requireSurveyClient() {
  if (!supabase) {
    throw new Error('Supabase er ikke konfigurert.');
  }

  return supabase;
}

function requirePublicSurveyClient() {
  if (!publicSupabase) {
    throw new Error('Supabase er ikke konfigurert.');
  }

  return publicSupabase;
}
