import { Suspense, useEffect, type ReactNode } from 'react';
import { createHashRouter, Navigate, useLocation, type RouteObject } from 'react-router-dom';

import { isCustomerBuild } from '../infrastructure/config/instanceBrand';
import { AppShell } from '../presentation/shared/layout/AppShell';
import { lazyRoute } from './lazyRoute';
import { RequireAuth } from './RequireAuth';
import { RouteErrorPage } from './RouteErrorPage';
import { routes } from './routes';

const DashboardPage = lazyRoute(
  () => import('../presentation/admin/dashboard/DashboardPage'),
  'DashboardPage',
);
const LiveSurveyHostPage = lazyRoute(
  () => import('../presentation/admin/live/LiveSurveyHostPage'),
  'LiveSurveyHostPage',
);
const LiveSurveyModerationPage = lazyRoute(
  () => import('../presentation/admin/live/LiveSurveyModerationPage'),
  'LiveSurveyModerationPage',
);
const LiveSurveyParticipantPage = lazyRoute(
  () => import('../presentation/public/live/LiveSurveyParticipantPage'),
  'LiveSurveyParticipantPage',
);
const LoginPage = lazyRoute(
  () => import('../presentation/admin/auth/LoginPage'),
  'LoginPage',
);
const RegisterPage = lazyRoute(
  () => import('../presentation/admin/auth/RegisterPage'),
  'RegisterPage',
);
const ForgotPasswordPage = lazyRoute(
  () => import('../presentation/admin/auth/ForgotPasswordPage'),
  'ForgotPasswordPage',
);
const ResetPasswordPage = lazyRoute(
  () => import('../presentation/admin/auth/ResetPasswordPage'),
  'ResetPasswordPage',
);
const ProfilePage = lazyRoute(
  () => import('../presentation/admin/profile/ProfilePage'),
  'ProfilePage',
);
const CustomerAccountPage = lazyRoute(() => import('../presentation/admin/auth/CustomerAccountPage'), 'CustomerAccountPage');
const InstanceAdminPage = lazyRoute(() => import('../presentation/admin/instance/InstanceAdminPage'), 'InstanceAdminPage');
const JoinWorkspacePage = lazyRoute(
  () => import('../presentation/admin/workspaces/JoinWorkspacePage'),
  'JoinWorkspacePage',
);
const WorkspaceBrandingAdminPage = lazyRoute(
  () => import('../presentation/admin/workspaces/WorkspaceBrandingAdminPage'),
  'WorkspaceBrandingAdminPage',
);
const WorkspaceBrandingPage = lazyRoute(
  () => import('../presentation/admin/workspaces/WorkspaceBrandingPage'),
  'WorkspaceBrandingPage',
);
const ResultsPage = lazyRoute(
  () => import('../presentation/admin/results/ResultsPage'),
  'ResultsPage',
);
const ResultsOverviewPage = lazyRoute(
  () => import('../presentation/admin/results/ResultsPage'),
  'ResultsOverviewPage',
);
const ResultsPresentationPage = lazyRoute(
  () => import('../presentation/admin/results/ResultsPage'),
  'ResultsPresentationPage',
);
const SurveyCreatePage = lazyRoute(
  () => import('../presentation/admin/surveys/SurveyCreatePage'),
  'SurveyCreatePage',
);
const SurveyEditorPage = lazyRoute(
  () => import('../presentation/admin/surveys/SurveyEditorPage'),
  'SurveyEditorPage',
);
const SurveyListPage = lazyRoute(
  () => import('../presentation/admin/surveys/SurveyListPage'),
  'SurveyListPage',
);
const RespondentPage = lazyRoute(
  () => import('../presentation/public/respondent/RespondentPage'),
  'RespondentPage',
);
const publicSiteRoutes: RouteObject[] = isCustomerBuild
  ? [{ path: routes.home, element: <Navigate to={routes.login} replace />, errorElement: <RouteErrorPage /> }]
  : cloudPublicSiteRoutes();

