import type { OfficerCheckInResult, RosterEntry, RosterResponse } from '@snowsync/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../../api/apiClient';
import { Button } from '../../components/Button';
import { DetailCard } from '../../components/DetailCard';
import { ErrorState } from '../../components/ErrorState';
import { LoadingSkeleton } from '../../components/LoadingSkeleton';
import { PARTICIPATION_LABELS } from '../../components/ParticipationBadge';
import { Screen } from '../../components/Screen';
import { StatusHero } from '../../components/StatusHero';
import { StatusLayout } from '../../components/StatusLayout';
import { newOpId } from '../tripManagement/opId';
import { formatTime } from '../trips/tripFormat';
import { checkInMember, getRoster } from './rosterApi';

function backToRoster(tripId: string): void {
  if (router.canGoBack()) router.back();
  else router.replace(`/trip/roster/${tripId}`);
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

type Problem = 'network' | 'notOpen' | 'notOnRoster' | 'participationNotAllowed' | null;

function verifiedBy(entry: RosterEntry): string {
  if (entry.checkInMethod === 'SELF') return 'Self check-in';
  if (entry.checkInMethod === 'GEOFENCE') return 'Automatic';
  return entry.checkedInByName ?? 'An officer';
}

/**
 * "Check in Riley Patel?" (SS-33, Figma catalog 12 pages 41–42): an officer confirms a member is
 * physically present. Records the time and the officer; arriving after the session starts is shown
 * as an amber annotation, never as an emergency. Checking in someone already checked in adds
 * nothing. Route /trip/check-in/:tripId?userId=…
 */
export function CheckInMemberScreen() {
  const { tripId, userId } = useLocalSearchParams<{ tripId: string; userId: string }>();
  const [roster, setRoster] = useState<RosterResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [result, setResult] = useState<OfficerCheckInResult | null>(null);

  // One opId per visit: a retry after a network error never records a second check-in.
  const opId = useRef(newOpId()).current;

  const load = useCallback(() => {
    getRoster(tripId).then(setRoster, () => setLoadFailed(true));
  }, [tripId]);

  useEffect(load, [load]);

  if (loadFailed) {
    return (
      <Screen edges={['bottom']}>
        <ErrorState
          variant="network"
          actionLabel="Try again"
          onAction={() => {
            setLoadFailed(false);
            load();
          }}
        />
      </Screen>
    );
  }

  if (!roster) {
    return (
      <Screen edges={['bottom']}>
        <LoadingSkeleton lines={3} accessibilityLabel="Loading member" />
      </Screen>
    );
  }

  const tz = roster.trip.resortTimeZone;
  const entry: RosterEntry | undefined = roster.entries.find((e) => e.userId === userId);

  if (!entry) {
    return (
      <Screen edges={['bottom']}>
        <ErrorState
          variant="notFound"
          title="This member isn't on the roster"
          actionLabel="Back to roster"
          onAction={() => backToRoster(tripId)}
        />
      </Screen>
    );
  }

  if (result) {
    const done = result.entry;

    return (
      <StatusLayout footer={<Button label="Back to roster" onPress={() => backToRoster(tripId)} />}>
        <StatusHero
          variant="plain"
          chip="CHECKED IN"
          tone="green"
          title={result.alreadyCheckedIn ? 'Already checked in' : 'Manual check-in confirmed'}
          subtitle={
            result.alreadyCheckedIn
              ? `${done.displayName} was already checked in. No duplicate attendance record was added.`
              : `${done.displayName} · the check-in time and your officer identity were recorded.`
          }
        />

        <DetailCard
          title="Attendance"
          rows={[
            { label: 'Verified by', value: verifiedBy(done) },
            {
              label: 'Timestamp',
              value: done.checkedInAt ? formatTime(done.checkedInAt, tz) : '—',
            },
            {
              label: 'Participation',
              value: PARTICIPATION_LABELS[done.participation].toUpperCase(),
            },
            ...(done.lateMinutes
              ? [
                  {
                    label: 'Arrival',
                    value: `Late · ${done.lateMinutes} min`,
                    valueColor: 'late' as const,
                  },
                ]
              : []),
          ]}
        />
      </StatusLayout>
    );
  }

  const confirm = async () => {
    setSaving(true);
    setProblem(null);

    try {
      setResult(await checkInMember(tripId, entry.userId, opId));
    } catch (error) {
      const reason = error instanceof ApiClientError ? error.details?.reason : undefined;

      if (reason === 'CHECK_IN_NOT_OPEN') {
        setProblem('notOpen');
      } else if (reason === 'NOT_ON_ROSTER') {
        setProblem('notOnRoster');
      } else if (reason === 'PARTICIPATION_NOT_ALLOWED') {
        setProblem('participationNotAllowed');
      } else {
        setProblem('network');
      }
    } finally {
      setSaving(false);
    }
  };

  const permanentProblem =
    problem === 'notOpen' || problem === 'notOnRoster' || problem === 'participationNotAllowed';

  return (
    <StatusLayout
      footer={
        <>
          <Button
            label="Confirm manual check-in"
            onPress={() => void confirm()}
            loading={saving}
            disabled={permanentProblem}
          />
          <Button
            label="Cancel"
            variant="secondary"
            disabled={saving}
            onPress={() => backToRoster(tripId)}
          />
        </>
      }
    >
      <StatusHero
        variant="plain"
        chip="OFFICER"
        tone="green"
        caption="Manual check-in"
        title={`Check in ${entry.displayName}?`}
        subtitle={roster.trip.name}
      />

      {problem === 'notOpen' ? (
        <ErrorState
          variant="forbidden"
          title="Check-in isn't open"
          message="Members can be checked in once the trip reaches check-in or the active session."
          actionLabel="Back to roster"
          onAction={() => backToRoster(tripId)}
        />
      ) : null}

      {problem === 'notOnRoster' ? (
        <ErrorState
          variant="notFound"
          title="Member is no longer on the roster"
          message="This member was removed from the roster and cannot be checked in."
          actionLabel="Back to roster"
          onAction={() => backToRoster(tripId)}
        />
      ) : null}

      {problem === 'participationNotAllowed' ? (
        <ErrorState
          variant="forbidden"
          title="Check-in is no longer allowed"
          message="Attendance for this member is already finalized and cannot be changed."
          actionLabel="Back to roster"
          onAction={() => backToRoster(tripId)}
        />
      ) : null}

      {problem === 'network' ? (
        <ErrorState
          variant="network"
          title="The check-in wasn't sent"
          message="Check your connection and try again. Trying again never records it twice."
          actionLabel="Try again"
          onAction={() => void confirm()}
        />
      ) : null}

      <DetailCard
        title="Member"
        rows={[
          { label: 'Member', value: entry.displayName },
          { label: 'Status', value: PARTICIPATION_LABELS[entry.participation] },
        ]}
        note={`Confirm ${firstName(entry.displayName)} is physically present at the resort. This records a manual check-in timestamp and your officer identity.`}
      />
    </StatusLayout>
  );
}
