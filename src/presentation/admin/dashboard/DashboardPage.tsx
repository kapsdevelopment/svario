import { TreePine } from 'lucide-react';
import { Link } from 'react-router-dom';

import { routes } from '../../../app/routes';
import { getUserFacingErrorMessage } from '../../../application/errors/userFacingError';
import { useSurveyList } from '../../../application/surveys/useSurveyList';
import { useWorkspaceScope } from '../../../application/workspaces/WorkspaceScopeProvider';
import { displayStateLabel, getSurveyDisplayState, isActiveSurvey } from '../../../domain/surveys/surveyStatus';
import { getSurveyAction } from '../surveys/surveyAction';
import { Panel } from '../../shared/components/Panel';
import { SurveyCreateActions } from '../../shared/components/SurveyCreateActions';

export function DashboardPage() {
  const workspaceScope = useWorkspaceScope();
  const { data: surveys = [], error, isError, isLoading } = useSurveyList();
  const activeSurveys = surveys.filter(isActiveSurvey);
  const draftSurveys = surveys.filter((survey) => survey.status === 'draft');
  const scopedSurveyCount = formatScopedSurveyCount(surveys.length, workspaceScope);

  return (
    <div className="page">
      <header className="dashboard-hero">
        <div>
          <h1>Dashboard</h1>
          <p>Her har du oversikten du trenger</p>
        </div>
        <SurveyCreateActions />
      </header>

      <div className="metric-grid dashboard-metrics">
        <DashboardMetricCard
          title="Skjemaer"
          subtitle={`${surveys.length} totalt`}
          to={routes.surveys}
        />
        <DashboardMetricCard
          title="Aktive"
          subtitle={`${activeSurveys.length} åpne nå`}
          to={routes.surveysFocus('active')}
        />
        <DashboardMetricCard
          title="Utkast"
          subtitle={`${draftSurveys.length} under arbeid`}
          to={routes.surveysFocus('draft')}
        />
      </div>

      {isLoading ? (
        <Panel title="Siste skjemaer" subtitle="Henter skjemaer …" />
      ) : null}

      {isError ? (
        <div className="form-alert form-alert--error" role="alert">
          {getUserFacingErrorMessage(error, 'Kunne ikke hente dashboard-data.')}
        </div>
      ) : null}

      {!isLoading && !isError && surveys.length === 0 ? (
        <Panel
          className="dashboard-empty-panel"
          title="Lag et skjema eller en liveøkt"
          subtitle="Del et skjema med en lenke, eller la deltakerne skanne en QR-kode og svare mens du presenterer."
        >
          <SurveyCreateActions />
        </Panel>
      ) : null}

      {!isLoading && !isError && surveys.length > 0 ? (
        <section className="panel dashboard-recent-panel" aria-labelledby="recent-surveys-title">
          <Link className="dashboard-panel-header-link" to={routes.surveys}>
            <div className="panel__header">
              <div>
                <h2 id="recent-surveys-title">Siste skjemaer</h2>
                <p>{scopedSurveyCount}</p>
              </div>
            </div>
          </Link>
          <div className="table-list">
            {surveys.map((survey) => {
              const displayState = getSurveyDisplayState(survey);
              const isLive = displayState === 'running';
              const { to, label, Icon } = getSurveyAction(survey);

              return (
                <Link
                  className={`table-list__row table-list__row--link${
                    isLive ? ' table-list__row--live' : ''
                  }`}
                  key={survey.id}
                  to={to}
                >
                  <span>{survey.title}</span>
                  <span className="table-list__row-meta">
                    <span className="status-pill status-pill--meta">
                      {survey.liveOnly ? 'Liveøkt' : 'Spørreundersøkelse'}
                    </span>
                    <span className={`status-pill status-pill--${displayState}`}>{displayStateLabel[displayState]}</span>
                    {isLive ? (
                      <span
                        className="live-pine-indicator"
                        aria-label="Live og pågår"
                        title="Live og pågår"
                      >
                        <TreePine size={17} aria-hidden="true" />
                      </span>
                    ) : null}
                  </span>
                  <span className="button button--secondary dashboard-survey-action">
                    <Icon size={17} aria-hidden="true" />
                    {label}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

type DashboardMetricCardProps = {
  title: string;
  subtitle: string;
  to: string;
};

function DashboardMetricCard({ title, subtitle, to }: DashboardMetricCardProps) {
  return (
    <Link className="panel dashboard-metric-card" to={to}>
      <div className="panel__header">
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
      </div>
    </Link>
  );
}

function formatScopedSurveyCount(
  count: number,
  workspaceScope: ReturnType<typeof useWorkspaceScope>,
) {
  const scopeDescription = getWorkspaceScopeDescription(workspaceScope);
  const surveyCount = formatSurveyCount(count);

  return scopeDescription ? `${surveyCount} ${scopeDescription}` : surveyCount;
}

function formatSurveyCount(count: number) {
  return `${count} ${count === 1 ? 'skjema' : 'skjemaer'}`;
}

function getWorkspaceScopeDescription({
  scope,
  workspaceLabel,
  hasWorkspaceChoices,
}: ReturnType<typeof useWorkspaceScope>) {
  if (!hasWorkspaceChoices) {
    return '';
  }

  return scope.type === 'personal'
    ? 'på din personlige konto'
    : `i ${workspaceLabel}`;
}
