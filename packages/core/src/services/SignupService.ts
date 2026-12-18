import {
  BaseNewsletterGroupData,
  ContactOriginData,
  NewsletterStatus,
  PaymentFlowParams,
  PaymentFlowParamsStripe,
  PaymentFlowParamsV2,
  PaymentFlowResult,
  PaymentMethod,
  RESET_SECURITY_FLOW_TYPE,
} from '@beabee/beabee-common';

import config from '#config/config';
import { getRepository } from '#database';
import {
  DuplicateEmailError,
  NotFoundError,
  PaymentFailedError,
  TOKEN_EXPIRED_SUBCODE,
} from '#errors/index';
import { isOidcEnabled } from '#lib/oidc';
import { log as mainLogger } from '#logging';
import { Contact, PaymentFlow, SignupFlow } from '#models/index';
import ContactsService from '#services/ContactsService';
import EmailService from '#services/EmailService';
import IdpService from '#services/IdpService';
import NewsletterService from '#services/NewsletterService';
import OptionsService from '#services/OptionsService';
import PaymentFlowService from '#services/PaymentFlowService';
import PaymentFlowServiceV2 from '#services/PaymentFlowServiceV2';
import {
  CompletedPaymentFlowData,
  FinalizedSignup,
  PaymentFlowForm,
  PaymentFlowResultV2,
  TakenPaymentFlow,
} from '#type/index';
import { isPaymentFlowParamsV2, isPaymentFlowV2 } from '#utils/payment';

import ResetSecurityFlowService from './ResetSecurityFlowService.js';

const log = mainLogger.child({ app: 'signup-service' });

interface SignupData {
  email: string;
  loginUrl: string | null;
  postConfirmUrl: string | null;
  origin: ContactOriginData | null;
  newsletterStatus: NewsletterStatus | null;
  newsletterGroups: string[] | null;
  firstname: string | null;
  lastname: string | null;
}

/** The result of a flow that has been finalized, if it has */
function getFinalizedSignup(
  signupFlow: SignupFlow
): FinalizedSignup | undefined {
  return signupFlow.contact
    ? {
        contact: signupFlow.contact,
        postConfirmUrl: signupFlow.postConfirmUrl,
        confirmedAt: signupFlow.confirmedAt,
        loginOnConfirm: signupFlow.loginOnConfirm,
      }
    : undefined;
}

/**
 * Service that manages user signup and registration flows.
 * Handles email confirmation, account creation, and coordination with payment flows.
 */
class SignupService {
  /**
   * Starts a simple registration flow without payment, sending a confirmation email
   * @param signupData - Basic user information
   * @returns Promise that resolves when the flow is started
   */
  async startSimpleSignup(signupData: SignupData): Promise<void> {
    const signupFlow = await getRepository(SignupFlow).save({
      ...signupData,
      paymentFlowId: null,
    });

    await this.sendConfirmationEmail(signupFlow);
  }

  /**
   * Starts a signup flow with payment, coordinating between signup and payment flows
   * @param signupData - User signup information
   * @param form - Payment form data
   * @param params - Payment flow parameters
   * @returns The payment flow result for the client
   */
  async startSignupWithPayment(
    signupData: SignupData,
    form: PaymentFlowForm,
    params: PaymentFlowParams
  ): Promise<PaymentFlowResult> {
    const setup = await PaymentFlowService.startPaymentFlow(form, params);

    await getRepository(SignupFlow).save({
      ...signupData,
      paymentFlowId: setup.flow.id,
    });

    return setup.result;
  }

