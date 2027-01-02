import 'reflect-metadata';
import { AdminsService } from './admins/admins.service.js';
import { runOwnerCli } from './common/owner-cli.js';

// pnpm admin:grant --email <address> --campus <slug>
//
// Makes the address a platform admin of that campus. The only way to get the first platform
// admin, since appointing one through the API needs one already. It connects as the table owner:
// the app role may not grant roles without a platform admin. It runs the same appoint as the API,
// so the change also ends the person's sessions and writes the audit row (marked source: cli) and
// ProfileChanged. Running it twice changes nothing
await runOwnerCli('admin:grant', async (db, { email, campusId, campusSlug }) => {
  const admin = await new AdminsService(db).appoint(null, campusId, {
    email,
    role: 'platform_admin',
  });
  return `Platform admin ${admin.id} on ${campusSlug} (${admin.status}). Sign in to use it.`;
});
