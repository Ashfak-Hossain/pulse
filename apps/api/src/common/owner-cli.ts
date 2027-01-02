import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { HttpException } from '@nestjs/common';
import { signInEmailSchema } from '@pulse/contracts';
import { campus, createDb, DrizzleQueryError, eq, type Database } from '@pulse/db';

/** The account a command is about. */
export type Target = { email: string; campusId: string; campusSlug: string };

/**
 * Runs `pnpm <command> --email <address> --campus <slug>` and prints what `work` returns. It connects
 * as the table owner (MIGRATION_DATABASE_URL), so only someone with access to the server can run it.
 * Exits with 2 for a wrong call and 1 when the work fails. It never prints the address, but pnpm
 * repeats the whole command line before it starts: do not run this where the output is kept, as in CI.
 */
export async function runOwnerCli(
  command: string,
  work: (db: Database, target: Target) => Promise<string>,
): Promise<void> {
  // The repo-root .env, from src/ and dist/ alike. Variables already set win
  const rootEnvFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
  if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

  const values = readArguments();
  const email = signInEmailSchema.safeParse(values?.email);
  const url = process.env.MIGRATION_DATABASE_URL;

  if (!email.success || !values?.campus) {
    console.error(`Usage: pnpm ${command} --email <campus address> --campus <campus slug>`);
    process.exit(2);
  }
  if (!url) {
    console.error('MIGRATION_DATABASE_URL (the owner role) is not set');
    process.exit(2);
  }

  const db = createDb(url, { max: 1 });
  try {
    const [row] = await db
      .select({ id: campus.id })
      .from(campus)
      .where(eq(campus.slug, values.campus))
      .limit(1);
    if (!row) throw new Error('No campus with this slug');

    console.log(await work(db, { email: email.data, campusId: row.id, campusSlug: values.campus }));
  } catch (error) {
    console.error(describe(error));
    process.exitCode = 1;
  } finally {
    await db.$client.end();
  }
}

// Undefined for an unknown argument. parseArgs throws then, and its message repeats the argument:
// for someone who forgot --email, the address
function readArguments(): { email?: string; campus?: string } | undefined {
  try {
    return parseArgs({
      options: { email: { type: 'string' }, campus: { type: 'string' } },
      strict: true,
    }).values;
  } catch {
    return undefined;
  }
}

// A refusal of ours (wrong domain, suspended account) has a fixed message. A database error's
// message from Drizzle lists the query's parameters, the address among them, so only the
// PostgreSQL code is printed, or just "Database error" when there is none
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error instanceof HttpException) return error.message;
  const cause: unknown = error.cause;
  if (typeof cause === 'object' && cause !== null && 'code' in cause) {
    return `Database error ${String(cause.code)}`;
  }
  if (error instanceof DrizzleQueryError) return 'Database error';
  return error.message;
}
