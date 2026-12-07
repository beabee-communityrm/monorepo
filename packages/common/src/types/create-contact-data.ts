import type {
  ContactRoleData,
  StartManualContributionData,
  UpdateContactData,
} from './index.js';

export interface CreateContactData extends UpdateContactData {
  email: string;
  firstname: string;
  lastname: string;
  roles?: ContactRoleData[];
  contribution?: StartManualContributionData;
}
