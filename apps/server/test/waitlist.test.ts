import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { resetDatabase } from './helpers/db';
import { createUser } from './helpers/factories';
import { bearerFor } from './helpers/session';
import { createTrip } from './helpers/trips';

async function fullTrip() {
  const officer = await createUser({ role: 'OFFICER' });
  const holder = await createUser({ displayName: 'Spot Holder' });
  const trip = await createTrip({
    createdById: officer.id,
    state: 'OPEN_FOR_REGISTRATION',
    capacity: 1,
    roster: [{ userId: holder.id }],
  });
  return { officer, holder, trip };
}

async function join(userId: string, tripId: string) {
  return request(createApp())
    .post(`/trips/${tripId}/waitlist`)
    .set('Authorization', await bearerFor(userId));
}

describe('member waitlist', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('joins a full trip without registering', async () => {
    const { trip } = await fullTrip();
    const member = await createUser();
    const res = await join(member.id, trip.id);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ participation: 'NOT_REGISTERED', waitlisted: true });
    expect(await prisma.tripMembership.count({ where: { userId: member.id } })).toBe(0);
    expect(await prisma.charge.count()).toBe(0);
  });

  it('refuses when spots are open, or when already registered', async () => {
    const officer = await createUser({ role: 'OFFICER' });
    const member = await createUser();
    const open = await createTrip({ createdById: officer.id, state: 'OPEN_FOR_REGISTRATION' });
    const notFull = await join(member.id, open.id);
    expect(notFull.status).toBe(409);
    expect(notFull.body.error.details.reason).toBe('WAITLIST_NOT_ALLOWED');

    const { holder, trip } = await fullTrip();
    expect((await join(holder.id, trip.id)).status).toBe(409);
  });

  it('returns the current entry when a waiting member joins again', async () => {
    const { trip } = await fullTrip();
    const member = await createUser();
    await join(member.id, trip.id);
    const again = await join(member.id, trip.id);
    expect(again.status).toBe(200);
    expect(again.body.data.waitlisted).toBe(true);
    expect(await prisma.waitlistEntry.count()).toBe(1);
  });

  it('says registration is closed when the trip has spots but registration has ended', async () => {
    const officer = await createUser({ role: 'OFFICER' });
    const member = await createUser();
    const closed = await createTrip({ createdById: officer.id, state: 'CHECK_IN', capacity: 5 });
    const res = await join(member.id, closed.id);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Registration for this trip is closed.');
  });

  it('joining twice keeps one entry; leaving and rejoining goes to the back', async () => {
    const { trip } = await fullTrip();
    const first = await createUser();
    const second = await createUser();
    await join(first.id, trip.id);
    await join(first.id, trip.id);
    await join(second.id, trip.id);
    expect(await prisma.waitlistEntry.count()).toBe(2);

    const left = await request(createApp())
      .delete(`/trips/${trip.id}/waitlist`)
      .set('Authorization', await bearerFor(first.id));
    expect(left.body.data.waitlisted).toBe(false);
    await join(first.id, trip.id);

    const entries = await prisma.waitlistEntry.findMany({ orderBy: { createdAt: 'asc' } });
    expect(entries.map((entry) => entry.userId)).toEqual([second.id, first.id]);
  });
});

describe('officer waitlist', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('lists waiting members oldest first with the spots left', async () => {
    const { officer, trip } = await fullTrip();
    const ava = await createUser({ displayName: 'Ava' });
    const ben = await createUser({ displayName: 'Ben' });
    await join(ava.id, trip.id);
    await join(ben.id, trip.id);

    const res = await request(createApp())
      .get(`/admin/trips/${trip.id}/waitlist`)
      .set('Authorization', await bearerFor(officer.id));
    expect(res.status).toBe(200);
    expect(res.body.data.spotsLeft).toBe(0);
    expect(res.body.data.entries.map((e: { displayName: string }) => e.displayName)).toEqual([
      'Ava',
      'Ben',
    ]);
  });

  it('adds a waiting member only when a spot is free and marks the entry converted', async () => {
    const { officer, holder, trip } = await fullTrip();
    const ava = await createUser();
    await join(ava.id, trip.id);
    const convert = async () =>
      request(createApp())
        .post(`/admin/trips/${trip.id}/waitlist/${ava.id}/convert`)
        .set('Authorization', await bearerFor(officer.id));

    const refused = await convert();
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.reason).toBe('TRIP_FULL');

    await request(createApp())
      .delete(`/trips/${trip.id}/registration`)
      .set('Authorization', await bearerFor(holder.id));
    const added = await convert();
    expect(added.status).toBe(201);
    expect(added.body.data).toMatchObject({ participation: 'REGISTERED', chargeStatus: 'UNPAID' });
    await expect(prisma.waitlistEntry.findFirstOrThrow()).resolves.toMatchObject({
      status: 'CONVERTED',
    });
    await expect(prisma.auditLog.count({ where: { action: 'WAITLIST_CONVERTED' } })).resolves.toBe(
      1,
    );
  });

  it('refuses to convert a member who is no longer approved', async () => {
    const { officer, holder, trip } = await fullTrip();
    const ava = await createUser();
    await join(ava.id, trip.id);
    await prisma.user.update({
      where: { id: ava.id },
      data: { membershipStatus: 'PENDING_APPROVAL' },
    });
    await request(createApp())
      .delete(`/trips/${trip.id}/registration`)
      .set('Authorization', await bearerFor(holder.id));
    const res = await request(createApp())
      .post(`/admin/trips/${trip.id}/waitlist/${ava.id}/convert`)
      .set('Authorization', await bearerFor(officer.id));
    expect(res.status).toBe(400);
    expect(res.body.error.details.reason).toBe('MEMBER_NOT_APPROVED');
  });

  it('answers 404 for someone who is not waiting', async () => {
    const { officer, trip } = await fullTrip();
    const res = await request(createApp())
      .post(`/admin/trips/${trip.id}/waitlist/${randomUUID()}/convert`)
      .set('Authorization', await bearerFor(officer.id));
    expect(res.status).toBe(404);
  });

  it('is for officers only', async () => {
    const { holder, trip } = await fullTrip();
    const res = await request(createApp())
      .get(`/admin/trips/${trip.id}/waitlist`)
      .set('Authorization', await bearerFor(holder.id));
    expect(res.status).toBe(403);
  });
});
