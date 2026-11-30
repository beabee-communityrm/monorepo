import { BadRequestError, NotFoundError } from '@beabee/core/errors';
import { isOidcEnabled } from '@beabee/core/lib/oidc';
import { Password } from '@beabee/core/models';
import SignupService from '@beabee/core/services/SignupService';
import { generatePassword } from '@beabee/core/utils/auth';
import { getMonthlyAmount } from '@beabee/core/utils/payment';

import { plainToInstance } from 'class-transformer';
import { Request } from 'express';
import {
  Body,
  JsonController,
  OnUndefined,
  Post,
  Req,
  UseBefore,
} from 'routing-controllers';

import { PaymentFlowResultDto } from '#api/dto/PaymentFlowDto';
import {
  CompleteSignupFlowDto,
  ConfirmSignupResultDto,
  StartSignupFlowDto,
} from '#api/dto/SignupFlowDto';
import { SignupConfirmEmailParams } from '#api/params/SignupConfirmEmailParams';
import { grantDirectLogin, login } from '#api/utils/auth';

import { RateLimit } from '../decorators/index.js';

/** How long after the confirmation its link still logs the member in, in ms */
const CONFIRM_LOGIN_MAX_AGE = 5 * 60 * 1000;

@JsonController('/signup')
export class SignupController {
  @OnUndefined(204)
  @Post('/')
  @UseBefore(
    RateLimit({
      guest: { points: 5, duration: 60 }, // 5 sign-ups per minute per IP
      user: { points: 5, duration: 60 }, // Same limit for consistency (though authenticated users don't use this endpoint)
    })
  )
  async startSignup(
    @Body() data: StartSignupFlowDto
  ): Promise<PaymentFlowResultDto | undefined> {
    if (data.contribution && data.oneTimePayment) {
      throw new BadRequestError(
        'Cannot start signup with both contribution and one-time payment'
      );
    }

    if (data.password && isOidcEnabled()) {
      throw new BadRequestError(
        'Cannot set a password when OIDC login is enabled'
      );
    }

    const signupForm = {
      email: data.email,
      password: data.password
        ? await generatePassword(data.password)
        : Password.none,
      confirmUrl: data.confirmUrl ?? null,
      loginUrl: data.loginUrl ?? null,
      setPasswordUrl: data.setPasswordUrl ?? null,
      postConfirmUrl: data.postConfirmUrl ?? null,
      origin: data.origin || null,
      newsletterStatus: data.newsletterStatus ?? null,
      newsletterGroups: data.newsletterGroups ?? null,
      firstname: data.firstname ?? null,
      lastname: data.lastname ?? null,
    };

    if (data.contribution) {
      // Handle a recurring contribution sign up
      const result = await SignupService.startSignupWithPayment(
        signupForm,
        {
          action: 'start-contribution',
          monthlyAmount: getMonthlyAmount(
            data.contribution.amount,
            data.contribution.period
          ),
          payFee: data.contribution.payFee,
          period: data.contribution.period,
        },
        {
          paymentMethod: data.contribution.paymentMethod,
          completeUrl: data.contribution.completeUrl,
        }
      );
      return plainToInstance(PaymentFlowResultDto, result);
    } else if (data.oneTimePayment) {
      // Handle a one-time payment sign up
      const result = await SignupService.startSignupWithPayment(
        signupForm,
        {
          action: 'create-one-time-payment',
          amount: data.oneTimePayment.amount,
          payFee: data.oneTimePayment.payFee,
        },
        {
          paymentMethod: data.oneTimePayment.paymentMethod,
          completeUrl: data.oneTimePayment.completeUrl,
        }
      );
      return plainToInstance(PaymentFlowResultDto, result);
    } else {
      // Handle a no-payment sign up
      await SignupService.startSimpleSignup(signupForm);
    }
  }

  @OnUndefined(204)
  @Post('/complete')
  @UseBefore(
    RateLimit({
      guest: { points: 5, duration: 60 }, // 5 completions per minute per IP
      user: { points: 5, duration: 60 }, // Same limit for consistency (though authenticated users don't use this endpoint)
    })
  )
  async completeSignup(@Body() data: CompleteSignupFlowDto): Promise<void> {
    await SignupService.advanceSignupWithPayment(data.paymentFlowId, data);
  }

  @Post('/confirm-email')
  @UseBefore(
    RateLimit({
      guest: { points: 5, duration: 60 }, // 5 confirmations per minute per IP
      user: { points: 5, duration: 60 }, // Same limit for consistency (though authenticated users don't use this endpoint)
    })
  )
  async confirmEmail(
    @Req() req: Request,
    @Body() { joinFlowId }: SignupConfirmEmailParams
  ): Promise<ConfirmSignupResultDto> {
    const result = await SignupService.finalizeSignup(joinFlowId, true);
    if (!result) {
      throw new NotFoundError();
    }

    const {
      contact,
      clientSecret,
      postConfirmUrl,
      confirmedAt,
      loginOnConfirm,
    } = result;
    // The link logs the member in only while the confirmation is recent, so
    // a second tab or a retried request still works but the link is no
    // lasting way into the account
    if (
      loginOnConfirm &&
      confirmedAt &&
      Date.now() - confirmedAt.getTime() < CONFIRM_LOGIN_MAX_AGE
    ) {
      await login(req, contact);
      // Confirming the email is the verification a direct login stands on
      if (isOidcEnabled()) {
        grantDirectLogin(req, contact);
      }
    }

    return plainToInstance(ConfirmSignupResultDto, {
      postConfirmUrl,
      ...(clientSecret && { paymentClientSecret: clientSecret }),
    });
  }
}
