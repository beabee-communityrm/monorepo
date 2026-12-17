#!/usr/bin/env node
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

import packageJson from '../package.json' with { type: 'json' };
import {
  generateClassIndexCommand,
  generateIndexCommand,
  seedCommand,
  sourceCommand,
  stackCommand,
} from './commands/index.ts';

await yargs(hideBin(process.argv))
  .command(generateIndexCommand)
  .command(generateClassIndexCommand)
  .command(stackCommand)
  .command(seedCommand)
  .command(sourceCommand)
  .demandCommand(1, 'You need at least one command before moving on')
  .version(packageJson.version)
  .scriptName('yarn dev-cli')
  .strict()
  .help()
  .parseAsync();
