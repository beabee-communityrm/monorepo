import type { CommandModule } from 'yargs';

export const databaseCommand: CommandModule = {
  command: 'database',
  describe: 'Database management commands',
  builder: (yargs) =>
    yargs
      .command({
        command: 'import-callout-responses <slug>',
        describe:
          'Import callout responses from CSV (headers must be slideId.componentKey).',
        builder: (yargs) =>
          yargs
            .positional('slug', {
              type: 'string',
              demandOption: true,
              description: 'Slug of the target callout',
            })
            .option('file', {
              type: 'string',
              description: 'Path to CSV file (default: read from stdin)',
            })
            .option('danger', {
              type: 'boolean',
              description:
                'Make the changes; without this flag the command only reports what it would do',
              default: false,
            })
            .option('failOnUnknown', {
              type: 'boolean',
              description:
                'Abort on any unknown label rather than logging a warning and continuing.',
              default: false,
            })
            .option('dateFormat', {
              type: 'string',
              description:
                'Moment format string for the created_at column. Default ISO. Examples: "DD.MM.YYYY HH:mm:ss" (European), "M.D.YYYY H:mm:ss" (US Google Forms export).',
              default: 'YYYY-MM-DDTHH:mm:ss',
            }),
        handler: async (argv) => {
          const { importCalloutResponses } =
            await import('../actions/database/import-callout-responses.js');
          return importCalloutResponses({
            slug: argv.slug as string,
            danger: argv.danger,
            failOnUnknown: argv.failOnUnknown as boolean,
            dateFormat: argv.dateFormat as string,
            ...(argv.file ? { file: argv.file as string } : {}),
          });
        },
      })
      .command({
        command: 'clean',
        describe: 'Clean old data from the database',
        handler: async () => {
          const { cleanDatabase } =
            await import('../actions/database/clean.js');
          return cleanDatabase();
        },
      })
      .demandCommand(1),
  handler: () => {},
};
