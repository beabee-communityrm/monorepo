import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

import type { ImageFactoryOptions, SeedStack } from '../types/seed.ts';

/**
 * Write an SVG image to the stack's storage, as the app stores an upload
 * whose format it keeps, and return the path content and callouts refer to
 */
export async function createImage(
  stack: SeedStack | undefined,
  { id, svg, width, height }: ImageFactoryOptions
): Promise<string> {
  if (!stack) {
    throw new Error('Images need the stack, which only seed apply passes');
  }
  const { endpoint, region, bucket, accessKeyId, secretAccessKey } =
    stack.storage;
  const s3 = new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
  const imageId = `${id}.svg`;
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: `originals/${imageId}`,
        Body: svg,
        ContentType: 'image/svg+xml',
        Metadata: { width: String(width), height: String(height) },
      })
    );
  } finally {
    s3.destroy();
  }
  return `images/${imageId}`;
}
