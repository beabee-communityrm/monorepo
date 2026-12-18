import { queryOptions } from '@tanstack/vue-query';

import { client } from '#utils/api';

/** The newsletter groups the member can join or leave */
export const newsletterGroupsQuery = queryOptions({
  queryKey: ['contact', 'me', 'newsletter-groups'],
  queryFn: () => client.contact.newsletter.getGroups('me'),
});
