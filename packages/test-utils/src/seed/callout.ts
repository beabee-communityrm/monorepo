import { CalloutAccess } from '@beabee/beabee-common';
import { Callout, CalloutVariant } from '@beabee/core/models';

import type { EntityManager } from 'typeorm';

import type { CalloutFactoryOptions } from '../types/seed.ts';

/** Write an open callout with its default variant */
export async function createCallout(
  db: EntityManager,
  {
    id,
    slug,
    slides,
    access = CalloutAccess.Member,
    starts = new Date(),
    expires = null,
    image = '',
    variant,
  }: CalloutFactoryOptions
): Promise<Callout> {
  const callout = await db.getRepository(Callout).save({
    id,
    slug,
    formSchema: { slides },
    access,
    starts,
    expires,
    image,
  });
  await db.getRepository(CalloutVariant).save({
    id: variant.id,
    calloutId: id,
    name: 'default',
    title: variant.title,
    excerpt: variant.excerpt,
    intro: '',
    thanksTitle: '',
    thanksText: '',
    slideNavigation: variant.slideNavigation ?? {},
  });
  return callout;
}
