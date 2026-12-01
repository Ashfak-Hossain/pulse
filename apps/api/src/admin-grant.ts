import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { signInEmailSchema } from '@pulse/contracts';
import { campus, createDb, eq } from '@pulse/db';
import { HttpException } from '@nestjs/common';
import { AdminsService } from './admins/admins.service.js';

// pnpm admin:grant --email <address> --campus <slug>
//
// Makes the address a platform admin of that campus. The only way to get the first platform
// admin, since appointing one through the API needs one already. It connects as the table owner
// (MIGRATION_DATABASE_URL): the app role may not grant roles without a platform admin. It runs
// the same appoint as the API, so the change also ends the person's sessions and writes the audit
// row (marked source: cli) and ProfileChanged. Running it twice changes nothing

// The repo-root .env, from src/ and dist/ alike. Variables already set win
const rootEnvFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const { values } = parseArgs({
  options: { email: { type: 'string' }, campus: { type: 'string' } },
  strict: true,
});
const email = signInEmailSchema.safeParse(values.email);
const url = process.env.MIGRATION_DATABASE_URL;

if (!email.success || !values.campus) {
  console.error('Usage: pnpm admin:grant --email <campus address> --campus <campus slug>');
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
  if (!row) throw new Error(`No campus with the slug ${values.campus}`);

  const admin = await new AdminsService(db).appoint(null, row.id, {
    email: email.data,
    role: 'platform_admin',
  });
  // No address in the output: it may end up in a shell history or a CI log
  console.log(
    `Platform admin ${admin.id} on ${values.campus} (${admin.status}). Sign in to use it.`,
  );
} catch (error) {
  console.error(describe(error));
  process.exitCode = 1;
} finally {
  await db.$client.end();
}

// A refusal of ours (wrong domain, suspended account) has a fixed message. A database error's
// message from Drizzle lists the query's parameters, the address among them, so only the
// PostgreSQL code is printed
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error instanceof HttpException) return error.message;
  const cause: unknown = error.cause;
  if (typeof cause === 'object' && cause !== null && 'code' in cause) {
    return `Database error ${String(cause.code)}`;
  }
  return error.message;
}