  /**
   * Starts a signup flow whose request names how it is paid. The payment
   * flow is stored. A provider that sends the member away has the signup go
   * on at completeSignupWithPaymentV2, any other gets the confirmation email
   * sent now. A contribution starts when the email address is confirmed, a
   * one-time payment is taken at once, for a contact that is created or
   * found for it
   * @param signupData - User signup information
   * @param form - What the payment is for
   * @param params - How it is paid
   * @returns Where to send the member, or the client secret of a one-time
   * payment they still have to authenticate
   * @throws PaymentFailedError if a one-time payment fails
   */
  async startSignupWithPaymentV2(
    signupData: SignupData,
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2
  ): Promise<PaymentFlowResultV2> {
    const storedFlow = await PaymentFlowServiceV2.storePaymentFlow(
      form,
      params
    );
    const { id } = await getRepository(SignupFlow).save({
      ...signupData,
      paymentFlowId: storedFlow.id,
    });
    if (storedFlow.redirectUrl) {
      return { status: 'redirect', redirectUrl: storedFlow.redirectUrl };
    }

    const finalized =
      form.action === 'create-one-time-payment'
        ? await this.finalizeSignup(id)
        : undefined;

    await this.sendConfirmationEmail(
      await getRepository(SignupFlow).findOneOrFail({
        where: { id },
        relations: { paymentFlow: true },
      })
    );
    return finalized?.clientSecret
      ? { status: 'requires-action', clientSecret: finalized.clientSecret }
      : { status: 'done' };
  }

  /**
   * Goes on with a signup whose member has returned from the redirect their
   * payment provider sent them on: the confirmation email is sent. The
   * provider is asked for what they set up once the email address is
   * confirmed
   * @param paymentFlowId - The provider's ID for the redirect
   */
  async completeSignupWithPaymentV2(paymentFlowId: string): Promise<void> {
    // A flow that didn't send the member away has no ID to return with
    const signupFlow = paymentFlowId
      ? await getRepository(SignupFlow).findOne({
          where: { paymentFlow: { paymentFlowId } },
          relations: { paymentFlow: true },
        })
      : null;
    if (!signupFlow?.paymentFlow || !isPaymentFlowV2(signupFlow.paymentFlow)) {
      throw new NotFoundError();
    }

    await this.sendConfirmationEmail(signupFlow);
  }

  /**
   * Advances a signup flow with payment by updating the payment flow form data
   * and sending confirmation email.
   *
   * @param paymentFlowId - The ID of the payment flow to advance
   */
  async advanceSignupWithPayment(
    paymentFlowId: string,
    data: Partial<
      Pick<PaymentFlowParamsStripe, 'firstname' | 'lastname' | 'vatNumber'>
    >
  ): Promise<void> {
    const signupFlow = await getRepository(SignupFlow).findOne({
      where: { paymentFlow: { paymentFlowId } },
      relations: { paymentFlow: true },
    });

    const paymentFlow = signupFlow?.paymentFlow;
    // A V2 flow that is stored has nothing to advance
    if (
      !signupFlow ||
      !paymentFlow ||
      isPaymentFlowParamsV2(paymentFlow.params)
    ) {
      throw new NotFoundError();
    }

    // TODO: remove once payment flow logic reworked
    for (const key of ['firstname', 'lastname', 'vatNumber'] as const) {
      if (data[key]) {
        (paymentFlow.params as PaymentFlowParamsStripe)[key] = data[key];
      }
    }
    await getRepository(PaymentFlow).save(paymentFlow);

    // Finalise one-time payments early
    if (paymentFlow.form.action === 'create-one-time-payment') {
      // Ignore a failure to create a contact here. This means this flow is
      // being processed elsewhere, probably because the user opened the URL
      // twice accidentally. Don't send the confirmation email though as
      // otherwise that will be sent twice
      if (!(await this.finalizeSignup(signupFlow.id))) {
        return;
      }
    }

    await this.sendConfirmationEmail(signupFlow);
  }

