import { ItemStatus } from '@beabee/beabee-common';

import { queryOptions } from '@tanstack/vue-query';

import { client } from '#utils/api';

/** The open CrowdNewsrooms, newest first */
export const openCalloutsQuery = queryOptions({
  queryKey: ['callouts', 'open'],
  queryFn: () =>
    client.callout.list(
      {
        sort: 'starts',
        order: 'DESC',
        rules: {
          condition: 'AND',
          rules: [
            { field: 'status', operator: 'equal', value: [ItemStatus.Open] },
            { field: 'hidden', operator: 'equal', value: [false] },
          ],
        },
      },
      ['hasAnswered', 'responseCount']
    ),
});
