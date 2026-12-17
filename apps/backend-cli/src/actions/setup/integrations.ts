import { config } from '@beabee/core/config';
import { createInstance } from '@beabee/core/lib/mailchimp';
import { STRIPE_WEBHOOK_EVENTS, Stripe, stripe } from '@beabee/core/lib/stripe';
import { currentLocale } from '@beabee/core/locale';
import { KNOWN_WEBHOOK_EVENTS } from '@beabee/core/providers/newsletter/MailchimpProvider';
import { runApp } from '@beabee/core/server';
import { idpService } from '@beabee/core/services/IdpService';
import { newsletterService } from '@beabee/core/services/NewsletterService';
import { optionsService } from '@beabee/core/services/OptionsService';
import { MCWebhook } from '@beabee/core/type';

/**
 * @param danger Make the changes; otherwise only report what would be done
 * @param webhookSecret Signing secret of a Stripe CLI listener. Stripe only
 * accepts public URLs for webhook endpoints, so a local instance stores the
 * listener's secret instead of creating one
 * @param membershipProductId An existing membership product to use instead
 * of creating one, e.g. one product shared by local instances
 */
export const setupStripe = async (
  danger: boolean,
  webhookSecret?: string,
  membershipProductId?: string
) => {
  if (!config.stripe.secretKey) {
    console.log('BEABEE_STRIPE_SECRETKEY not set, skipping Stripe setup');
    return;
  }

  console.log('Setting up Stripe integration...\n');

  if (!danger) {
    console.log('⚠️ Running in dry-run mode. No changes will be made.');
  }

  try {
    await runApp(async () => {
      // Step 1: Check/create membership product
      const productId = optionsService.getText('stripe-membership-product-id');

      if (membershipProductId) {
        if (danger) {
          await optionsService.set(
            'stripe-membership-product-id',
            membershipProductId
          );
        }
        console.log(`✅ Using membership product: ${membershipProductId}`);
      } else if (productId) {
        console.log(`✅ Membership product already exists: ${productId}`);
      } else {
        console.log('Creating Stripe membership product...');
        if (!danger) {
          console.log(`✅ Created membership product: [DRY RUN]`);
        } else {
          const product = await stripe.products.create({
            name: currentLocale().paymentLabels.membershipProductName,
          });
          await optionsService.set('stripe-membership-product-id', product.id);
          console.log(`✅ Created membership product: ${product.id}`);
        }
      }

      // Step 2: Check/create webhook
      if (webhookSecret) {
        if (danger) {
          await optionsService.set('stripe-webhook-secret', webhookSecret);
        }
        console.log('✅ Stored webhook secret of the local listener');
        console.log('\n🎉 Stripe integration setup completed successfully!');
        return;
      }

      const existingWebhookSecret = optionsService.getText(
        'stripe-webhook-secret'
      );
      const webhookUrl = `${config.webhookUrl}/webhook/stripe`;

      let existingWebhook;
      if (existingWebhookSecret) {
        const webhookEndpoints = await stripe.webhookEndpoints.list();
        existingWebhook = webhookEndpoints.data.find(
          (endpoint) => endpoint.url === webhookUrl
        );

        /** @deprecated One-time migration for old webhook URLs */
        if (!existingWebhook) {
          const oldWebhookUrl = `${config.audience}/webhook/stripe`;
          const webhook = webhookEndpoints.data.find(
            (endpoint) => endpoint.url === oldWebhookUrl
          );
          if (webhook) {
            if (danger) {
              await stripe.webhookEndpoints.del(webhook.id);
            }
            console.log(`🗑️ Deleted old webhook with URL ${oldWebhookUrl}`);
          } else {
            console.warn(`⚠️ Webhook secret exists but no webhook found`);
          }
        }
      }

      if (
        existingWebhook &&
        existingWebhook.api_version !== config.stripe.version
      ) {
        console.warn(
          `⚠️ Webhook API version mismatch: expected ${config.stripe.version}, got ${existingWebhook.api_version}`
        );
        if (danger) {
          await stripe.webhookEndpoints.del(existingWebhook.id);
        }
        console.log(`🗑️ Deleted existing webhook with wrong API version`);
        existingWebhook = undefined;
      }

      if (existingWebhook) {
        if (danger) {
          await stripe.webhookEndpoints.update(existingWebhook.id, {
            enabled_events: [...STRIPE_WEBHOOK_EVENTS],
          });
        }
        console.log(`✅ Updated existing webhook: ${existingWebhook.id}`);
      } else {
        console.log('Creating Stripe webhook...');
        if (!danger) {
          console.log(`✅ Created webhook endpoint: [DRY RUN]`);
        } else {
          const webhookEndpoint = await stripe.webhookEndpoints.create({
            url: webhookUrl,
            enabled_events: [...STRIPE_WEBHOOK_EVENTS],
            api_version: config.stripe.version,
            description: `Beabee webhook - created ${new Date().toISOString()}`,
          });

          await optionsService.set(
            'stripe-webhook-secret',
            webhookEndpoint.secret as string
          );
          console.log(`✅ Created webhook endpoint: ${webhookEndpoint.id}`);
        }
      }

      console.log('\n🎉 Stripe integration setup completed successfully!');
    });
  } catch (error) {
    console.error('❌ Stripe integration setup failed:');
    console.error(error);
    throw error;
  }
};