  /**
   * Sends the appropriate email for the given signup flow based on the contact's
   * status and signup type.
   * @param signupFlow The signup flow
   */
  private async sendConfirmationEmail(signupFlow: SignupFlow): Promise<void> {
    log.info('Send confirm email for signup flow ' + signupFlow.id);

    const contact = await ContactsService.findOneBy({
      email: signupFlow.email,
    });

    const isOneTime =
      signupFlow.paymentFlow?.form.action === 'create-one-time-payment';

    if (
      // Contact already exists with an active contribution
      contact?.membership?.isActive ||
      // One-time contribution and their account was previously setup
      (isOneTime && contact?.password.hash)
    ) {
      // Under OIDC login there is no local password to set
      if (isOidcEnabled() || contact.password.hash) {
        await EmailService.sendTemplateToContact(
          'email-exists-login',
          contact,
          {
            loginLink: signupFlow.loginUrl ?? config.audience + '/auth/login',
          }
        );
      } else {
        const rpFlow = await ResetSecurityFlowService.create(
          contact,
          RESET_SECURITY_FLOW_TYPE.PASSWORD
        );
        await EmailService.sendTemplateToContact(
          'email-exists-set-password',
          contact,
          {
            spLink: config.audience + '/auth/set-password/' + rpFlow.id,
          }
        );
      }
    } else {
      let firstName = signupFlow.firstname || '',
        lastName = signupFlow.lastname || '';

      // TODO: remove once payment flow logic is reworked
      if (
        signupFlow.paymentFlow &&
        !isPaymentFlowParamsV2(signupFlow.paymentFlow.params) &&
        signupFlow.paymentFlow.params.paymentMethod !==
          PaymentMethod.GoCardlessDirectDebit
      ) {
        firstName ||= signupFlow.paymentFlow.params.firstname || '';
        lastName ||= signupFlow.paymentFlow.params.lastname || '';
      }

      // User doesn't exist, their membership is inactive or they are not
      // starting a recurring contribution, ask them to confirm their email
      // address so they can continue the signup flow
      await EmailService.sendTemplateTo(
        isOneTime ? 'setup-account' : 'confirm-email',
        { email: signupFlow.email },
        {
          firstName,
          lastName,
          confirmLink: config.audience + '/join/confirm-email/' + signupFlow.id,
        }
      );
    }
  }

  /**
   * Confirms the email address of a signup flow, finalizing the flow if a
   * payment hasn't already. The first confirmation settles whether the
   * confirmation link logs in and sets the time from which it does.
   * @param signupFlowId - The ID of the signup flow to confirm
   * @returns The finalized signup, or nothing if its payment flow is being
   * completed elsewhere
   */
  async confirmSignup(
    signupFlowId: string
  ): Promise<FinalizedSignup | undefined> {
    const finalized = await this.finalizeSignup(signupFlowId);
    if (!finalized || finalized.confirmedAt) {
      return finalized;
    }

    const confirmedAt = new Date();
    // A credential set since the flow was finalized stops the login too
    const loginOnConfirm =
      finalized.loginOnConfirm &&
      !(await this.hasCredential(finalized.contact));
    await getRepository(SignupFlow).update(signupFlowId, {
      confirmedAt,
      loginOnConfirm,
    });
    return { ...finalized, confirmedAt, loginOnConfirm };
  }

