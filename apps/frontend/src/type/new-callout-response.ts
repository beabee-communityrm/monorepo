import type { CreateCalloutResponseData } from '@beabee/beabee-common';

/** A response to send to a CrowdNewsroom */
export interface NewCalloutResponse {
  /** The answers, and a guest's details and newsletter choice if given */
  data: Pick<CreateCalloutResponseData, 'answers' | 'guest' | 'newsletter'>;
  /** The captcha token, if the CrowdNewsroom asks for one */
  captchaToken?: string;
}
