import type { ArgumentsCamelCase, CommandModule } from 'yargs';

import { generateIndex } from '../actions/index.ts';
import type { GenerateIndexArgs } from '../types/index.ts';

export const generateIndexCommand: CommandModule<object, GenerateIndexArgs> = {
  command: 'generate-index',
  describe: 'Generate index.ts files for specified directories',
  builder: (yargs) => {
    return yargs
      .option('paths', {
        alias: 'p',
        type: 'string',
        array: true,
        describe: 'Directories where index files should be generated',
        demandOption: true,
      })
      .option('extension', {
        alias: 'ext',
        describe: 'File extension to use for imports',
        choices: ['js', 'ts', 'none'] as const,
        default: 'js' as const,
      })
      .option('baseDir', {
        alias: 'b',
        type: 'string',
        describe: 'Base directory to resolve paths from',
        default: process.cwd(),
      })
      .example(
        'yarn dev-cli generate-index -p ./src/types ./src/utils',
        'Generate index files for types and utils directories'
      )
      .example(
        'yarn dev-cli generate-index -p ./src/api --ext ts',
        'Generate index files using .ts extensions'
      );
  },
  handler: (argv: ArgumentsCamelCase<GenerateIndexArgs>) => generateIndex(argv),
};
