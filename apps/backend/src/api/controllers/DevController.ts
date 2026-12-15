import {
  BaseNewsletterGroupData,
  RoleType,
  RoleTypes,
} from '@beabee/beabee-common';
import config from '@beabee/core/config';
import { getRepository } from '@beabee/core/database';
import { NotFoundError } from '@beabee/core/errors';
import { Contact, ContactRole, SignupFlow } from '@beabee/core/models';
import { TestProvider } from '@beabee/core/providers/newsletter/TestProvider';
import ContactsService from '@beabee/core/services/ContactsService';
import NewsletterService from '@beabee/core/services/NewsletterService';

import { isUUID } from 'class-validator';
import { Request } from 'express';
import {
  Body,
  Get,
  JsonController,
  Param,
  Params,
  Post,
  Redirect,
  Req,
} from 'routing-controllers';

import { UUIDParams } from '#api/params/UUIDParams';
import { login } from '#api/utils/auth';

import { clearRateLimiterCache } from '../decorators/RateLimit.js';

/**
 * Development-only controller for testing and debugging purposes.
 * All endpoints are only available in dev mode.
 */
@JsonController('/dev')
export class DevController {
  /**
   * Clear the rate limiter cache.
   * Only available in development mode.
   */
  @Post('/clear-rate-limiter-cache')
  async clearRateLimiterCache(): Promise<{ message: string }> {
    // IMPORTANT: This is only available in dev mode
    if (!config.dev) {
      throw new NotFoundError();
    }

    await clearRateLimiterCache();
    return { message: 'Rate limiter cache cleared successfully' };
  }

  /**
   * Set the groups returned by the test newsletter provider.
   * Only available in development mode.
   */
  @Post('/newsletter-groups')
  async setNewsletterGroups(
    @Body({ validate: false }) groups: BaseNewsletterGroupData[]
  ): Promise<{ message: string }> {
    if (!config.dev) {
      throw new NotFoundError();
    }

    TestProvider.testGroups = groups;
    return { message: 'Test newsletter groups updated' };
  }

  /**
   * Send a contact's newsletter status and groups from the database to the
   * test newsletter provider, which holds its contacts in memory, so tests
   * can write subscriptions to the database.
   * Only available in development mode.
   */
  @Post('/newsletter-contact/:id')
  async syncNewsletterContact(
    @Params() { id }: UUIDParams
  ): Promise<{ message: string }> {
    if (!config.dev) {
      throw new NotFoundError();
    }
    const contact = await ContactsService.findOne({
      where: { id },
      relations: { newsletter: true },
    });
    if (!contact) {
      throw new NotFoundError();
    }

    await NewsletterService.upsertContact(contact, {
      groups: contact.newsletter.groups,
    });
    return { message: 'Newsletter contact sent to the test provider' };
  }

  /**
   * Get the ID of the latest signup flow for an email address, which is
   * otherwise only sent in the confirmation email.
   * Only available in development mode.
   */
  @Get('/signup-flow/:email')
  async getSignupFlow(@Param('email') email: string): Promise<{ id: string }> {
    if (!config.dev) {
      throw new NotFoundError();
    }
    const signupFlow = await getRepository(SignupFlow).findOne({
      where: { email },
      order: { date: 'DESC' },
    });
    if (!signupFlow) {
      throw new NotFoundError();
    }
    return { id: signupFlow.id };
  }

  /**
   * Login as a specific user or role for development purposes.
   * Only available in development mode.
   *
   * Usage:
   * - Login as role: /dev/login/as/superadmin
   * - Login as user: /dev/login/as/{uuid}
   */
  @Get('/login/as/:id')
  @Redirect(`/`)
  async loginAs(@Req() req: Request, @Param('id') id: string): Promise<void> {
    // IMPORTANT: This is only available in dev mode
    if (!config.dev) {
      throw new NotFoundError();
    }

    let contact: Contact | undefined;
    if (RoleTypes.indexOf(id as RoleType) > -1) {
      const role = await getRepository(ContactRole).findOne({
        where: { type: id as RoleType },
        relations: { contact: true },
      });
      contact = role?.contact;
    } else if (isUUID(id, '4')) {
      contact = await ContactsService.findOneBy({ id });
    }

    if (contact) {
      await login(req, contact);
    }
  }
}
