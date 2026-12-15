import { BeabeeClient } from '@beabee/client';

import { DevClient } from './dev-client.ts';
import { superadmin } from './personas.ts';
import { api } from './test-data.ts';

/** A client acting as the test admin through their API key */
export const createAdminClient = () =>
  new BeabeeClient({
    host: api.host,
    path: api.path,
    token: superadmin.apiKey,
  });

/** A client for the test stack's `/dev` endpoints */
export const createDevClient = (): DevClient =>
  new DevClient({ host: api.host, path: api.path });
