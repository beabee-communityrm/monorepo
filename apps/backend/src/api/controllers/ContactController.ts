import {
  ContributionType,
  GetContactWith,
  LOGIN_CODES,
  PaymentMethod,
} from '@beabee/beabee-common';
import {
  BadRequestError,
  CantUpdateContributionError,
  NoPaymentMethodError,
  NotFoundError,
  PaymentRequiresActionError,
  UnauthorizedError,
} from '@beabee/core/errors';
import { isOidcEnabled } from '@beabee/core/lib/oidc';
import { Contact } from '@beabee/core/models';
import ContactMfaService from '@beabee/core/services/ContactMfaService';
import ContactRoleService from '@beabee/core/services/ContactRoleService';
import ContactsService from '@beabee/core/services/ContactsService';
import DispatchService from '@beabee/core/services/DispatchService';
import IdpService from '@beabee/core/services/IdpService';
import NewsletterService from '@beabee/core/services/NewsletterService';
import PaymentFlowService from '@beabee/core/services/PaymentFlowService';
import PaymentService from '@beabee/core/services/PaymentService';
import {
  AuthInfo,
  PaymentFlowFormStartContribution,
  PaymentOutcome,
} from '@beabee/core/type';
import { generatePassword } from '@beabee/core/utils/auth';
import { getMonthlyAmount } from '@beabee/core/utils/payment';

import { ClassConstructor, plainToInstance } from 'class-transformer';
import { Request, Response } from 'express';
import {
  Authorized,
  Body,
  Delete,
  Get,
  JsonController,
  OnUndefined,
  Params,
  Patch,
  Post,
  Put,
  QueryParams,
  Req,
  Res,
  UseBefore,
} from 'routing-controllers';

import { CurrentAuth } from '#api/decorators/CurrentAuth';
import PartialBody from '#api/decorators/PartialBody';
import { RateLimit } from '#api/decorators/RateLimit';
import { TargetUser } from '#api/decorators/TargetUser';
import { GetContactNewsletterGroupDto } from '#api/dto';
import {
  GetActivityEventDto,
  ListActivityEventsDto,
} from '#api/dto/ActivityFeedDto';
import { GetExportQuery } from '#api/dto/BaseDto';
import { GetContactAuthMethodDto } from '#api/dto/ContactAuthMethodDto';
import {
  BatchUpdateContactDto,
  BatchUpdateContactResultDto,
  CreateContactDto,
  GetContactContributionDto,
  GetContactDto,
  GetContactOptsDto,
  ListContactsDto,
  UpdateContactDto,
} from '#api/dto/ContactDto';
import {
  CreateContactMfaDto,
  DeleteContactMfaDto,
  GetContactMfaDto,
} from '#api/dto/ContactMfaDto';
import {
  GetContactRoleDto,
  UpdateContactRoleDto,
} from '#api/dto/ContactRoleDto';
import {
  StartContributionDto,
  StartContributionWithPaymentDto,
  StartManualContributionDto,
  UpdateContributionDto,
  UpdateManualPaymentMethodDto,
  UpdatePaymentMethodDto,
} from '#api/dto/ContributionDto';
import { PaginatedDto } from '#api/dto/PaginatedDto';
import {
  CreatePaymentDto,
  CreatePaymentWithTokenDto,
  GetPaymentDto,
  ListPaymentsDto,
} from '#api/dto/PaymentDto';
import {
  CompletePaymentFlowDto,
  PaymentFlowResultDto,
  StartPaymentFlowDto,
} from '#api/dto/PaymentFlowDto';
import { ContactAuthMethodParams } from '#api/params/ContactAuthMethodParams';
import { ContactRoleParams } from '#api/params/ContactRoleParams';
import ActivityEventTransformer from '#api/transformers/ActivityEventTransformer';
import ContactExporter from '#api/transformers/ContactExporter';
import ContactRoleTransformer from '#api/transformers/ContactRoleTransformer';
import ContactTransformer from '#api/transformers/ContactTransformer';
import PaymentTransformer from '#api/transformers/PaymentTransformer';
import {
  assertCanChangeCredentials,
  assertFreshOidcLogin,
  assertOidcAuthEnabled,
  assertPasswordAuthEnabled,
} from '#api/utils/auth';
import { validateOrReject } from '#api/utils/validation';
import { endSessions } from '#core/lib/sessions';

