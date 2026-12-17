import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { finished } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

import type { SourceExportArgs } from '../types/index.ts';
import { exportSource } from '../utils/anonymise/export.ts';
import { connectSource } from '../utils/source.ts';
import { getStackLocation } from '../utils/stack.ts';

/** Write the source database to an anonymised dump */
export async function sourceExport({
  file,
  keep,
}: SourceExportArgs): Promise<void> {
  const db = await connectSource();
  const databaseName = db.driver.database ?? 'source';
  const path =
    file ??
    join(
      getStackLocation().root,
      'exports',
      `${databaseName}-${new Date().toISOString().replace(/[:.]/g, '-')}.ndjson.gz`
    );
  if (keep.length > 0) {
    console.warn(`Exporting without anonymisation: ${keep.join(', ')}`);
  }

  await mkdir(dirname(path), { recursive: true });
  const fileStream = createWriteStream(path);
  const out = path.endsWith('.gz') ? createGzip() : fileStream;
  if (out !== fileStream) out.pipe(fileStream);
  try {
    await exportSource(db, out, keep);
  } catch (error) {
    // A partial dump would load as if it were the whole source
    fileStream.destroy();
    await rm(path, { force: true });
    throw error;
  } finally {
    await db.destroy();
  }
  out.end();
  await finished(fileStream);
  console.log(`Wrote ${path}`);
}
