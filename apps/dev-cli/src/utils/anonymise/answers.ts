import {
  ADDRESS_COMPONENT_TYPE,
  type CalloutComponentSchema,
  CalloutComponentType,
  type CalloutResponseAnswer,
  type CalloutResponseAnswerAddress,
  type CalloutResponseAnswerFileUpload,
  type SetCalloutFormSchema,
} from '@beabee/beabee-common';

import type Chance from 'chance';

import type { Rule } from '../../types/index.ts';
import { seeded } from './fake.ts';

// Filled while `callout` is exported, which its foreign keys put before
// `callout_response`
const formSchemas = new Map<unknown, SetCalloutFormSchema>();

/** Keeps a callout's form schema to fake its responses' answers by */
export const collectFormSchema: Rule = (value, { row }) => {
  // The value of `callout.formSchema`
  formSchemas.set(row.id, value as SetCalloutFormSchema);
  return value;
};

function fakeAnswer(
  component: CalloutComponentSchema,
  chance: Chance.Chance
): CalloutResponseAnswer {
  switch (component.type) {
    case CalloutComponentType.INPUT_ADDRESS: {
      const street = chance.street();
      const streetNumber = String(chance.integer({ min: 1, max: 200 }));
      const postalCode = chance.postcode();
      const city = chance.city();
      const country = chance.country({ full: true });
      return {
        id: 'address.' + chance.integer({ min: 10000, max: 99999 }),
        formatted_address: `${street} ${streetNumber}, ${postalCode} ${city}, ${country}`,
        geometry: {
          location: { lat: chance.latitude(), lng: chance.longitude() },
        },
        components: [
          { type: ADDRESS_COMPONENT_TYPE.STREET_NUMBER, value: streetNumber },
          { type: ADDRESS_COMPONENT_TYPE.ADDRESS, value: street },
          { type: ADDRESS_COMPONENT_TYPE.LOCALITY, value: city },
          { type: ADDRESS_COMPONENT_TYPE.COUNTRY, value: country },
        ],
        source: 'maptiler',
      } satisfies CalloutResponseAnswerAddress;
    }
    case CalloutComponentType.INPUT_CHECKBOX:
      return chance.bool();
    case CalloutComponentType.INPUT_CURRENCY:
      return chance.floating({ min: 0, max: 1000, fixed: 2 });
    case CalloutComponentType.INPUT_DATE_TIME:
      return chance.date().toISOString();
    case CalloutComponentType.INPUT_EMAIL:
      return chance.email({ domain: 'example.com', length: 10 });
    case CalloutComponentType.INPUT_FILE:
      return {
        url: 'https://placehold.co/600x400',
        path: 'images/placeholder.avif',
      } satisfies CalloutResponseAnswerFileUpload;
    case CalloutComponentType.INPUT_AUDIO_RECORDER:
      return {
        url: 'https://example.com/audio-placeholder.webm',
        path: 'audio/placeholder.webm',
      } satisfies CalloutResponseAnswerFileUpload;
    case CalloutComponentType.INPUT_NUMBER:
      return chance.integer();
    case CalloutComponentType.INPUT_PHONE_NUMBER:
      return chance.phone();
    case CalloutComponentType.INPUT_SELECT:
      return chance.pickone(component.data.values).value;
    case CalloutComponentType.INPUT_SELECTABLE_RADIO:
    case CalloutComponentType.INPUT_SELECTABLE_SELECTBOXES:
      return chance.pickone(component.values).value;
    case CalloutComponentType.INPUT_TEXT_AREA:
      return chance.paragraph();
    case CalloutComponentType.INPUT_TEXT_FIELD:
      return chance.sentence();
    case CalloutComponentType.INPUT_TIME:
      return (
        String(chance.hour({ twentyfour: true })).padStart(2, '0') +
        ':' +
        String(chance.minute()).padStart(2, '0')
      );
    case CalloutComponentType.INPUT_URL:
      return chance.url();
    default:
      throw new Error(
        `No fake answers for components of type ${component.type}`
      );
  }
}

/**
 * Replaces each answer with a fake one that fits its component in the
 * callout's form; answers to components the form doesn't have are left out
 */
export const fakeAnswers: Rule = (value, { row }) => {
  const formSchema = formSchemas.get(row.calloutId);
  if (!formSchema) {
    throw new Error(`Callout response ${row.id} has no callout`);
  }
  // The value of `callout_response.answers`
  const answers = value as Record<string, Record<string, unknown>>;
  return Object.fromEntries(
    formSchema.slides.map((slide) => [
      slide.id,
      Object.fromEntries(
        slide.components
          .filter(({ key }) => answers[slide.id]?.[key] !== undefined)
          .map((component) => {
            const answer = answers[slide.id]?.[component.key];
            return [
              component.key,
              component.type === CalloutComponentType.CONTENT
                ? answer
                : Array.isArray(answer)
                  ? answer.map((item) => fakeAnswer(component, seeded(item)))
                  : fakeAnswer(component, seeded(answer)),
            ];
          })
      ),
    ])
  );
};
