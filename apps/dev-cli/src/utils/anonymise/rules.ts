import type {
  ActivityEvent,
  CalloutResponse,
  CalloutResponseComment,
  CalloutTag,
  Contact,
  ContactContribution,
  ContactPaymentAccount,
  ContactProfile,
  ContactTag,
  Email,
  EmailMailing,
  Option,
  Payment,
  PaymentFlow,
  ProjectContact,
  ProjectEngagement,
  SignupFlow,
} from '@beabee/test-utils/database';

import type { ColumnRules, TableExport } from '../../types/index.ts';
import { collectFormSchema, fakeAnswers } from './answers.ts';
import {
  fake,
  fixed,
  json,
  keep,
  keepTable,
  nullify,
  providerId,
  table,
  uniqueCode,
} from './fake.ts';

const contactEmail = fake((c) =>
  c.email({ domain: 'fake.beabee.io', length: 10 })
);
const guestEmail = fake((c) => c.email({ domain: 'example.com', length: 10 }));
const firstName = fake((c) => c.first());
const lastName = fake((c) => c.last());
const subscriptionId = providerId('SB');
const paymentId = providerId('PM');

// Options that hold credentials; a stack without them uses the defaults
const secretOptions = ['stripe-webhook-secret', 'zitadel-claims-signing-key'];

// The password's columns aren't properties of Contact, so they are added
// to these in the table's rules
const contactColumns: ColumnRules<Contact> = {
  id: keep,
  email: contactEmail,
  firstname: firstName,
  lastname: lastName,
  joined: keep,
  lastSeen: keep,
  referralCode: uniqueCode,
  pollsCode: uniqueCode,
  idpSubject: nullify,
};

/**
 * How each table of the source is exported. Every column needs a rule, except
 * in tables with `otherColumns` and foreign key columns, which hold only IDs
 */
