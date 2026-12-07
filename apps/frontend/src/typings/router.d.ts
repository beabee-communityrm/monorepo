import { RoleType } from '@beabee/beabee-common';

import 'vue-router';
// Enable typed routes from vue-router file-based routing
import 'vue-router/auto-routes';

declare module 'vue-router' {
  interface RouteMeta {
    pageTitle: string;
    layout?: 'Auth' | 'Dashboard' | 'Loading';
    noAuth?: boolean;
    /** Route only exists with local login, not with an identity provider */
    localLoginOnly?: boolean;
    role?: RoleType;
    embeddable?: boolean;
    noCnrMode?: boolean;
    /** Matomo tracks the real path rather than the route pattern */
    matomoRealPath?: boolean;
  }
}