export const router = createHashRouter([
  ...publicSiteRoutes,
  {
    path: routes.login,
    element: page(<LoginPage />),
    errorElement: <RouteErrorPage />,
  },
  {
    path: routes.register,
    element: page(isCustomerBuild ? <CustomerAccountPage /> : <RegisterPage />),
    errorElement: <RouteErrorPage />,
  },
  {
    path: routes.forgotPassword,
    element: page(isCustomerBuild ? <CustomerAccountPage /> : <ForgotPasswordPage />),
    errorElement: <RouteErrorPage />,
  },
  {
    path: routes.resetPassword,
    element: page(isCustomerBuild ? <CustomerAccountPage /> : <ResetPasswordPage />),
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/live/:sessionId/host',
    element: <RequireAuth>{page(<LiveSurveyHostPage />)}</RequireAuth>,
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/live/:sessionId/moderate',
    element: <RequireAuth>{page(<LiveSurveyModerationPage />)}</RequireAuth>,
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/live/:sessionId',
    element: page(<LiveSurveyParticipantPage />),
    errorElement: <RouteErrorPage />,
  },
  {
    path: '/surveys/:surveyId/results/present',
    element: (
      <RequireAuth>
        {page(<ResultsPresentationPage />)}
      </RequireAuth>
    ),
    errorElement: <RouteErrorPage />,
  },
  {
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    errorElement: <RouteErrorPage />,
    children: [
      ...(isCustomerBuild ? [{ path: routes.instanceAdmin, element: page(<InstanceAdminPage />) }] : []),
      {
        path: routes.dashboard,
        element: page(<DashboardPage />),
      },
      {
        path: routes.surveys,
        element: page(<SurveyListPage />),
      },
      {
        path: routes.resultsHome,
        element: page(<ResultsOverviewPage />),
      },
      {
        path: routes.newSurvey,
        element: page(<SurveyCreatePage />),
      },
      {
        path: routes.newLiveSurvey,
        element: page(<SurveyCreatePage />),
      },
      {
        path: '/surveys/:surveyId/edit',
        element: page(<SurveyEditorPage />),
      },
      {
        path: '/surveys/:surveyId/results',
        element: page(<ResultsPage />),
      },
      {
        path: routes.profile,
        element: page(<ProfilePage />),
      },
      ...(isCustomerBuild ? [] : [{
        path: routes.workspaceBrandingAdmin,
        element: page(<WorkspaceBrandingAdminPage />),
      }, {
        path: '/workspaces/:workspaceId/profilering',
        element: page(<WorkspaceBrandingPage />),
      }]),
      {
        path: '/join/:token',
        element: page(<JoinWorkspacePage />),
      },
    ],
  },
  {
    path: '/s/:slug',
    element: page(<RespondentPage />),
    errorElement: <RouteErrorPage />,
  },
]);

function cloudPublicSiteRoutes(): RouteObject[] {
  const LandingPage = lazyRoute(() => import('../presentation/public/landing/LandingPage'), 'LandingPage');
  const DemoPage = lazyRoute(() => import('../presentation/public/demo/DemoPage'), 'DemoPage');
  const AboutPage = lazyRoute(() => import('../presentation/public/about/AboutPage'), 'AboutPage');
  const PrivacyPage = lazyRoute(() => import('../presentation/public/privacy/PrivacyPage'), 'PrivacyPage');
  const SecurityPage = lazyRoute(() => import('../presentation/public/security/SecurityPage'), 'SecurityPage');
  const TrustCenterPage = lazyRoute(() => import('../presentation/public/trust/TrustCenterPage'), 'TrustCenterPage');
  const TrustDocumentPage = lazyRoute(() => import('../presentation/public/trust/TrustDocumentPage'), 'TrustDocumentPage');
  return [
    { path: routes.home, element: page(<LandingPage />), errorElement: <RouteErrorPage /> },
    { path: routes.demo, element: page(<DemoPage />), errorElement: <RouteErrorPage /> },
    { path: routes.about, element: page(<AboutPage />), errorElement: <RouteErrorPage /> },
    { path: routes.privacy, element: page(<PrivacyPage />), errorElement: <RouteErrorPage /> },
    { path: routes.security, element: page(<SecurityPage />), errorElement: <RouteErrorPage /> },
    { path: routes.trust, element: page(<TrustCenterPage />), errorElement: <RouteErrorPage /> },
    { path: '/trust/:documentSlug', element: page(<TrustDocumentPage />), errorElement: <RouteErrorPage /> },
  ];
}

function page(element: ReactNode) {
  return (
    <Suspense fallback={<div className="route-loading">Laster...</div>}>
      <ScrollToTop />
      {element}
    </Suspense>
  );
}

function ScrollToTop() {
  const location = useLocation();

  useEffect(() => {
    if (location.hash) {
      return;
    }

    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.hash, location.pathname, location.search]);

  return null;
}
