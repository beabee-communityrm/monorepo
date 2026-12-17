import type { ArgumentsCamelCase, CommandModule } from 'yargs';

import { sourceCheck, sourceExport } from '../actions/index.ts';
import type { SourceExportArgs } from '../types/index.ts';

const sourceCheckCommand: CommandModule = {
  command: 'check',
  describe:
    'Print the last migration and row counts of the beabee database in SOURCE_DATABASE_URL, and whether this checkout can load its data',
  handler: () => sourceCheck(),
};

const sourceExportCommand: CommandModule<object, SourceExportArgs> = {
  command: 'export',
  describe:
    'Write the beabee database in SOURCE_DATABASE_URL to an anonymised dump',
  builder: (yargs) =>
    yargs
      .option('file', {
        type: 'string',
        describe:
          'The dump file, gzipped when its name ends in .gz; by default exports/<database>-<time>.ndjson.gz',
      })
      .option('keep', {
        type: 'string',
        array: true,
        default: [],
        describe:
          'A table or table.column to export without anonymisation; repeatable',
      }),
  handler: (argv: ArgumentsCamelCase<SourceExportArgs>) => sourceExport(argv),
};

export const sourceCommand: CommandModule = {
  command: 'source',
  describe: 'Read another beabee database',
  builder: (yargs) =>
    yargs
      .command(sourceCheckCommand)
      .command(sourceExportCommand)
      .demandCommand(1),
  handler: () => {},
};
