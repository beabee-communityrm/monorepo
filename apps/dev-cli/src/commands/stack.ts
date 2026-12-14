import type { ArgumentsCamelCase, CommandModule } from 'yargs';

import { stackDestroy, stackDown, stackUp } from '../actions/index.ts';
import type { StackUpArgs } from '../types/index.ts';
import { INTEGRATIONS } from '../utils/integrations.ts';

const stackUpCommand: CommandModule<object, StackUpArgs> = {
  command: 'up',
  describe:
    "Start this checkout's stack: write .env, start the services and create a superadmin",
  builder: (yargs) =>
    yargs
      .option('fresh', {
        type: 'boolean',
        describe: "Remove the stack's data first",
        default: false,
      })
      .option('envLocal', {
        alias: 'env-local',
        type: 'string',
        describe:
          'Settings file to use instead of ~/.config/beabee/env.local, e.g. the test settings in packages/test-utils/env.local',
      })
      .option('integrations', {
        type: 'string',
        describe: `Integrations to enable, comma-separated, or none; later runs keep them. Available: ${Object.keys(INTEGRATIONS).join(', ')}`,
      }),
  handler: (argv: ArgumentsCamelCase<StackUpArgs>) => stackUp(argv),
};

export const stackCommand: CommandModule = {
  command: 'stack',
  describe: "Manage this checkout's stack",
  builder: (yargs) =>
    yargs
      .command(stackUpCommand)
      .command({
        command: 'down',
        describe: "Stop this checkout's stack and keep its data",
        handler: () => stackDown(),
      })
      .command({
        command: 'destroy',
        describe: "Remove this checkout's stack with its data",
        handler: () => stackDestroy(),
      })
      .demandCommand(1),
  handler: () => {},
};