@JsonController('/contact')
@Authorized()
export class ContactController {
  @Authorized('admin')
  @Post('/')
  async createContact(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @Body() data: CreateContactDto
  ): Promise<GetContactDto> {
    if (data.password && isOidcEnabled()) {
      throw new BadRequestError(
        'Cannot set a password when OIDC login is enabled'
      );
    }

    if (
      data.roles?.some((role) => role.role === 'superadmin') &&
      !auth.roles.includes('superadmin')
    ) {
      throw new UnauthorizedError();
    }

    const contact = await ContactsService.createContact(
      {
        email: data.email,
        firstname: data.firstname,
        lastname: data.lastname,
        ...(data.password && {
          password: await generatePassword(data.password),
        }),
      },
      data.profile,
      data.newsletter
    );

    if (data.roles) {
      for (const role of data.roles) {
        await ContactRoleService.updateContactRole(contact, role.role, role);
      }
    }

    if (data.contribution) {
      await PaymentService.startPayment(
        contact,
        this.toStartContributionForm(data.contribution),
        data.contribution.payment
      );
    }

    return ContactTransformer.convert(contact, auth, {
      with: [
        ...(data.profile ? [GetContactWith.Profile] : []),
        ...(data.newsletter ? [GetContactWith.Newsletter] : []),
        ...(data.roles ? [GetContactWith.Roles] : []),
      ],
    });
  }

  @Get('/')
  async getContacts(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @QueryParams() query: ListContactsDto
  ): Promise<PaginatedDto<GetContactDto>> {
    return await ContactTransformer.fetch(auth, query);
  }

  /**
   * Batch update multiple contacts at once based on filter rules
   *
   * This endpoint allows administrators to update multiple contacts simultaneously
   * using a set of filter rules to determine which contacts to update.
   *
   * @param auth The authenticated user's information (must be admin)
   * @param data Contains both the filter rules and the updates to apply
   * @returns The number of contacts that were affected by the update
   *
   * @example
   * // Update all contacts with a specific email domain
   * {
   *   "rules": {
   *     "condition": "AND",
   *     "rules": [{ "field": "email", "operator": "contains", "value": ["@example.com"] }]
   *   },
   *   "updates": {
   *     "profile": { "notes": "Domain migration pending" }
   *   }
   * }
   */
  @Authorized('admin')
  @Patch('/')
  async updateContacts(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @PartialBody() data: BatchUpdateContactDto
  ): Promise<BatchUpdateContactResultDto> {
    const affected = await ContactTransformer.updateWithTags(auth, data);
    return plainToInstance(BatchUpdateContactResultDto, { affected });
  }

  @Get('.csv')
  async exportContacts(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @QueryParams() query: GetExportQuery,
    @Res() res: Response
  ): Promise<Response> {
    const [exportName, exportData] = await ContactExporter.export(auth, query);
    res.attachment(exportName).send(exportData);
    return res;
  }

  @Get('/:id')
  async getContact(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    @QueryParams() query: GetContactOptsDto
  ): Promise<GetContactDto | undefined> {
    return await ContactTransformer.fetchOneById(auth, target.id, query);
  }

  @Get('/:id/activity')
  async getContactActivity(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    @QueryParams() query: ListActivityEventsDto
  ): Promise<PaginatedDto<GetActivityEventDto> | undefined> {
    return await ActivityEventTransformer.fetchByContactId(
      auth,
      target.id,
      query
    );
  }

