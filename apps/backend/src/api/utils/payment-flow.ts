/**
 * Whether a request is for the V2 payment flow. Its requests name how they
 * are paid in a payment object, the existing flow's requests have none
 *
 * @param body The request body
 */
export function isPaymentFlowV2Request<T extends object>(
  body: T
): body is Extract<T, { payment: unknown }> {
  return 'payment' in body;
}
