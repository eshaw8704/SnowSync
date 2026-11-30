import type { TripDetail } from '@snowsync/shared';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ApiClientError } from '../../api/apiClient';
import { Button } from '../../components/Button';
import { DetailCard } from '../../components/DetailCard';
import { ErrorState } from '../../components/ErrorState';
import { StatusHero } from '../../components/StatusHero';
import { StatusLayout } from '../../components/StatusLayout';
import { leaveFlow } from './RegisterConfirmScreen';
import { joinWaitlist } from './registrationApi';
import { TripLoadGate } from './TripLoadGate';
import { useTripDetail } from './useTripDetail';

type Problem = 'network' | 'notAllowed' | null;

function JoinContent({ trip }: { trip: TripDetail }) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);

  const join = async () => {
    setSaving(true);
    setProblem(null);
    try {
      await joinWaitlist(trip.id);
      leaveFlow(trip.id);
    } catch (error) {
      const reason = error instanceof ApiClientError ? error.details?.reason : undefined;
      setProblem(reason === 'WAITLIST_NOT_ALLOWED' ? 'notAllowed' : 'network');
      setSaving(false);
    }
  };

  return (
    <StatusLayout
      footer={
        <>
          <Button
            label="Express interest"
            onPress={() => void join()}
            loading={saving}
            disabled={problem === 'notAllowed'}
          />
          <Button
            label="Not now"
            variant="secondary"
            disabled={saving}
            onPress={() => leaveFlow(trip.id)}
          />
        </>
      }
    >
      <StatusHero
        chip="WAITLIST"
        tone="green"
        caption="Waitlist"
        title="Join the waitlist"
        subtitle="This trip is full. Join the waitlist and an officer will confirm a spot if one opens. Joining doesn't register you."
      />
      {problem === 'notAllowed' ? (
        <ErrorState
          variant="unknown"
          title="The waitlist isn't open"
          message="A spot may have opened, or registration closed. Go back to the trip to see what you can do now."
          actionLabel="Back to trip"
          onAction={() => leaveFlow(trip.id)}
        />
      ) : null}
      {problem === 'network' ? (
        <ErrorState
          variant="network"
          title="You weren't added to the waitlist"
          message="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => void join()}
        />
      ) : null}
      <DetailCard
        title="Good to know"
        note="An officer adds people from the waitlist, oldest first, when a spot opens. You stay unregistered until then, and you can leave the waitlist any time."
      />
    </StatusLayout>
  );
}

/** "Join the waitlist" (SS-79, Figma catalog 10 page 34). Route /trip/waitlist/:tripId. */
export function JoinWaitlistScreen() {
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const { state, reload } = useTripDetail(tripId);
  return (
    <TripLoadGate state={state} onRetry={reload}>
      {(trip) => <JoinContent trip={trip} />}
    </TripLoadGate>
  );
}
