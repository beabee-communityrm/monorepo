import { createQueryBuilder } from '@beabee/core/database';
import { Contact } from '@beabee/core/models';
import { getContributionDescription } from '@beabee/core/utils/contact';

import { Brackets, SelectQueryBuilder } from 'typeorm';

import { Param } from '#core/utils/params';

import BaseExport, { ExportResult } from './BaseExport.js';

export default class ActiveMembersExport extends BaseExport<Contact> {
  exportName = 'Active members export';
  itemStatuses = ['added', 'seeen'];
  itemName = 'active members';
  idColumn = 'm.id';

  async getParams(): Promise<Param[]> {
    return [
      {
        name: 'hasActiveSubscription',
        label: 'Has active subscription',
        type: 'boolean',
      },
    ];
  }

  protected get query(): SelectQueryBuilder<Contact> {
    return createQueryBuilder(Contact, 'm')
      .innerJoinAndSelect('m.contribution', 'cc')
      .orderBy({
        firstname: 'ASC',
        lastname: 'ASC',
      });
  }

  protected getNewItemsQuery(): SelectQueryBuilder<Contact> {
    const query = super
      .getNewItemsQuery()
      .innerJoin('m.roles', 'mp')
      .andWhere("mp.type = 'member' AND mp.dateAdded <= :now")
      .andWhere(
        new Brackets((qb) => {
          qb.where('mp.dateExpires IS NULL').orWhere('mp.dateExpires > :now');
        })
      )
      .setParameters({ now: new Date() });

    if (this.ex!.params?.hasActiveSubscription) {
      query.andWhere('cc.subscriptionId IS NOT NULL');
    }

    return query;
  }

  async getExport(contacts: Contact[]): Promise<ExportResult> {
    return contacts.map((contact) => ({
      Id: contact.id,
      EmailAddress: contact.email,
      FirstName: contact.firstname,
      LastName: contact.lastname,
      ReferralCode: contact.referralCode,
      PollsCode: contact.pollsCode,
      ContributionType: contact.contribution.type,
      ContributionMonthlyAmount: contact.contribution.monthlyAmount,
      ContributionPeriod: contact.contribution.period,
      ContributionDescription: getContributionDescription(contact.contribution),
    }));
  }
}
