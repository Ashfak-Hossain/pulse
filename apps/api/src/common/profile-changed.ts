import { NotFoundException } from '@nestjs/common';
import { appUser, eq, outboxEvent, preference, type Transaction } from '@pulse/db';
import { createEvent, routeFor } from '@pulse/events';
import { randomUUID } from 'node:crypto';

/**
 * Writes the user's ProfileChanged outbox row. Call it inside the transaction that changed the
 * user (their profile, preferences or role), after the change: the payload is read back, so it is
 * the full snapshot the compacted profiles topic keeps, exactly as the database now holds it.
 * No names, phones or home pin
 */
export async function writeProfileChanged(
  tx: Transaction,
  user: { id: string; campusId: string },
): Promise<void> {
  const [row] = await tx
    .select({
      role: appUser.role,
      status: appUser.status,
      zoneId: preference.zoneId,
      homeCell: preference.homeCell,
      genderPref: preference.genderPref,
      modes: preference.modes,
      autopilotOn: preference.autopilotOn,
    })
    .from(appUser)
    .leftJoin(preference, eq(preference.userId, appUser.id))
    .where(eq(appUser.id, user.id))
    .limit(1);
  if (!row) throw new NotFoundException('User not found');

  const event = createEvent(
    'ProfileChanged',
    { campusId: user.campusId, userId: user.id, ...row },
    { eventId: randomUUID(), occurredAt: new Date() },
  );
  const { topic, key } = routeFor(event);
  // No .returning(): pulse_app cannot read outbox_event
  await tx.insert(outboxEvent).values({
    id: event.eventId,
    aggregate: 'user',
    aggregateId: user.id,
    type: event.type,
    version: event.version,
    topic,
    key,
    payload: event.payload,
  });
}
