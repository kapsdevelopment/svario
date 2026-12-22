import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import { routes } from '../../../app/routes';

export function GetStartedLink() {
  return (
    <Link className="button button--primary" to={routes.register}>
      Kom i gang
      <ArrowRight size={18} aria-hidden="true" />
    </Link>
  );
}
