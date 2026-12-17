import type { CommandModule } from 'yargs';

import { sourceCheck } from '../actions/index.ts';

const sourceCheckCommand: CommandModule = {
  command: 'check',
  describe:
    'Print the last migration and row counts of the beabee database in SOURCE_DATABASE_URL, and whether this checkout can load its data',
  handler: () => sourceCheck(),
};

export const sourceCommand: CommandModule = {
  command: 'source',
  describe: 'Read another beabee database',
  builder: (yargs) => yargs.command(sourceCheckCommand).demandCommand(1),
  handler: () => {},
};
