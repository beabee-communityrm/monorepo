import { ApiErrorCode, PaymentFailedErrorData } from '@beabee/beabee-common';

import { BadRequestError } from 'routing-controllers';

/** The subCode of a payment whose confirmation token has started one before */
export const TOKEN_USED_SUBCODE = 'confirmation_token_used';

/** The subCode of a payment whose confirmation token was stored for too long */
export const TOKEN_EXPIRED_SUBCODE = 'confirmation_token_expired';

export class PaymentFailedError
  extends BadRequestError
  implements PaymentFailedErrorData
{
  readonly httpCode = 400;
  readonly code = ApiErrorCode.PAYMENT_FAILED;

  constructor(readonly subCode: string) {
    super(`Payment failed with code ${subCode}`);
    Object.setPrototypeOf(this, PaymentFailedError.prototype);
  }
}