export const rules: Record<string, TableExport> = {
  activity_event: table<ActivityEvent>({
    id: keep,
    targetId: keep,
    actorType: keep,
    actorId: keep,
    createdAt: keep,
    eventType: keep,
    metadata: json({
      paymentId,
      subscriptionId,
      recipient: contactEmail,
    }),
  }),
  api_key: 'drop',
  callout: { columns: { formSchema: collectFormSchema }, otherColumns: keep },
  callout_response: table<CalloutResponse>({
    id: keep,
    guestName: fake((c) => c.name()),
    guestEmail,
    answers: fakeAnswers,
    createdAt: keep,
    updatedAt: keep,
    bucket: keep,
    number: keep,
    newsletter: keep,
  }),
  callout_response_comment: table<CalloutResponseComment>({
    id: keep,
    createdAt: keep,
    updatedAt: keep,
    text: fake((c) => c.paragraph()),
  }),
  callout_response_segment: keepTable,
  callout_response_tag: keepTable,
  callout_reviewer: keepTable,
  callout_tag: table<CalloutTag>({
    id: keep,
    name: fake((c) => c.word()),
    description: fake((c) => c.sentence()),
  }),
  callout_variant: keepTable,
  contact: {
    columns: {
      ...contactColumns,
      passwordHash: fixed(''),
      passwordSalt: fixed(''),
      passwordIterations: fixed(0),
      passwordTries: fixed(0),
    },
    // In schemas before SplitPaymentAccounts
    formerColumns: {
      contributionType: keep,
      contributionPeriod: keep,
      contributionMonthlyAmount: keep,
    },
    neverKept: ['passwordHash', 'passwordSalt'],
  },
  contact_contribution: table<ContactContribution>(
    {
      cancelledAt: keep,
      subscriptionId,
      payFee: keep,
      nextAmount: keep,
      provider: keep,
      period: keep,
      monthlyAmount: keep,
    },
    {
      // In schemas before SplitPaymentAccounts
      formerColumns: {
        method: keep,
        customerId: providerId('CU'),
        mandateId: providerId('MD'),
      },
    }
  ),
  contact_mfa: 'drop',
  contact_newsletter: keepTable,
  contact_payment_account: table<ContactPaymentAccount>({
    provider: keep,
    customerId: providerId('CU'),
    mandateId: providerId('MD'),
    method: keep,
  }),
  contact_profile: table<ContactProfile>({
    description: fake((c) => c.sentence()),
    bio: fake((c) => c.paragraph()),
    notes: fake((c) => c.sentence()),
    telephone: fake((c) => c.phone()),
    twitter: fake((c) => c.twitter()),
    preferredContact: fake((c) => c.pickone(['email', 'phone'])),
    deliveryOptIn: keep,
    deliveryAddress: json({
      line1: fake((c) => c.address()),
      line2: fake((c) => c.pickone(['Cabot', 'Easton', 'Southmead'])),
      city: fixed('Bristol'),
      postcode: fixed('BS1 1AA'),
    }),
    organisation: fake((c) => c.company()),
    vatNumber: fixed('DE123456789'),
  }),
  contact_role: keepTable,
  contact_tag: table<ContactTag>({
    id: keep,
    name: fake((c) => c.word()),
    description: fake((c) => c.sentence()),
  }),
  contact_tag_assignments: keepTable,
  content: keepTable,
  email: table<Email>({
    id: keep,
    date: keep,
    name: fake((c) => c.sentence({ words: 3 })),
    fromName: fake((c) => c.name()),
    fromEmail: contactEmail,
    subject: fake((c) => c.sentence({ words: 5 })),
    body: fake((c) => c.paragraph({ sentences: 3 })),
    templateId: keep,
  }),
  email_mailing: table<EmailMailing>({
    id: keep,
    createdDate: keep,
    sentDate: keep,
    recipients: fake((c) => [
      {
        Email: c.email({ domain: 'fake.beabee.io' }),
        Name: c.name(),
        FirstName: c.first(),
        LastName: c.last(),
      },
    ]),
    emailField: fixed('Email'),
    nameField: fixed('Name'),
    mergeFields: fixed({ FirstName: 'FirstName', LastName: 'LastName' }),
  }),
  export: keepTable,
  export_item: keepTable,
  migrations: 'drop',
  notice: keepTable,
  option: table<Option>(
    { key: keep, value: keep },
    { skipRow: (row) => secretOptions.includes(String(row.key)) }
  ),
  page_settings: keepTable,
  payment: table<Payment>({
    id: paymentId,
    subscriptionId,
    status: keep,
    description: fixed('Anonymised Payment'),
    amount: fake((c) => c.floating({ min: 0, max: 50, fixed: 2 })),
    amountRefunded: fake((c) => c.floating({ min: 0, max: 50, fixed: 2 })),
    chargeDate: keep,
    createdAt: keep,
    updatedAt: keep,
    type: keep,
  }),
  payment_flow: table<PaymentFlow>({
    id: keep,
    date: keep,
    paymentFlowId: providerId('PF'),
    params: json({
      firstname: firstName,
      lastname: lastName,
      vatNumber: fixed('DE123456789'),
    }),
    form: keep,
    processing: keep,
  }),
  payment_flow_old: 'drop',
  project: keepTable,
  project_contact: table<ProjectContact>({
    id: keep,
    tag: fake((c) => c.profession()),
  }),
  project_engagement: table<ProjectEngagement>({
    id: keep,
    date: keep,
    type: keep,
    notes: fake((c) => c.sentence()),
  }),
  referral: keepTable,
  referral_gift: keepTable,
  reset_security_flow: keepTable,
  segment: keepTable,
  segment_contact: keepTable,
  segment_ongoing_email: keepTable,
  session: 'drop',
  signup_flow: table<SignupFlow>(
    {
      id: keep,
      date: keep,
      email: contactEmail,
      loginUrl: fixed('https://fake.beabee.io/login'),
      setPasswordUrl: fixed('https://fake.beabee.io/set-password'),
      confirmUrl: fixed('https://fake.beabee.io/confirm'),
      postConfirmUrl: fixed('https://fake.beabee.io/'),
      processing: keep,
      origin: keep,
      newsletterStatus: keep,
      newsletterGroups: keep,
      confirmedAt: keep,
      firstname: firstName,
      lastname: lastName,
      loginOnConfirm: keep,
    },
    {
      // In schemas before DropSignupFlowPassword
      formerColumns: {
        passwordHash: fixed(''),
        passwordSalt: fixed(''),
        passwordIterations: fixed(0),
        passwordTries: fixed(0),
      },
      neverKept: ['passwordHash', 'passwordSalt'],
    }
  ),
  typeorm_metadata: 'drop',
};
