import { GetContactWith } from '../index.js';
import type {
  ContactContributionData,
  ContactNewsletterData,
  ContactProfileData,
  ContactRoleData,
  GetContactData,
  Noop,
  PaymentSource,
} from './index.js';

export type GetContactDataWith<With extends GetContactWith | void> =
  GetContactData &
    (GetContactWith.Profile extends With
      ? { profile: ContactProfileData }
      : Noop) &
    (GetContactWith.Contribution extends With
      ? { contribution: Omit<ContactContributionData, 'paymentSource'> }
      : Noop) &
    (GetContactWith.PaymentSource extends With
      ? { paymentSource?: PaymentSource }
      : Noop) &
    (GetContactWith.Newsletter extends With
      ? { newsletter: ContactNewsletterData }
      : Noop) &
    (GetContactWith.Roles extends With ? { roles: ContactRoleData[] } : Noop) &
    (GetContactWith.Tags extends With
      ? { tags: { id: string; name: string }[] }
      : Noop) &
    (GetContactWith.IsReviewer extends With ? { isReviewer: boolean } : Noop);
