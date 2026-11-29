export { withCampus } from './campus-scope.js';
export { createDb, type Database, type PoolOptions, type Transaction } from './client.js';
export {
  campus,
  course,
  emailDelivery,
  outboxEvent,
  processedEvent,
  term,
  section,
  sectionMeeting,
  appUser,
  emailOtp,
  authSession,
  campusGate,
  zone,
  meetingPoint,
  auditLog,
  preference,
  vehicle,
  trustedContact,
} from './schema.js';
export { assertRestrictedRole } from './role-check.js';
export {
  and,
  arrayContains,
  arrayOverlaps,
  asc,
  desc,
  DrizzleQueryError,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