  /**
   * Update a single contact by their ID
   *
   * This endpoint allows updating a specific contact's information. Unlike the batch update,
   * this endpoint:
   * - Can be used by non-admins to update their own contact information
   * - Returns the updated contact data
   * - Requires the contact ID in the URL
   * - Validates access rights through @TargetUser decorator
   *
   * @param auth The authenticated user's information
   * @param target The contact to update (validated through @TargetUser)
   * @param data The updates to apply to the contact
   * @returns The updated contact information
   *
   * @example
   * // Update a contact's name
   * {
   *   "firstname": "John",
   *   "lastname": "Doe"
   * }
   */
  @Patch('/:id')
  async updateContact(
    @Req() req: Request,
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    @PartialBody() data: UpdateContactDto // Should be Partial<UpdateContactDto>
  ): Promise<GetContactDto | undefined> {
    // Setting your own password needs your current one, once you have one
    if (
      data.password &&
      auth.contact?.id === target.id &&
      !isOidcEnabled() &&
      target.password.hash
    ) {
      if (!data.currentPassword) {
        throw new UnauthorizedError(LOGIN_CODES.LOGIN_FAILED);
      }
      await ContactsService.assertPassword(target, data.currentPassword);
    }

    const contact = await ContactTransformer.updateOneByContact(
      auth,
      target,
      data
    );

    if (data.password) {
      await endSessions(target.id, req.sessionID);
    }

    return contact;
  }

  @Delete('/:id')
  @OnUndefined(204)
  async deleteContact(@TargetUser() target: Contact): Promise<void> {
    await DispatchService.permanentlyDeleteContact(target);
  }

  @Get('/:id/contribution')
  async getContribution(
    @TargetUser() target: Contact
  ): Promise<GetContactContributionDto> {
    const ret = await PaymentService.getContributionInfo(target);
    return plainToInstance(GetContactContributionDto, ret);
  }

  @Patch('/:id/contribution')
  async updateContribution(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    @Body() data: UpdateContributionDto
  ): Promise<GetContactContributionDto> {
    const form = {
      monthlyAmount: getMonthlyAmount(data.amount, data.period),
      period: data.period,
      payFee: data.payFee,
      prorate: data.prorate,
    };

    // A manual contribution is the admins' to change
    const contribution = await PaymentService.getContribution(target);
    if (
      contribution.type === ContributionType.Manual &&
      !auth.roles.includes('admin')
    ) {
      throw new CantUpdateContributionError();
    }

    if (!(await PaymentService.canUpdateContribution(target, form))) {
      throw new CantUpdateContributionError();
    }

    const result = await PaymentService.processUpdateContribution(target, form);

    if (result.clientSecret) {
      throw new PaymentRequiresActionError(result.clientSecret);
    }

    return await this.getContribution(target);
  }

  /**
   * Start a contribution. A request with a payment object starts the payment
   * it names, one without starts a payment flow
   */
  @Post('/:id/contribution')
  async startContribution(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    // The request shapes have no common class, so each is validated here
    @Body({ validate: false })
    body:
      | StartContributionDto
      | StartContributionWithPaymentDto
      | StartManualContributionDto
  ): Promise<PaymentFlowResultDto | GetContactContributionDto> {
    if ('payment' in body) {
      const data = await this.toPaymentRequest(
        auth,
        body,
        StartContributionWithPaymentDto,
        StartManualContributionDto
      );
      const outcome = await PaymentService.startPayment(
        target,
        this.toStartContributionForm(data),
        data.payment
      );
      return await this.toPaymentResponse(target, outcome);
    }

    const data = plainToInstance(StartContributionDto, body);
    await validateOrReject(data);

    const form = {
      action: 'start-contribution' as const,
      monthlyAmount: getMonthlyAmount(data.amount, data.period),
      payFee: data.payFee,
      period: data.period,
    };

    if (
      !(await PaymentService.canProcessPaymentFlow(
        target,
        form,
        data.paymentMethod
      ))
    ) {
      throw new CantUpdateContributionError();
    }

    const { result } = await PaymentFlowService.startPaymentFlow(form, {
      paymentMethod: data.paymentMethod,
      completeUrl: data.completeUrl,
    });
    return plainToInstance(PaymentFlowResultDto, result);
  }

  /**
   * The login methods a contact has at the identity provider
   * @param target The target contact
   */
  @Get('/:id/auth-methods')
  async getContactAuthMethods(
    @TargetUser() target: Contact
  ): Promise<GetContactAuthMethodDto[]> {
    assertOidcAuthEnabled();
    const methods = await IdpService.listAuthMethods(target);
    return methods.map((method) =>
      plainToInstance(GetContactAuthMethodDto, method)
    );
  }

