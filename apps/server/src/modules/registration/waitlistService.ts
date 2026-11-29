import { randomUUID } from 'node:crypto';
import {
  holdsSpot,
  RegistrationErrorReason,
  type MyRegistration,
  type RosterEntry,
  type WaitlistResponse,
} from '@snowsync/shared';
import { prisma } from '../../db/prisma';
import { recordAudit } from '../../lib/auditLog';
import { HttpError } from '../../lib/httpError';
import { participationTransaction } from '../participation/participationService';
import { loadRosterEntry } from '../roster/rosterQueryService';
import { ROSTER_EDITABLE_STATES } from '../roster/rosterEditService';
import {
  addToTrip,
  countSpotsTaken,
  isRegistrationOpen,
  loadMyRegistration,
  lockTrip,
} from './registrationService';

//POST /trips/:tripId/waitlist (SS-79). Only while registration is open, the trip is full and the
//member holds no spot. Joining never registers anyone: an officer converts entries by hand when a
//spot opens. Joining twice changes nothing; rejoining after leaving goes to the back of the line
export async function joinWaitlist(userId: string, tripId: string): Promise<MyRegistration> {
  return prisma.$transaction(async (tx) => {
    const trip = await lockTrip(tx, tripId);
    const membership = await tx.tripMembership.findUnique({
      where: { tripId_userId: { tripId, userId } },
      select: { participation: true },
    });
    const registered = membership !== null && holdsSpot(membership.participation);
    const full = (await countSpotsTaken(tx, tripId)) >= trip.capacity;
    if (registered || !full || !isRegistrationOpen(trip)) {
      throw new HttpError(
        'CONFLICT',
        registered
          ? "You're already registered for this trip."
          : full
            ? 'Registration for this trip is closed.'
            : 'Spots are open: register instead.',
        { reason: RegistrationErrorReason.WAITLIST_NOT_ALLOWED },
      );
    }
    const existing = await tx.waitlistEntry.findUnique({
      where: { tripId_userId: { tripId, userId } },
      select: { status: true },
    });
    if (!existing) {
      await tx.waitlistEntry.create({ data: { tripId, userId } });
    } else if (existing.status !== 'WAITING') {
      await tx.waitlistEntry.update({
        where: { tripId_userId: { tripId, userId } },
        data: { status: 'WAITING', createdAt: new Date() },
      });
    }
    return loadMyRegistration(tx, tripId, userId);
  });
}

//DELETE /trips/:tripId/waitlist (SS-79). Leaving when not waiting changes nothing
export async function leaveWaitlist(userId: string, tripId: string): Promise<MyRegistration> {
  const trip = await prisma.trip.count({ where: { id: tripId } });
  if (!trip) {
    throw new HttpError('NOT_FOUND', "We can't find this trip.");
  }
  await prisma.waitlistEntry.updateMany({
    where: { tripId, userId, status: 'WAITING' },
    data: { status: 'LEFT' },
  });
  return loadMyRegistration(prisma, tripId, userId);
}

//GET /admin/trips/:tripId/waitlist (SS-79): waiting members, oldest first, and spots left
export async function getWaitlist(tripId: string): Promise<WaitlistResponse> {
  const trip = await prisma.trip.findUnique({ where: { id: tripId }, select: { capacity: true } });
  if (!trip) {
    throw new HttpError('NOT_FOUND', "We can't find this trip.");
  }
  const [entries, taken] = await Promise.all([
    prisma.waitlistEntry.findMany({
      where: { tripId, status: 'WAITING' },
      orderBy: { createdAt: 'asc' },
      select: {
        status: true,
        createdAt: true,
        user: { select: { id: true, displayName: true, email: true } },
      },
    }),
    countSpotsTaken(prisma, tripId),
  ]);
  return {
    entries: entries.map((entry) => ({
      userId: entry.user.id,
      displayName: entry.user.displayName,
      email: entry.user.email,
      joinedAt: entry.createdAt.toISOString(),
      status: entry.status,
    })),
    spotsLeft: Math.max(0, trip.capacity - taken),
  };
}

//POST /admin/trips/:tripId/waitlist/:userId/convert (SS-79): an officer adds a waiting member to
//the trip. Uses the same capacity path as registration and never goes over capacity; the entry
//becomes CONVERTED. Answers TRIP_FULL when no spot is free.
export async function convertWaitlistEntry(
  officerId: string,
  tripId: string,
  userId: string,
): Promise<RosterEntry> {
  return participationTransaction(async (tx, apply) => {
    const trip = await lockTrip(tx, tripId);
    const entry = await tx.waitlistEntry.findUnique({
      where: { tripId_userId: { tripId, userId } },
      select: { status: true },
    });
    if (entry?.status !== 'WAITING') {
      throw new HttpError('NOT_FOUND', "This member isn't on the waitlist.");
    }
    if (!ROSTER_EDITABLE_STATES.includes(trip.state)) {
      throw new HttpError('CONFLICT', 'This trip has ended; its roster can no longer change.', {
        reason: 'TRIP_NOT_EDITABLE',
        tripState: trip.state,
      });
    }
    await addToTrip(tx, apply, trip, {
      userId,
      method: 'OFFICER',
      actorId: officerId,
      opId: randomUUID(),
    });
    await tx.waitlistEntry.update({
      where: { tripId_userId: { tripId, userId } },
      data: { status: 'CONVERTED' },
    });
    await recordAudit(
      {
        actorId: officerId,
        action: 'WAITLIST_CONVERTED',
        targetType: 'TRIP',
        targetId: tripId,
        after: { userId },
      },
      tx,
    );
    return (await loadRosterEntry(tx, tripId, userId))!;
  });
}
