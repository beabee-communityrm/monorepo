import { ActivityEventType, RoleType } from '@beabee/beabee-common';

import { getRepository } from '#database';
import { log as mainLogger } from '#logging';
import { Contact, ContactRole } from '#models/index';
import ActivityService from '#services/ActivityService';
import NewsletterService from '#services/NewsletterService';

const log = mainLogger.child({ app: 'contact-role-service' });

/**
 * Manages the roles of contacts. It is separate from ContactsService so that
 * services ContactsService depends on can change roles too
 */
class ContactRoleService {
  /**
   * Update a contact's role, creating it if it doesn't exist.
   * Also toggles the newsletter active member tag if needed.
   *
   * @param contact The contact to update the role for
   * @param roleType The role to update
   * @param updates The updates to apply to the role
   */
  async updateContactRole(
    contact: Contact,
    roleType: RoleType,
    updates: { dateAdded?: Date; dateExpires?: Date | null }
  ): Promise<ContactRole> {
    log.info(`Update role ${roleType} for ${contact.id}`, updates);

    const wasActive = contact.membership?.isActive;

    let role = contact.roles.find((p) => p.type === roleType);
    if (role) {
      // Only update dateAdded if explicitly provided
      if (updates.dateAdded !== undefined) {
        role.dateAdded = updates.dateAdded;
      }
      // Only update dateExpires if explicitly provided (including null to remove it)
      if (updates.dateExpires !== undefined) {
        role.dateExpires = updates.dateExpires;
      }
    } else {
      role = getRepository(ContactRole).create({
        type: roleType,
        dateAdded: updates.dateAdded || new Date(),
        dateExpires: updates.dateExpires ?? null,
      });
      contact.roles.push(role);
      await ActivityService.addEvent({
        eventType: ActivityEventType.ContactRoleAdded,
        targetId: contact.id,
        metadata: { roleType },
      });
    }

    await getRepository(Contact).save(contact);

    if (wasActive !== contact.membership?.isActive) {
      await NewsletterService.upsertContact(contact);
    }

    return role;
  }

  /**
   * Extend a contact's role if the new date is later than the current one, or
   * sets it if there is no current expiry date

   * @param contact The contact to extend the role for
   * @param roleType The role to extend
   * @param dateExpires The new date to extend the role to
   */
  async extendContactRole(
    contact: Contact,
    roleType: RoleType,
    dateExpires: Date
  ): Promise<void> {
    const p = contact.roles.find((p) => p.type === roleType);
    log.info(`Extend role ${roleType} for ${contact.id}`, {
      contactId: contact.id,
      role: roleType,
      prevDate: p?.dateExpires,
      newDate: dateExpires,
    });
    if (!p?.dateExpires || dateExpires > p.dateExpires) {
      await this.updateContactRole(contact, roleType, { dateExpires });
    }
  }

  /**
   * Revoke a contact's role.
   *
   * @param contact The contact to revoke the role for
   * @param roleType The role to revoke
   */
  async revokeContactRole(
    contact: Contact,
    roleType: RoleType
  ): Promise<boolean> {
    log.info(`Revoke role ${roleType} for ${contact.id}`);
    const wasActive = contact.membership?.isActive;

    contact.roles = contact.roles.filter((p) => p.type !== roleType);
    const ret = await getRepository(ContactRole).delete({
      contactId: contact.id,
      type: roleType,
    });

    if (wasActive !== contact.membership?.isActive) {
      await NewsletterService.upsertContact(contact);
    }

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactRoleRevoked,
      targetId: contact.id,
      metadata: null,
    });

    return ret.affected !== 0;
  }
}

export const contactRoleService = new ContactRoleService();
export default contactRoleService;