  /**
   * Remove one of a contact's login methods at the identity provider.
   * Your own contact needs a fresh login there first; admins act on other
   * contacts directly, as with MFA.
   * @param target The target contact
   */
  @OnUndefined(204)
  @Delete('/:id/auth-methods/:methodId')
  async deleteContactAuthMethod(
    @Req() req: Request,
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    @Params() { methodId }: ContactAuthMethodParams
  ): Promise<void> {
    assertOidcAuthEnabled();
    assertCanChangeCredentials(auth, target);
    if (target.id === auth.contact?.id) {
      assertFreshOidcLogin(req);
    }
    await IdpService.removeAuthMethod(target, methodId);
  }

  /**
   * Get contact multi factor authentication if exists
   * @param target The target contact
   */
  @Get('/:id/mfa')
  async getContactMfa(
    @TargetUser() target: Contact
  ): Promise<GetContactMfaDto | null> {
    assertPasswordAuthEnabled();
    const mfa = await ContactMfaService.get(target);
    return mfa ? plainToInstance(GetContactMfaDto, mfa) : null;
  }

  /**
   * Create contact multi factor authentication
   * @param target The target contact
   * @param data The data to create the contact multi factor authentication
   */
  @OnUndefined(201)
  @Post('/:id/mfa')
  async createContactMfa(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @Body() data: CreateContactMfaDto,
    @TargetUser() target: Contact
  ): Promise<void> {
    assertPasswordAuthEnabled();
    assertCanChangeCredentials(auth, target);
    await ContactMfaService.create(target, data);
  }

  /**
   * Delete contact multi factor authentication
   * @param target The target contact
   * @param data The data to delete the contact multi factor authentication
   */
  @OnUndefined(201)
  @Delete('/:id/mfa')
  @UseBefore(
    // 5 removals of your own MFA per 15 minutes; only those check a code
    RateLimit(
      {
        guest: { points: 5, duration: 15 * 60, keyPrefix: 'mfa-delete' },
        user: { points: 5, duration: 15 * 60, keyPrefix: 'mfa-delete' },
      },
      {
        when: (req) =>
          req.params.id === 'me' || req.params.id === req.auth?.contact?.id,
      }
    )
  )
  async deleteContactMfa(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    @Body() data: DeleteContactMfaDto
  ): Promise<void> {
    assertPasswordAuthEnabled();
    assertCanChangeCredentials(auth, target);
    if (target.id === auth.contact?.id) {
      if (!data.token) {
        throw new BadRequestError('Token is required to delete own MFA');
      }
      await ContactMfaService.deleteSecure(target, data.token);
    } else {
      // It's secure to call this unsecure method here because the user is an admin,
      // this is checked in the `@TargetUser()` decorator
      await ContactMfaService.deleteUnsecure(target);
    }
  }

  @OnUndefined(204)
  @Post('/:id/contribution/cancel')
  async cancelContribution(@TargetUser() target: Contact): Promise<void> {
    await PaymentService.cancelContribution(
      target,
      'cancelled-contribution-no-survey'
    );
  }

  @Post('/:id/contribution/complete')
  async completeStartContribution(
    @TargetUser() target: Contact,
    @Body() data: CompletePaymentFlowDto
  ): Promise<GetContactContributionDto> {
    const result = await PaymentFlowService.completePaymentFlowAndProcess(
      target,
      data.paymentFlowId
    );

    if (result?.clientSecret) {
      throw new PaymentRequiresActionError(result.clientSecret);
    }

    return await this.getContribution(target);
  }

  /** Remove a contact's contribution, unless a provider is collecting it */
  @Authorized('admin')
  @OnUndefined(204)
  @Delete('/:id/contribution')
  async removeContribution(@TargetUser() target: Contact): Promise<void> {
    await PaymentService.removeContribution(target);
  }

  private toStartContributionForm(
    data: StartContributionWithPaymentDto | StartManualContributionDto
  ): PaymentFlowFormStartContribution {
    return {
      action: 'start-contribution',
      monthlyAmount: getMonthlyAmount(data.amount, data.period),
      period: data.period,
      payFee: 'payFee' in data && data.payFee,
    };
  }

