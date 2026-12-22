-- Phase 2: apply after the client using get_published_survey is live.
-- Revoke table and column SELECT grants as well as removing the RLS policies.
revoke select on public.surveys, public.survey_sections, public.questions,
  public.question_options, public.survey_privacy_settings from anon;
drop policy "surveys public read published" on public.surveys;
drop policy "survey sections public read published" on public.survey_sections;
drop policy "questions public read published" on public.questions;
drop policy "question options public read published" on public.question_options;
drop policy "survey privacy public read answerable" on public.survey_privacy_settings;
revoke execute on function app_private.is_survey_publicly_answerable(uuid),
  app_private.is_question_publicly_answerable(uuid) from public, anon;
