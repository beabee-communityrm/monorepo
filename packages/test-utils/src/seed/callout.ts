import {
  CalloutAccess,
  CalloutCaptcha,
  CalloutComponentType,
  CalloutResponseMode,
} from '@beabee/beabee-common';
import { Callout, CalloutVariant } from '@beabee/core/models';

import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';

import type {
  CalloutFactoryOptions,
  CalloutSlideFactoryOptions,
} from '../types/seed.ts';

const ONE_QUESTION: CalloutSlideFactoryOptions[] = [
  {
    id: 'slide1',
    components: [
      {
        id: 'question',
        key: 'question',
        type: CalloutComponentType.INPUT_TEXT_FIELD,
        label: 'Question',
        input: true,
        validate: { required: false },
      },
    ],
  },
];

/**
 * Write an open, hidden callout with a default variant. Its variants are
 * replaced, so writing it again keeps one
 */
export async function createCallout(
  db: EntityManager,
  {
    id = randomUUID(),
    slug = `test-callout-${id}`,
    access = CalloutAccess.Member,
    responseMode = CalloutResponseMode.Single,
    captcha = CalloutCaptcha.None,
    starts = new Date(),
    expires = null,
    hidden = true,
    image = '',
    sendResponseEmail = false,
    slides = ONE_QUESTION,
    variant,
  }: CalloutFactoryOptions = {}
): Promise<Callout> {
  const callout = await db.getRepository(Callout).save({
    id,
    slug,
    access,
    responseMode,
    captcha,
    starts,
    expires,
    hidden,
    image,
    sendResponseEmail,
    channels: [],
    formSchema: {
      slides: slides.map((slide) => ({
        title: slide.id,
        navigation: { nextSlideId: '' },
        ...slide,
      })),
    },
  });
  await db.getRepository(CalloutVariant).delete({ calloutId: id });
  await db.getRepository(CalloutVariant).insert({
    calloutId: id,
    name: 'default',
    title: slug,
    excerpt: slug,
    intro: '',
    thanksTitle: '',
    thanksText: '',
    thanksRedirect: null,
    shareTitle: null,
    shareDescription: null,
    slideNavigation: Object.fromEntries(
      slides.map((slide) => [
        slide.id,
        { prevText: 'Back', nextText: 'Next', submitText: 'Submit' },
      ])
    ),
    componentText: {},
    responseLinkText: {},
    responseEmailSubject: null,
    responseEmailBody: null,
    ...variant,
  });
  return callout;
}