  /**
   * Validate a request that names its payment in a payment object. A manual
   * payment object has its own request shape and is the admins' to send
   *
   * @param auth Who sent the request
   * @param body The request body
   * @param dto The request shape
   * @param manualDto The request shape with a manual payment object
   * @returns The validated request
   */
  private async toPaymentRequest<T extends object, M extends object>(
    auth: AuthInfo,
    body: { payment?: { method?: PaymentMethod } },
    dto: ClassConstructor<T>,
    manualDto: ClassConstructor<M>
  ): Promise<T | M> {
    const isManual = body.payment?.method === PaymentMethod.Manual;
    const data = isManual
      ? plainToInstance(manualDto, body)
      : plainToInstance(dto, body);
    await validateOrReject(data);
    if (isManual && !auth.roles.includes('admin')) {
      throw new UnauthorizedError();
    }
    return data;
  }

  /**
   * Answer a request with how its payment went
   *
   * @param target The contact the payment is for
   * @param outcome How the payment went
   * @returns Where to send the member, or the contact's contribution
   */
  private async toPaymentResponse(
    target: Contact,
    outcome: PaymentOutcome
  ): Promise<PaymentFlowResultDto | GetContactContributionDto> {
    switch (outcome.status) {
      case 'redirect':
        return plainToInstance(PaymentFlowResultDto, {
          redirectUrl: outcome.redirectUrl,
        });
      case 'requires-action':
        throw new PaymentRequiresActionError(outcome.clientSecret);
      case 'done':
        return await this.getContribution(target);
    }
  }

  /**
   * Take a one-time payment. A request with a payment object takes the
   * payment it names and answers without content, one without starts a
   * payment flow
   */
  @OnUndefined(204)
  @Post('/:id/payment')
  async createOneTimePayment(
    @TargetUser() target: Contact,
    // The request shapes have no common class, so each is validated here
    @Body({ validate: false })
    body: CreatePaymentDto | CreatePaymentWithTokenDto
  ): Promise<PaymentFlowResultDto | undefined> {
    if ('payment' in body) {
      const withToken = plainToInstance(CreatePaymentWithTokenDto, body);
      await validateOrReject(withToken);
      const outcome = await PaymentService.startPayment(
        target,
        {
          action: 'create-one-time-payment',
          amount: withToken.amount,
          payFee: withToken.payFee,
        },
        withToken.payment
      );
      if (outcome.status === 'requires-action') {
        throw new PaymentRequiresActionError(outcome.clientSecret);
      }
      return;
    }

    const data = plainToInstance(CreatePaymentDto, body);
    await validateOrReject(data);

    const form = {
      action: 'create-one-time-payment' as const,
      amount: data.amount,
      payFee: data.payFee,
    };

    if (
      !(await PaymentService.canProcessPaymentFlow(
        target,
        form,
        data.paymentMethod
      ))
    ) {
      throw new CantUpdateContributionError();
    }

    const { result } = await PaymentFlowService.startPaymentFlow(form, {
      paymentMethod: data.paymentMethod,
      completeUrl: data.completeUrl,
    });
    return plainToInstance(PaymentFlowResultDto, result);
  }

  @OnUndefined(204)
  @Post('/:id/payment/complete')
  async completeOneTimePayment(
    @TargetUser() target: Contact,
    @Body() data: CompletePaymentFlowDto
  ): Promise<void> {
    await PaymentFlowService.completePaymentFlowAndProcess(
      target,
      data.paymentFlowId
    );
  }

  @Get('/:id/payment')
  async getPayments(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    @QueryParams() query: ListPaymentsDto
  ): Promise<PaginatedDto<GetPaymentDto>> {
    return PaymentTransformer.fetch(auth, {
      ...query,
      rules: {
        condition: 'AND',
        rules: [
          ...(query.rules ? [query.rules] : []),
          { field: 'contact', operator: 'equal', value: [target.id] },
        ],
      },
    });
  }

