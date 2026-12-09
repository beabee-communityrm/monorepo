# @beabee/dev-cli

Development CLI for Beabee monorepo - provides common development tasks and utilities.

## Installation

The CLI is available as a workspace package:

```bash
# From the repository root
yarn dev-cli <command>

# From any workspace
yarn workspace @beabee/dev-cli start <command>
```

## Commands

### `generate-index`

Automatically generates index.ts files that export all TypeScript files in specified directories.

```bash
yarn dev-cli generate-index -p <directories...>
```

**Options:**

- `-p, --paths` (required): Directories where index files should be generated
- `--ext, --extension`: File extension for imports (`js`, `ts`, `none`). Default: `js`
- `-b, --baseDir`: Base directory to resolve paths from. Default: current directory

**Examples:**

```bash
# Generate index files for multiple directories
yarn dev-cli generate-index -p ./src/types ./src/utils ./src/api

# Use TypeScript extensions in imports
yarn dev-cli generate-index -p ./src/components --ext ts

# Generate for packages from monorepo root
yarn dev-cli generate-index -p packages/common/src/types packages/common/src/utils

# Specify base directory
yarn dev-cli generate-index -p ./src/types ./src/api --baseDir packages/client
```

### `generate-class-index`

Generate an index file with explicit class imports plus an aggregated array export. Used to replace glob-based class loading (e.g. TypeORM entities/migrations) under ESM.

```bash
yarn dev-cli generate-class-index --src <dir> --out <file> --export-name <name>
```

See `yarn dev-cli generate-class-index --help` for all options.

## Technical Details

- Node runs the TypeScript sources by stripping their types, without a build. Only erasable syntax works: no enums, namespaces or constructor parameter properties
- All operations are async for better performance
- Generates sorted exports for consistent output

## Extending the CLI

To add new commands:

1. Create types in `src/types/your-command.ts`
2. Create action logic in `src/actions/your-command.ts`
3. Create command definition in `src/commands/your-command.ts`, with the handler's `argv` typed as `ArgumentsCamelCase<YourCommandArgs>`
4. Export from respective index files
5. Add command to `src/index.ts`

## Development

```bash
# Type checking
yarn workspace @beabee/dev-cli run check

# Format code
yarn workspace @beabee/dev-cli run format
```

## License

This project is part of Beabee and follows its licensing terms.
