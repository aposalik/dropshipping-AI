import { writeFile, mkdir, access } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { execute } from '@/lib/db';

/* Theme ZIP storage that works on Vercel.

   Vercel serverless has a read-only project filesystem (only /tmp is writable)
   and is stateless across invocations, so the old approach of writing the
   uploaded ZIP to process.cwd()/user-themes broke on the live server:
   - upload EROFS'd on write
   - build/download ENOENT'd because a later invocation couldn't see the file

   Fix: the ZIP bytes live in the DB (store_builder_templates.zip_base64). At
   read time we materialize them to /tmp (writable) and hand back a local path.
   Local dev still works via the on-disk fallback in the legacy user-themes dir. */

const LEGACY_THEMES_DIR = join(process.cwd(), 'user-themes');

/** Write bytes to a writable temp path (for the synchronous analyze step). */
export async function writeTempZip(zipFilename: string, bytes: Buffer): Promise<string> {
  const dir = join(tmpdir(), 'sb-themes');
  await mkdir(dir, { recursive: true });
  const p = join(dir, zipFilename);
  await writeFile(p, bytes);
  return p;
}

/** Persist the base64 of a template's ZIP into the DB row. */
export async function saveTemplateZipBase64(templateId: number, bytes: Buffer): Promise<void> {
  await execute(
    'UPDATE store_builder_templates SET zip_base64 = ? WHERE id = ?',
    [bytes.toString('base64'), templateId],
  );
}

interface TemplateZipRow { zip_filename: string; zip_base64: string | null }

/** Return a readable local path to a template's ZIP, materializing DB bytes to
 *  /tmp when needed. Throws a clear error if neither source has the file. */
export async function materializeTemplateZip(templateId: number): Promise<string> {
  const row = (await execute(
    'SELECT zip_filename, zip_base64 FROM store_builder_templates WHERE id = ?',
    [templateId],
  )).rows[0] as unknown as TemplateZipRow | undefined;

  if (!row) throw new Error(`Template ${templateId} not found`);

  // Preferred: bytes stored in the DB (works on Vercel).
  if (row.zip_base64) {
    return writeTempZip(row.zip_filename, Buffer.from(row.zip_base64, 'base64'));
  }

  // Fallback: legacy on-disk file (local dev, or rows uploaded before this fix).
  const legacyPath = join(LEGACY_THEMES_DIR, row.zip_filename);
  try {
    await access(legacyPath);
    return legacyPath;
  } catch {
    throw new Error(
      `Theme ZIP for template ${templateId} is not in the database and not on disk. `
      + `Re-upload the theme in Store Builder (older templates were stored on the local `
      + `filesystem, which does not exist on the server).`,
    );
  }
}

/** Raw bytes of a template's ZIP (for the download route). */
export async function readTemplateZipBytes(templateId: number): Promise<{ filename: string; bytes: Buffer }> {
  const row = (await execute(
    'SELECT zip_filename, zip_base64 FROM store_builder_templates WHERE id = ?',
    [templateId],
  )).rows[0] as unknown as TemplateZipRow | undefined;
  if (!row) throw new Error(`Template ${templateId} not found`);
  if (row.zip_base64) {
    return { filename: row.zip_filename, bytes: Buffer.from(row.zip_base64, 'base64') };
  }
  const { readFile } = await import('fs/promises');
  const legacyPath = join(LEGACY_THEMES_DIR, row.zip_filename);
  return { filename: row.zip_filename, bytes: await readFile(legacyPath) };
}