  /**
   * Replace a payment method. A request with a payment object starts the
   * payment it names, one without starts a payment flow
   */
  @Put('/:id/payment-method')
  async updatePaymentMethod(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    // The request shapes have no common class, so each is validated here
    @Body({ validate: false })
    body:
      | StartPaymentFlowDto
      | UpdatePaymentMethodDto
      | UpdateManualPaymentMethodDto
  ): Promise<PaymentFlowResultDto | GetContactContributionDto> {
    if ('payment' in body) {
      const { payment } = await this.toPaymentRequest(
        auth,
        body,
        UpdatePaymentMethodDto,
        UpdateManualPaymentMethodDto
      );
      const outcome = await PaymentService.startPayment(
        target,
        { action: 'update-payment-method' },
        payment
      );
      return await this.toPaymentResponse(target, outcome);
    }

    const data = plainToInstance(StartPaymentFlowDto, body);
    await validateOrReject(data);

    // Use existing payment method if one is not provided.
    // This means the user is changing to the same payment method but with new
    // payment details (e.g. new card). A manual one has no details to change
    const saved = (await PaymentService.getAccounts(target)).find(
      (a) => a.method
    )?.method;
    const paymentMethod =
      data.paymentMethod || (saved !== PaymentMethod.Manual && saved);
    if (!paymentMethod) {
      throw new NoPaymentMethodError();
    }

    const form = {
      action: 'update-payment-method' as const,
    };

    if (
      !(await PaymentService.canProcessPaymentFlow(target, form, paymentMethod))
    ) {
      throw new CantUpdateContributionError();
    }

    const { result } = await PaymentFlowService.startPaymentFlow(form, {
      paymentMethod,
      completeUrl: data.completeUrl,
    });
    return plainToInstance(PaymentFlowResultDto, result);
  }

  @Post('/:id/payment-method/complete')
  async completeUpdatePaymentMethod(
    @TargetUser() target: Contact,
    @Body() data: CompletePaymentFlowDto
  ): Promise<GetContactContributionDto> {
    await PaymentFlowService.completePaymentFlowAndProcess(
      target,
      data.paymentFlowId
    );
    return await this.getContribution(target);
  }

  @Authorized('admin')
  @Put('/:id/role/:roleType')
  async updateRole(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    @Params() { roleType }: ContactRoleParams,
    @Body() data: UpdateContactRoleDto
  ): Promise<GetContactRoleDto> {
    // Validate dates if both are provided
    if (
      data.dateExpires !== undefined &&
      data.dateExpires !== null &&
      data.dateAdded &&
      data.dateAdded >= data.dateExpires
    ) {
      throw new BadRequestError('dateExpires must be greater than dateAdded');
    }

    if (roleType === 'superadmin' && !auth.roles.includes('superadmin')) {
      throw new UnauthorizedError();
    }

    const role = await ContactRoleService.updateContactRole(
      target,
      roleType,
      data
    );
    return ContactRoleTransformer.convert(role);
  }

  @Authorized('admin')
  @Delete('/:id/role/:roleType')
  @OnUndefined(201)
  async deleteRole(
    @CurrentAuth({ required: true }) auth: AuthInfo,
    @TargetUser() target: Contact,
    @Params() { roleType }: ContactRoleParams
  ): Promise<void> {
    if (roleType === 'superadmin' && !auth.roles.includes('superadmin')) {
      throw new UnauthorizedError();
    }

    const revoked = await ContactRoleService.revokeContactRole(
      target,
      roleType
    );
    if (!revoked) {
      throw new NotFoundError();
    }
  }

  /**
   * Get the newsletter groups a contact is currently subscribed to
   * @param target The target contact
   */
  @Get('/:id/newsletter-groups')
  async getNewsletterGroups(
    @TargetUser() target: Contact
  ): Promise<GetContactNewsletterGroupDto[]> {
    const groups = await NewsletterService.getContactNewsletterGroups(
      target.id
    );
    return plainToInstance(GetContactNewsletterGroupDto, groups);
  }

  /**
   * Unsubscribe a contact from a single newsletter group
   * @param target The target contact
   * @param groupId The newsletter group ID
   */
  @OnUndefined(204)
  @Delete('/:id/newsletter-groups/:groupId')
  async unsubscribeNewsletterGroup(
    @TargetUser() target: Contact,
    @Params() { groupId }: { groupId: string }
  ): Promise<void> {
    await NewsletterService.unsubscribeFromNewsletterGroup(target, groupId);
  }
}