  /**
   * Finalizes a signup flow: completes its payment flow and creates the
   * contact, or attaches the signup to the contact that has the email address
   * @param signupFlowId - The ID of the signup flow to finalize
   * @returns The finalized signup, or nothing if its payment flow is being
   * completed elsewhere
   */
  async finalizeSignup(
    signupFlowId: string
  ): Promise<FinalizedSignup | undefined> {
    const signupFlow = await getRepository(SignupFlow).findOne({
      where: { id: signupFlowId },
      relations: { contact: true, paymentFlow: true },
    });
    if (!signupFlow) {
      throw new NotFoundError();
    }

    const finalized = getFinalizedSignup(signupFlow);
    if (finalized) {
      return finalized;
    }

    // Atomic update, so only one request finalizes the flow
    const lock = await getRepository(SignupFlow).update(
      { id: signupFlow.id, processing: false },
      { processing: true }
    );
    if (lock.affected === 0) {
      return await this.waitForFinalizedSignup(signupFlow.id);
    }

    const existingContact = await this.findExistingContact(signupFlow);
    // Confirming must not log in to an account that has its own credential
    const loginOnConfirm =
      !existingContact || !(await this.hasCredential(existingContact));

    const paymentFlow = signupFlow.paymentFlow;
    // The params tell which payment flow service the flow belongs to. A V2
    // flow is stored and only started once the contact exists
    const paymentFlowV2 =
      paymentFlow && isPaymentFlowV2(paymentFlow) ? paymentFlow : undefined;

    const completedFlow =
      paymentFlow && !isPaymentFlowV2(paymentFlow)
        ? await PaymentFlowService.completePaymentFlowAndGetData(paymentFlow)
        : undefined;
    // A payment flow but nothing came back from the payment provicer
    if (paymentFlow && !paymentFlowV2 && !completedFlow) {
      return;
    }

    let takenFlow: TakenPaymentFlow | undefined;
    let paymentError: FinalizedSignup['paymentError'];
    if (paymentFlowV2) {
      try {
        takenFlow = await PaymentFlowServiceV2.takeStoredPaymentFlow(
          paymentFlowV2.id
        );
      } catch (err) {
        paymentError = this.getPaymentError(err, paymentFlowV2.form);
      }
    }

    const newsletterGroups = this.getKnownNewsletterGroups(signupFlow);

    // A signup changes none of an existing contact's details, and only an
    // explicit subscription may overwrite its newsletter preferences
    if (
      existingContact &&
      signupFlow.newsletterStatus === NewsletterStatus.Subscribed
    ) {
      await NewsletterService.upsertContact(existingContact, {
        status: signupFlow.newsletterStatus,
        ...(newsletterGroups && { groups: newsletterGroups }),
      });
    }

    const contact =
      existingContact ??
      (await this.createContactFromSignup(
        signupFlow,
        newsletterGroups,
        takenFlow?.contactData ?? completedFlow?.data
      ));

    let clientSecret: string | undefined;
    if (takenFlow) {
      try {
        const result = await PaymentFlowServiceV2.startTakenPaymentFlow(
          contact,
          takenFlow
        );
        if (result.status === 'requires-action') {
          clientSecret = result.clientSecret;
        }
      } catch (err) {
        paymentError = this.getPaymentError(err, takenFlow.flow.form);
      }
    } else if (completedFlow) {
      clientSecret = (
        await PaymentFlowService.processCompletedFlow(
          contact,
          completedFlow.flow
        )
      )?.clientSecret;
    }

    if (paymentError) {
      await EmailService.sendTemplateToContact(
        'contribution-didnt-start',
        contact
      );
    } else if (
      !paymentFlow ||
      paymentFlow.form.action === 'start-contribution'
    ) {
      // Only send welcome email to non-payment signups or those starting a
      // contribution. One-time contributors get a separate email
      await EmailService.sendTemplateToContact('welcome', contact);
    }

    await getRepository(SignupFlow).update(signupFlow.id, {
      contactId: contact.id,
      loginOnConfirm,
    });

    return {
      contact,
      postConfirmUrl: signupFlow.postConfirmUrl,
      confirmedAt: null,
      loginOnConfirm,
      ...(clientSecret && { clientSecret }),
      ...(paymentError && { paymentError }),
    };
  }

  /**
   * Tells why the payment of a signup failed. A contribution whose payment
   * fails leaves the signup to finish without it. A one-time payment is taken
   * in the request that asked for it, so its failure is that request's error
   * @param err - What the payment flow threw
   * @param form - What the payment is for
   * @returns Why the contribution was not started
   * @throws The error, unless it is a contribution's failed payment
   */
  private getPaymentError(
    err: unknown,
    form: PaymentFlowForm
  ): NonNullable<FinalizedSignup['paymentError']> {
    if (
      err instanceof PaymentFailedError &&
      form.action === 'start-contribution'
    ) {
      log.info(`Payment of a signup failed with ${err.subCode}`);
      return err.subCode === TOKEN_EXPIRED_SUBCODE ? 'expired' : 'failed';
    }
    throw err;
  }

