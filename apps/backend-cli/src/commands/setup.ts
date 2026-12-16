import type { CommandModule } from 'yargs';

export const setupCommand: CommandModule = {
  command: 'setup',
  describe: 'Configure system settings',
  builder: (yargs) => {
    return yargs
      .command({
        command: 'support-email',
        describe: 'Set up support email configuration',
        builder: (yargs) => {
          return yargs.option('emailDomain', {
            alias: 'e',
            type: 'string',
            describe: 'Email domain for support email',
          });
        },
        handler: async (argv) => {
          const { setupSupportEmail } =
            await import('../actions/setup/support-email.js');
          await setupSupportEmail(argv);
        },
      })
      .command({
        command: 'payment-methods',
        describe: 'Set up payment methods configuration',
        builder: (yargs) => {
          return yargs.option('paymentMethods', {
            alias: 'p',
            type: 'array',
            describe: 'List of payment methods to enable',
            choices: [
              's_card',
              's_sepa',
              's_bacs',
              's_paypal',
              'gc_direct-debit',
            ],
          });
        },
        handler: async (argv) => {
          const { setupPaymentMethods } =
            await import('../actions/setup/payment-methods.js');
          await setupPaymentMethods(argv);
        },
      })
      .command({
        command: 'admin',
        describe: 'Set up initial admin user',
        builder: (yargs) => {
          return yargs
            .option('firstname', {
              alias: 'f',
              type: 'string',
              describe: 'First name of the admin user',
            })
            .option('lastname', {
              alias: 'l',
              type: 'string',
              describe: 'Last name of the admin user',
            })
            .option('email', {
              alias: 'e',
              type: 'string',
              describe: 'Email address of the admin user',
            })
            .option('password', {
              alias: 'p',
              type: 'string',
              describe:
                'Password for the admin user (leave empty to generate reset link)',
            })
            .option('yes', {
              alias: 'y',
              type: 'boolean',
              describe: 'Skip the confirmation prompt',
              default: false,
            });
        },
        handler: async (argv) => {
          const { setupAdmin } = await import('../actions/setup/admin.js');
          await setupAdmin(argv);
        },
      })
      .command({
        command: 'integrations',
        describe: 'Set up third-party integrations',
        builder: (yargs) => {
          return yargs
            .command({
              command: 'stripe',
              describe: 'Set up Stripe integration',
              builder: (yargs) =>
                yargs
                  .option('danger', {
                    type: 'boolean',
                    description:
                      'Make the changes; without this flag the command only reports what it would do',
                    default: false,
                  })
                  .option('webhook-secret', {
                    type: 'string',
                    describe:
                      'Store this signing secret instead of creating a webhook endpoint, for a local Stripe CLI listener',
                  })
                  .option('membership-product-id', {
                    type: 'string',
                    describe:
                      'Use this existing membership product instead of creating one',
                  }),
              handler: async (argv) => {
                const { setupStripe } =
                  await import('../actions/setup/integrations.js');
                return setupStripe(
                  argv.danger,
                  argv.webhookSecret,
                  argv.membershipProductId
                );
              },
            })
            .command({
              command: 'mailchimp',
              describe: 'Set up Mailchimp integration',
              builder: (yargs) =>
                yargs.option('danger', {
                  type: 'boolean',
                  description:
                    'Make the changes; without this flag the command only reports what it would do',
                  default: false,
                }),
              handler: async (argv) => {
                const { setupMailchimp } =
                  await import('../actions/setup/integrations.js');
                return setupMailchimp(argv.danger);
              },
            })
            .command({
              command: 'idp',
              describe:
                'Apply the login policy, notification policy and branding to the identity provider',
              builder: (yargs) =>
                yargs.option('skip-email', {
                  type: 'boolean',
                  description:
                    "Leave the identity provider's email provider as it is, e.g. when it can't reach the mail server",
                  default: false,
                }),
              handler: async (argv) => {
                const { setupIdp } =
                  await import('../actions/setup/integrations.js');
                return setupIdp(argv.skipEmail);
              },
            })
            .demandCommand(1);
        },
        handler: () => {},
      })
      .command({
        command: 'system',
        describe:
          'Set up support email, payment methods and admin user in sequence',
        builder: (yargs) => {
          return yargs
            .option('emailDomain', {
              alias: 'e',
              type: 'string',
              describe: 'Email domain for support email',
            })
            .option('paymentMethods', {
              alias: 'p',
              type: 'array',
              describe: 'List of payment methods to enable',
              choices: [
                's_card',
                's_sepa',
                's_bacs',
                's_paypal',
                'gc_direct-debit',
              ],
            })
            .option('firstname', {
              alias: 'f',
              type: 'string',
              describe: 'First name of the admin user',
            })
            .option('lastname', {
              alias: 'l',
              type: 'string',
              describe: 'Last name of the admin user',
            })
            .option('email', {
              alias: 'admin-email',
              type: 'string',
              describe: 'Email address of the admin user',
            })
            .option('password', {
              alias: 'admin-password',
              type: 'string',
              describe:
                'Password for the admin user (leave empty to generate reset link)',
            })
            .option('yes', {
              alias: 'y',
              type: 'boolean',
              describe: 'Skip the confirmation prompt',
              default: false,
            });
        },
        handler: async (argv) => {
          const { setupSystem } = await import('../actions/setup/system.js');
          return setupSystem(argv);
        },
      })
      .demandCommand(1);
  },
  handler: () => {},
};
