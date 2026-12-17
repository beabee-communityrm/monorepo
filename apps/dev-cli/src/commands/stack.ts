import type { ArgumentsCamelCase, CommandModule } from 'yargs';

import {
  stackDestroy,
  stackInfo,
  stackStop,
  stackUp,
  stackUrl,
} from '../actions/index.ts';
import type {
  StackDestroyArgs,
  StackUpArgs,
  StackUrlArgs,
} from '../types/index.ts';
import { INTEGRATIONS } from '../utils/integrations.ts';

const stackUpCommand: CommandModule<object, StackUpArgs> = {
  command: 'up',
  describe:
    "Start this checkout's stack: write .env, start the services and create a superadmin",
  builder: (yargs) =>
    yargs
      .option('fresh', {
        type: 'boolean',
        describe:
          "Remove the stack's data first, and what it created in its integrations' accounts",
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
      })
      .option('scenario', {
        type: 'string',
        describe:
          'Write this scenario to the database, see seed list, or none; dev if not given',
      })
      .option('fromSource', {
        alias: 'from-source',
        type: 'boolean',
        default: false,
        describe:
          "Replace the stack's data with the database in SOURCE_DATABASE_URL, anonymised",
      })
      .option('fromDump', {
        alias: 'from-dump',
        type: 'string',
        describe: "Replace the stack's data with this dump",
      }),
  handler: (argv: ArgumentsCamelCase<StackUpArgs>) => stackUp(argv),
};

const stackDestroyCommand: CommandModule<object, StackDestroyArgs> = {
  command: 'destroy',
  describe:
    "Remove this checkout's stack with its data, and what it created in its integrations' accounts",
  builder: (yargs) =>
    yargs.option('yes', {
      type: 'boolean',
      describe:
        "Delete the stack's objects in the integrations' accounts without asking",
      default: false,
    }),
  handler: (argv: ArgumentsCamelCase<StackDestroyArgs>) => stackDestroy(argv),
};

const stackUrlCommand: CommandModule<object, StackUrlArgs> = {
  command: 'url',
  describe: "Print this checkout's stack URL",
  builder: (yargs) =>
    yargs.option('vite', {
      type: 'boolean',
      describe: "Print the `yarn dev` server's URL instead",
      default: false,
    }),
  handler: (argv: ArgumentsCamelCase<StackUrlArgs>) => stackUrl(argv),
};

export const stackCommand: CommandModule = {
  command: 'stack',
  describe: "Manage this checkout's stack",
  builder: (yargs) =>
    yargs
      .command(stackUpCommand)
      .command({
        command: 'stop',
        describe: "Stop this checkout's stack and keep its data",
        handler: () => stackStop(),
      })
      .command(stackDestroyCommand)
      .command({
        command: 'info',
        describe:
          "Print this checkout's stack URLs and login, as stack up does",
        handler: () => stackInfo(),
      })
      .command(stackUrlCommand)
      .demandCommand(1),
  handler: () => {},
};
