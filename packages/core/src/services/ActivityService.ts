import { ActivityActor, ActivityEventType } from '@beabee/beabee-common';

import { getRepository } from '#database';
import { actorContext } from '#lib/actor-context';
import { log as mainLogger } from '#logging';
import { ActivityEvent } from '#models/index';

const log = mainLogger.child({ app: 'activity-service' });

class ActivityService {
  /**
   * Add event to activity events table
   * Event actor type and ID are obtained from the current request
   * @param event event containing contact ID, event type and metadata (if any)
   */
  async addEvent<T extends ActivityEventType>(
    event: Pick<ActivityEvent<T>, 'targetId' | 'eventType' | 'metadata'> &
      Partial<ActivityActor>
  ): Promise<void> {
    try {
      log.info(
        `Added event of type ${event.eventType} for target ${event.targetId}`
      );
      await getRepository(ActivityEvent).insert({
        ...actorContext.get(),
        ...event,
      });
    } catch (err) {
      log.error(
        `Failed to log event ${event.eventType} for target ${event.targetId}`,
        err
      );
    }
  }

  /**
   * Add multiple events to the activity events table in a single batch insert
   * Event actor type and ID are obtained from the current request
   * @param events events containing contact ID, event type and metadata (if any)
   */
  async addEvents<T extends ActivityEventType>(
    events: (Pick<ActivityEvent<T>, 'targetId' | 'eventType' | 'metadata'> &
      Partial<ActivityActor>)[]
  ): Promise<void> {
    if (events.length === 0) return;
    try {
      log.info(`Added ${events.length} events`);
      const actor = actorContext.get();
      await getRepository(ActivityEvent).insert(
        events.map((event) => ({ ...actor, ...event }))
      );
    } catch (err) {
      log.error(`Failed to log ${events.length} events`, err);
    }
  }

  /**
   * Whether a successful payment event has been added for a payment
   * @param contactId The contact the payment belongs to
   * @param paymentId The ID of the payment
   */
  async hasSuccessfulPayment(
    contactId: string,
    paymentId: string
  ): Promise<boolean> {
    return await getRepository(ActivityEvent)
      .createQueryBuilder('event')
      .where('event.targetId = :contactId', { contactId })
      .andWhere('event.eventType = :eventType', {
        eventType: ActivityEventType.ContactPaymentSuccessful,
      })
      .andWhere("event.metadata ->> 'paymentId' = :paymentId", { paymentId })
      .getExists();
  }
}

export const activityService = new ActivityService();
export default activityService;