  /**
   * The contact that has the flow's email address, if any
   * @throws DuplicateEmailError if an active member starts a contribution
   */
  private async findExistingContact(
    signupFlow: SignupFlow
  ): Promise<Contact | undefined> {
    const contact = await ContactsService.findOne({
      where: { email: signupFlow.email },
      relations: { profile: true, newsletter: true },
    });
    if (
      contact?.membership?.isActive &&
      signupFlow.paymentFlow?.form.action === 'start-contribution'
    ) {
      throw new DuplicateEmailError(contact.email);
    }
    return contact;
  }

  /**
   * Waits for the request that holds the flow's lock to finalize it. The lock
   * is never released, so a flow that failed looks the same as one in
   * progress and the wait has to give up.
   */
  private async waitForFinalizedSignup(
    signupFlowId: string
  ): Promise<FinalizedSignup> {
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const signupFlow = await getRepository(SignupFlow).findOne({
        where: { id: signupFlowId },
        relations: { contact: true },
      });
      const finalized = signupFlow && getFinalizedSignup(signupFlow);
      if (finalized) {
        return finalized;
      }
    }
    throw new Error(`Signup flow ${signupFlowId} was not finalized in time`);
  }

  /** The flow's newsletter groups that still exist: groups can be removed after a flow starts */
  private getKnownNewsletterGroups(
    signupFlow: SignupFlow
  ): string[] | undefined {
    const knownGroupIds = OptionsService.getJSON('newsletter-groups').map(
      (group: BaseNewsletterGroupData) => group.id
    );
    return signupFlow.newsletterGroups?.filter((id) =>
      knownGroupIds.includes(id)
    );
  }

  /** Creates the contact for a signup, with the name from its payment if the signup has none */
  private async createContactFromSignup(
    signupFlow: SignupFlow,
    newsletterGroups: string[] | undefined,
    paymentData: Partial<CompletedPaymentFlowData> | undefined
  ): Promise<Contact> {
    const firstname = signupFlow.firstname || paymentData?.firstname;
    const lastname = signupFlow.lastname || paymentData?.lastname;
    return await ContactsService.createContact(
      {
        email: signupFlow.email,
        ...(firstname && { firstname }),
        ...(lastname && { lastname }),
      },
      {
        ...(paymentData?.vatNumber && { vatNumber: paymentData.vatNumber }),
        ...(paymentData?.billingAddress &&
          OptionsService.getBool('show-mail-opt-in') && {
            deliveryAddress: paymentData.billingAddress,
          }),
      },
      {
        status:
          signupFlow.newsletterStatus ??
          OptionsService.getText('newsletter-default-status'),
        ...(newsletterGroups && { groups: newsletterGroups }),
      },
      signupFlow.origin
    );
  }

  /**
   * Whether the contact can already log in: a password under Local Login, a
   * login method at the identity provider under OIDC login. An unlinked
   * contact or a failed lookup counts as having one.
   */
  private async hasCredential(contact: Contact): Promise<boolean> {
    if (!isOidcEnabled()) {
      return !!contact.password.hash;
    }
    if (!contact.idpSubject) {
      return true;
    }
    try {
      return (await IdpService.listAuthMethods(contact)).length > 0;
    } catch (err) {
      log.error(`Failed to list login methods of contact ${contact.id}`, err);
      return true;
    }
  }

  /**
   * Permanently deletes all signup flows associated with a contact
   * @param contact The contact
   */
  async permanentlyDeleteContact(contact: Contact): Promise<void> {
    await getRepository(SignupFlow).delete({ contactId: contact.id });
  }
}

export const signupService = new SignupService();
export default signupService;
