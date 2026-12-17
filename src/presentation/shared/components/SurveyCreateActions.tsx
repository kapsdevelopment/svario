import { Plus, Radio } from 'lucide-react';
import { NavLink } from 'react-router-dom';

import { routes } from '../../../app/routes';

export function SurveyCreateActions() {
  return (
    <div className="survey-create-actions">
      <NavLink className="button button--primary" to={routes.newSurvey} end>
        <Plus size={18} aria-hidden="true" />
        Nytt skjema
      </NavLink>
      <NavLink className="button button--live" to={routes.newLiveSurvey} end>
        <Radio size={18} aria-hidden="true" />
        Liveøkt
      </NavLink>
    </div>
  );
}
