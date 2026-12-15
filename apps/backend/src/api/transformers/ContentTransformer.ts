import { ContentData, ContentId } from '@beabee/beabee-common';
import config from '@beabee/core/config';
import { createQueryBuilder, getRepository } from '@beabee/core/database';
import {
  contentFields,
  toContentOptionValue,
} from '@beabee/core/lib/content-fields';
import { isOidcEnabled } from '@beabee/core/lib/oidc';
import { Content } from '@beabee/core/models';
import OptionsService, {
  OptionKey,
} from '@beabee/core/services/OptionsService';
import { getEmailFooter } from '@beabee/core/templates/email';

import { plainToInstance } from 'class-transformer';

import {
  GetContentContactsDto,
  GetContentDto,
  GetContentEmailDto,
  GetContentGeneralDto,
  GetContentJoinDto,
  GetContentJoinSetupDto,
  GetContentPaymentDto,
  GetContentProfileDto,
  GetContentShareDto,
  GetContentTelegramDto,
} from '#api/dto/index';

class ContentTransformer {
  convert<Id extends ContentId>(
    id: Id,
    data: ContentData<Id>
  ): GetContentDto<Id> {
    const Dto = {
      contacts: GetContentContactsDto,
      email: GetContentEmailDto,
      general: GetContentGeneralDto,
      join: GetContentJoinDto,
      'join/setup': GetContentJoinSetupDto,
      profile: GetContentProfileDto,
      share: GetContentShareDto,
      payment: GetContentPaymentDto,
      telegram: GetContentTelegramDto,
    }[id];

    return plainToInstance(Dto as any, data);
  }

  async fetchOne<Id extends ContentId>(id: Id): Promise<GetContentDto<Id>> {
    const content = await getRepository(Content).findOneBy({ id });

    const ret: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(contentFields[id])) {
      switch (value[0]) {
        case 'data':
          ret[key] = content?.data[key] ?? value[1];
          break;
        case 'option':
          ret[key] = OptionsService[optTypeGetter[value[2]]](value[1]);
          break;
        case 'readonly':
          ret[key] = readonlyFields[id]?.[key]?.();
          break;
      }
    }

    return this.convert(id, ret as any);
  }

  async updateOne<Id extends ContentId>(
    id: Id,
    data_: Partial<ContentData<Id>>
  ): Promise<void> {
    const optionUpdates: Partial<Record<OptionKey, string | boolean | number>> =
      {};
    const dataUpdates: Record<string, unknown> = {};

    const data = data_ as Record<string, unknown>;

    for (const [key, value] of Object.entries(contentFields[id])) {
      if (data[key] === undefined) {
        continue;
      }

      switch (value[0]) {
        case 'data':
          dataUpdates[key] = data[key];
          break;
        case 'option':
          const optValue = toContentOptionValue(value[2], data[key]);
          if (optValue !== undefined) {
            optionUpdates[value[1]] = optValue;
          }
          break;
      }
    }

    await OptionsService.set(optionUpdates);

    // Save the rest
    await createQueryBuilder()
      .update(Content)
      .set({
        data: () => '"data" || :data::jsonb',
      })
      .where('id = :id')
      .setParameters({ id, data: dataUpdates })
      .execute();
  }
}

const optTypeGetter = {
  text: 'getText',
  int: 'getInt',
  bool: 'getBool',
  list: 'getList',
  json: 'getJSON',
} as const;

/** The values of the fields the API computes rather than stores */
const readonlyFields: Partial<
  Record<ContentId, Record<string, () => unknown>>
> = {
  email: { footer: getEmailFooter },
  general: {
    currencyCode: () => config.currencyCode,
    currencySymbol: () => config.currencySymbol,
    oidcEnabled: isOidcEnabled,
  },
  join: {
    stripeCountry: () => config.stripe.country,
    stripePublicKey: () => config.stripe.publicKey,
  },
  payment: {
    stripeCountry: () => config.stripe.country,
    stripePublicKey: () => config.stripe.publicKey,
  },
};

export default new ContentTransformer();
