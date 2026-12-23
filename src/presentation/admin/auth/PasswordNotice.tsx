import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';

import { routes } from '../../../app/routes';
import { useAuth } from '../../../application/auth/AuthProvider';
import { minimumPasswordLength } from '../../../domain/auth/passwordValidation';

export function PasswordNotice() {
  const { passwordWarning, dismissPasswordWarning } = useAuth();
  if (!passwordWarning) return null;

  const leaked = passwordWarning === 'leaked';
  const Icon = leaked ? ShieldAlert : ShieldCheck;
  const message = leaked
    ? 'Passordet ditt finnes i en kjent datalekkasje. Bytt det nå, også andre steder du har brukt det.'
    : passwordWarning === 'short'
      ? `Vi anbefaler at du bytter til et passord med minst ${minimumPasswordLength} tegn. Du kan fortsatt bruke det nåværende passordet.`
      : 'Vi anbefaler at du velger et sterkere passord som du ikke bruker andre steder.';

  return (
    <div className="page password-notice">
      <div className={`form-alert form-alert--${leaked ? 'error' : 'info'}`} role={leaked ? 'alert' : 'status'}>
        <Icon size={22} aria-hidden="true" />
        <div className="password-notice__text">
          <strong>{leaked ? 'Bytt passord nå' : 'Styrk sikkerheten på kontoen din'}</strong>
          <p>{message}</p>
        </div>
        <div className="form-actions">
          <Link className="button button--primary" to={routes.profile} state={{ focusPassword: true }}>
            Oppdater passord
          </Link>
          <button type="button" className="button button--secondary" onClick={dismissPasswordWarning}>
            Senere
          </button>
        </div>
      </div>
    </div>
  );
}
