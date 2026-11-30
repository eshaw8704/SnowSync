import type {
  OfficerCheckInResult,
  RosterEntry,
  RosterResponse,
  WaitlistResponse,
} from '@snowsync/shared';
import { authRequest } from '../../api/authClient';

const base = (tripId: string) => `/admin/trips/${encodeURIComponent(tripId)}`;

/** GET /admin/trips/:id/roster (officers): members, counts and the trip header. */
export function getRoster(tripId: string): Promise<RosterResponse> {
  return authRequest<RosterResponse>('GET', `${base(tripId)}/roster`);
}

/** POST /admin/trips/:id/roster. `allowOverCapacity` is the explicit over-capacity override. */
export function addRosterMember(
  tripId: string,
  userId: string,
  allowOverCapacity = false,
): Promise<RosterEntry> {
  return authRequest<RosterEntry>('POST', `${base(tripId)}/roster`, {
    body: { userId, allowOverCapacity },
  });
}

/** DELETE /admin/trips/:id/roster/:userId with the required reason. */
export function removeRosterMember(
  tripId: string,
  userId: string,
  reason: string,
): Promise<RosterEntry> {
  return authRequest<RosterEntry>(
    'DELETE',
    `${base(tripId)}/roster/${encodeURIComponent(userId)}`,
    { body: { reason } },
  );
}

/** What a manual check-in records as the reason; the officer's identity and the time come with it. */
export const MANUAL_CHECK_IN_REASON =
  'Officer confirmed the member is physically present at the resort.';

/** POST /admin/trips/:id/checkins. Reuse the same opId when retrying. */
export function checkInMember(
  tripId: string,
  userId: string,
  opId: string,
): Promise<OfficerCheckInResult> {
  return authRequest<OfficerCheckInResult>('POST', `${base(tripId)}/checkins`, {
    body: { userId, reason: MANUAL_CHECK_IN_REASON, opId },
  });
}

/** GET /admin/trips/:id/waitlist: waiting members, oldest first, and the spots left. */
export function getWaitlist(tripId: string): Promise<WaitlistResponse> {
  return authRequest<WaitlistResponse>('GET', `${base(tripId)}/waitlist`);
}

/** POST /admin/trips/:id/waitlist/:userId/convert: adds a waiting member if a spot is free. */
export function convertWaitlistEntry(tripId: string, userId: string): Promise<RosterEntry> {
  return authRequest<RosterEntry>(
    'POST',
    `${base(tripId)}/waitlist/${encodeURIComponent(userId)}/convert`,
  );
}
