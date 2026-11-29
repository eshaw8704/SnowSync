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
//spot opens. A member already waiting gets their current entry back unchanged. Rejoining after
//leaving goes to the back of the line
export async function joinWaitlist(userId: string, tripId: string): Promise<MyRegistration> {
  return prisma.$transaction(
    async (tx) => {
      const trip = await lockTrip(tx, tripId);
      const existing = await tx.waitlistEntry.findUnique({
        where: { tripId_userId: { tripId, userId } },
        select: { status: true },
      });
      if (existing?.status === 'WAITING') {
        return loadMyRegistration(tx, tripId, userId);
      }
      const membership = await tx.tripMembership.findUnique({
        where: { tripId_userId: { tripId, userId } },
        select: { participation: true },
      });
      const registered = membership !== null && holdsSpot(membership.participation);
      const open = isRegistrationOpen(trip);
      const full = (await countSpotsTaken(tx, tripId)) >= trip.capacity;
      if (registered || !open || !full) {
        throw new HttpError(
          'CONFLICT',
          registered
            ? "You're already registered for this trip."
            : !open
              ? 'Registration for this trip is closed.'
              : 'Spots are open: register instead.',
          { reason: RegistrationErrorReason.WAITLIST_NOT_ALLOWED },
        );
      }
      if (!existing) {
        await tx.waitlistEntry.create({ data: { tripId, userId } });
      } else {
        await tx.waitlistEntry.update({
          where: { tripId_userId: { tripId, userId } },
          data: { status: 'WAITING', createdAt: new Date() },
        });
      }
      return loadMyRegistration(tx, tripId, userId);
    },
    { maxWait: 5_000, timeout: 10_000 },
  );
}

//DELETE /trips/:tripId/waitlist (SS-79). Takes the same trip lock as conversion, so a leave and
//a conversion can't both succeed. Leaving when not waiting changes nothing
export async function leaveWaitlist(userId: string, tripId: string): Promise<MyRegistration> {
  return prisma.$transaction(async (tx) => {
    await lockTrip(tx, tripId);
    await tx.waitlistEntry.updateMany({
      where: { tripId, userId, status: 'WAITING' },
      data: { status: 'LEFT' },
    });
    return loadMyRegistration(tx, tripId, userId);
  });
}

//GET /admin/trips/:tripId/waitlist (SS-79): waiting members, oldest first, and spots left. Reads
//the entries and the occupied spots in one snapshot, so the two numbers always agree
export async function getWaitlist(tripId: string): Promise<WaitlistResponse> {
  return prisma.$transaction(
    async (tx) => {
      const trip = await tx.trip.findUnique({ where: { id: tripId }, select: { capacity: true } });
      if (!trip) {
        throw new HttpError('NOT_FOUND', "We can't find this trip.");
      }
      const [entries, taken] = await Promise.all([
        tx.waitlistEntry.findMany({
          where: { tripId, status: 'WAITING' },
          orderBy: { createdAt: 'asc' },
          select: {
            status: true,
            createdAt: true,
            user: { select: { id: true, displayName: true, email: true } },
          },
        }),
        countSpotsTaken(tx, tripId),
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
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

//POST /admin/trips/:tripId/waitlist/:userId/convert (SS-79): an officer adds a waiting member to
//the trip. Rechecks the member's approval under the trip lock, then uses the same capacity path
//as registration. Never goes over capacity; the entry becomes CONVERTED. Answers TRIP_FULL when
//no spot is free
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
    const member = await tx.user.findUnique({
      where: { id: userId },
      select: { membershipStatus: true },
    });
    if (member?.membershipStatus !== 'APPROVED') {
      throw new HttpError('VALIDATION_FAILED', 'Only approved club members can be added.', {
        reason: RegistrationErrorReason.MEMBER_NOT_APPROVED,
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
