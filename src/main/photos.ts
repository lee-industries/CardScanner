/**
 * Card photos in the shared Vercel Blob store, at the same paths the website uses: `photos/<uuid>.<ext>`.
 * The card row stores only the file name.
 */
import { get, list, put } from '@vercel/blob';
import { randomUUID } from 'node:crypto';
import { PHOTO_NAME } from '../core/records';
import { getSettings } from './settings';

export class PhotoError extends Error {}

const blobPath = (name: string) => `photos/${name}`;
const contentType = (name: string) => (name.endsWith('.jpg') ? 'image/jpeg' : name.endsWith('.png') ? 'image/png' : 'image/webp');

function options() {
  const { blobToken, blobAccess } = getSettings();
  if (!blobToken) throw new PhotoError('Add the Blob token in Settings (BLOB_READ_WRITE_TOKEN from Vercel → Storage → Blob).');
  return { token: blobToken, access: blobAccess };
}

/** Stores a photo and returns its file name for the card row. */
export async function savePhoto(bytes: Uint8Array, ext: 'jpg' | 'png' | 'webp'): Promise<string> {
  const name = `${randomUUID()}.${ext}`;
  try {
    await put(blobPath(name), Buffer.from(bytes), { ...options(), contentType: contentType(name), addRandomSuffix: false });
  } catch (error) {
    if (error instanceof PhotoError) throw error;
    throw new PhotoError(`Could not upload the photo: ${error instanceof Error ? error.message : error}`);
  }
  return name;
}

export async function readPhoto(name: string): Promise<Response> {
  if (!PHOTO_NAME.test(name)) return new Response(null, { status: 404 });
  try {
    const result = await get(blobPath(name), options());
    if (result?.statusCode !== 200) return new Response(null, { status: 404 });
    return new Response(result.stream, { headers: { 'Content-Type': contentType(name), 'Cache-Control': 'max-age=86400' } });
  } catch {
    return new Response(null, { status: 502 });
  }
}

/** Cheap check that the token works (lists at most one photo). */
export async function checkBlob(): Promise<void> {
  try { await list({ token: options().token, prefix: 'photos/', limit: 1 }); }
  catch (error) {
    if (error instanceof PhotoError) throw error;
    throw new PhotoError(`The Blob store rejected the token: ${error instanceof Error ? error.message : error}`);
  }
}
