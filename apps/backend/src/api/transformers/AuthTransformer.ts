import { Contact } from '@beabee/core/models';
import { AuthInfo } from '@beabee/core/type';

import { TransformPlainToInstance } from 'class-transformer';

import { GetAuthInfoDto } from '#api/dto';

import ContactTransformer, {
  loadContactRelations,
} from './ContactTransformer.js';

class AuthTransformer {
  /**
   * Converts auth info and transforms nested contact data
   * @param auth - The raw auth info
   * @returns Transformed auth info with properly converted contact data
   */
  @TransformPlainToInstance(GetAuthInfoDto)
  convert(auth: AuthInfo): GetAuthInfoDto {
    if (!auth.contact) {
      return {
        method: auth.method,
        roles: auth.roles,
      };
    }
    return {
      ...auth,
      contact: ContactTransformer.convert(auth.contact, auth),
    };
  }

  /**
   * Loads additional contact data for auth info
   * @param auth - The auth info to modify
   */
  async loadAdditionalData(auth: AuthInfo): Promise<void> {
    if (auth.contact) {
      await loadContactRelations([auth.contact as Contact]);
    }
  }
}

export const authTransformer = new AuthTransformer();
