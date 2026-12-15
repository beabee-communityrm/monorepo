import type { ArgumentsCamelCase, CommandModule } from 'yargs';

import { seedApply, seedList } from '../actions/index.ts';
import type { SeedApplyArgs, SeedListArgs } from '../types/index.ts';

const seedApplyCommand: CommandModule<object, SeedApplyArgs> = {
  command: 'apply',
  describe:
    "Write a scenario to this checkout's stack; applying it again updates the same rows",
  builder: (yargs) =>
    yargs.option('scenario', {
      type: 'string',
      describe: 'The scenario to write, see seed list',
      demandOption: true,
    }),
  handler: (argv: ArgumentsCamelCase<SeedApplyArgs>) => seedApply(argv),
};

const seedListCommand: CommandModule<object, SeedListArgs> = {
  command: 'list',
  describe: 'List the scenarios and the logins of their personas',
  builder: (yargs) =>
    yargs
      .option('json', { type: 'boolean', default: false })
      .option('markdown', { type: 'boolean', default: false }),
  handler: (argv: ArgumentsCamelCase<SeedListArgs>) => seedList(argv),
};

export const seedCommand: CommandModule = {
  command: 'seed',
  describe: 'Write test data to stacks',
  builder: (yargs) =>
    yargs.command(seedApplyCommand).command(seedListCommand).demandCommand(1),
  handler: () => {},
};
