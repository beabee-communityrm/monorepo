import {
  ApiHealthStatus,
  BaseNewsletterGroupData,
  SalesforceNewsletterIntegrationData,
} from '@beabee/beabee-common';

import axios from 'axios';

import { SalesforceNewsletterConfig, config } from '#config/config';
import { CantUpdateNewsletterContactError } from '#errors/index';
import {
  NEWSLETTER_GROUPS,
  PROFILE_OBJECT,
  applyGroupChange,
  createInstance,
  nlContactToProfileFields,
  profileToNlContact,
  profileUrl,
} from '#lib/salesforce';
import { log as mainLogger } from '#logging';
import type { Contact } from '#models/index';
import OptionsService from '#services/OptionsService';
import {
  NewsletterContact,
  NewsletterProvider,
  SFNewsletterProfile,
  UpdateNewsletterContact,
} from '#type/index';

const log = mainLogger.child({ app: 'salesforce-newsletter-provider' });

/**
 * Writes newsletter state to the contact's beabee_Profile__c record, addressed
 * by the beabee contact ID. Groups are checkboxes on the profile, and the
 * double opt-in date is set when the contact becomes subscribed. beabee is the
 * only writer of these fields, so the resulting state is computed from the
 * update rather than read back. When the contact sync provider is also
 * Salesforce it owns the record's deletion.
 */
export class SalesforceProvider implements NewsletterProvider {
  private readonly api;
  private readonly ownsProfile = config.contactSync.provider !== 'salesforce';

  constructor(settings: SalesforceNewsletterConfig['settings']) {
    this.api = createInstance(settings);
  }

  getContactKey(contact: Pick<Contact, 'id' | 'email'>): string {
    return contact.id;
  }

  async getContact(key: string): Promise<NewsletterContact | undefined> {
    try {
      const resp = await this.api.get<SFNewsletterProfile>(profileUrl(key));
      return profileToNlContact(resp.data);
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        return undefined;
      }
      throw err;
    }
  }

  async upsertContact(
    contact: UpdateNewsletterContact,
    key: string,
    oldKey = key
  ): Promise<NewsletterContact> {
    const groups = applyGroupChange(contact);
    log.info('Upsert contact ' + key, {
      status: contact.status,
      previousStatus: contact.previous?.status,
      groups,
    });
    try {
      await this.api.patch(
        profileUrl(key),
        nlContactToProfileFields(contact, groups)
      );
    } catch (err) {
      if (!axios.isAxiosError(err)) throw err;
      throw new CantUpdateNewsletterContactError(
        contact.email,
        err.response?.status ?? 500,
        err.response?.data
      );
    }
    return { ...contact, groups, joined: new Date(), tags: [] };
  }

  async updateContactTags(
    key: string,
    tags: Record<string, boolean>
  ): Promise<void> {}

  async updateContactFields(
    key: string,
    fields: Record<string, string>
  ): Promise<void> {}

  async permanentlyDeleteContact(key: string): Promise<void> {
    if (!this.ownsProfile) return;
    try {
      await this.api.delete(profileUrl(key));
    } catch (err) {
      // A contact that was never synced has no profile to delete
      if (!(axios.isAxiosError(err) && err.response?.status === 404)) {
        throw err;
      }
    }
  }

  async getProviderInfo(
    withHealth = false
  ): Promise<SalesforceNewsletterIntegrationData> {
    const resp: SalesforceNewsletterIntegrationData = {
      provider: 'salesforce',
      audienceId: PROFILE_OBJECT,
      groups: OptionsService.getJSON('newsletter-groups'),
    };
    if (withHealth) {
      resp.status = await this.getHealthStatus();
    }
    return resp;
  }

  async getGroups(): Promise<BaseNewsletterGroupData[]> {
    return NEWSLETTER_GROUPS.map(({ id, label }) => ({ id, label }));
  }

  private async getHealthStatus(): Promise<ApiHealthStatus> {
    try {
      // Needs only the object access every profile write relies on anyway
      await this.api.get(`sobjects/${PROFILE_OBJECT}/`);
      return ApiHealthStatus.HEALTHY;
    } catch (err) {
      log.error('Salesforce health check failed', err);
      return ApiHealthStatus.UNHEALTHY;
    }
  }
}