export const setupMailchimp = async (danger: boolean) => {
  if (config.newsletter.provider !== 'mailchimp') {
    console.log(
      'BEABEE_NEWSLETTER_PROVIDER is not mailchimp, skipping Mailchimp setup'
    );
    return;
  }
  console.log('Setting up Mailchimp integration...\n');

  if (!danger) {
    console.log('⚠️ Running in dry-run mode. No changes will be made.');
  }

  const { listId, webhookSecret } = config.newsletter.settings;
  const mailchimp = createInstance(config.newsletter.settings);

  // Member and admin changes should trigger our webhook, but not our own API
  // changes (which would cause a sync loop)
  const sources = { user: true, admin: true, api: false };
  const events = Object.fromEntries(KNOWN_WEBHOOK_EVENTS.map((e) => [e, true]));

  try {
    await runApp(async () => {
      // Step 1: Check/create webhook
      const webhookUrl = `${config.webhookUrl}/webhook/mailchimp`;
      const webhookUrlWithSecret = `${webhookUrl}?secret=${webhookSecret}`;

      const { data } = await mailchimp.instance.get<{ webhooks: MCWebhook[] }>(
        `lists/${listId}/webhooks`
      );

      let existingWebhook = data.webhooks.find((w) =>
        w.url.startsWith(webhookUrl)
      );

      /** @deprecated One-time migration for old webhook URLs */
      if (!existingWebhook) {
        const oldWebhookUrl = `${config.audience}/webhook/mailchimp`;
        existingWebhook = data.webhooks.find((w) =>
          w.url.startsWith(oldWebhookUrl)
        );
        if (existingWebhook) {
          console.log(
            `🗑️ Found old webhook with URL ${oldWebhookUrl}, will override it`
          );
        }
      }

      if (existingWebhook) {
        // Always update the URL in case the secret changed or something
        if (danger) {
          await mailchimp.instance.patch(
            `lists/${listId}/webhooks/${existingWebhook.id}`,
            { url: webhookUrlWithSecret, events, sources }
          );
        }
        console.log(`✅ Updated existing webhook: ${existingWebhook.id}`);
      } else {
        console.log('Creating Mailchimp webhook...');
        if (!danger) {
          console.log(`✅ Created webhook: [DRY RUN]`);
        } else {
          const { data: webhook } = await mailchimp.instance.post(
            `lists/${listId}/webhooks`,
            { url: webhookUrlWithSecret, events, sources }
          );
          console.log(`✅ Created webhook: ${webhook.id}`);
        }
      }

      // Step 2: Cache newsletter groups
      const mailchimpGroups = await newsletterService.getAllNewsletterGroups();
      if (!danger) {
        console.log(
          `Added ${mailchimpGroups.length} newsletter groups: [DRY RUN]`
        );
      } else {
        await optionsService.setJSON('newsletter-groups', mailchimpGroups);
        console.log(`✅ Cached ${mailchimpGroups.length} newsletter groups`);
      }

      console.log('\n🎉 Mailchimp integration setup completed successfully!');
    });
  } catch (error) {
    console.error('❌ Mailchimp integration setup failed:');
    console.error(error);
    throw error;
  }
};

export const setupIdp = async (skipEmail: boolean) => {
  await runApp(async () => {
    if (!idpService.isEnabled) {
      console.log(
        'BEABEE_IDP_PROVIDER not set, skipping identity provider setup'
      );
      return;
    }

    if (await idpService.setup(skipEmail)) {
      console.log('✅ Identity provider set up');
    } else {
      console.error('❌ Failed to set up identity provider');
      process.exitCode = 1;
    }
  });
};
