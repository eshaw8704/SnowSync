import type { WaitlistEntry, WaitlistResponse } from '@snowsync/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiClientError } from '../../api/apiClient';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { Text } from '../../components/Text';
import { spacing } from '../../theme';
import { formatDateTime } from '../trips/tripFormat';
import { convertWaitlistEntry, getWaitlist } from './rosterApi';

/** Props for {@link WaitlistSection}. */
export interface WaitlistSectionProps {
  tripId: string;
  tripName: string;
  timeZone: string;
  /** Called after someone was added, so the roster above reloads its counts. */
  onConverted: (displayName: string) => void;
}

/**
 * The trip's waitlist on the officer Roster (SS-79): waiting members, oldest first, each with
 * "Add to trip". Adding only works while a spot is free; nothing is promoted automatically.
 * Hidden when nobody is waiting.
 */
export function WaitlistSection({ tripId, tripName, timeZone, onConverted }: WaitlistSectionProps) {
  const [waitlist, setWaitlist] = useState<WaitlistResponse | null>(null);
  const [adding, setAdding] = useState<WaitlistEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const latest = useRef(0);

  const load = useCallback(() => {
    const requestId = ++latest.current;
    getWaitlist(tripId).then(
      (next) => {
        if (requestId === latest.current) setWaitlist(next);
      },
      () => undefined,
    );
  }, [tripId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  if (!waitlist || waitlist.entries.length === 0) {
    return null;
  }

  const close = () => {
    setAdding(null);
    setError(undefined);
  };

  const confirm = async () => {
    if (!adding) return;
    setSaving(true);
    setError(undefined);
    try {
      await convertWaitlistEntry(tripId, adding.userId);
      onConverted(adding.displayName);
      close();
      load();
    } catch (caught) {
      const reason = caught instanceof ApiClientError ? caught.details?.reason : undefined;
      setError(
        reason === 'TRIP_FULL'
          ? 'The trip is full again. Free a spot first.'
          : "The member wasn't added. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const full = waitlist.spotsLeft === 0;
  return (
    <Card style={styles.card} testID="waitlist-section">
      <Text variant="label" color="textMuted" accessibilityRole="header">
        WAITLIST ({waitlist.entries.length})
      </Text>
      <Text variant="caption" color="textMuted">
        {full
          ? 'No spots free. Add someone once a spot opens.'
          : `${waitlist.spotsLeft} ${waitlist.spotsLeft === 1 ? 'spot' : 'spots'} free. Oldest first.`}
      </Text>
      {waitlist.entries.map((entry, index) => (
        <View key={entry.userId} style={styles.row}>
          <View style={styles.text}>
            <Text variant="bodyStrong">
              {index + 1}. {entry.displayName}
            </Text>
            <Text variant="caption" color="textMuted">
              Joined {formatDateTime(entry.joinedAt, timeZone)}
            </Text>
          </View>
          <Button
            label="Add to trip"
            variant="secondary"
            disabled={full}
            accessibilityHint={`Adds ${entry.displayName} to the roster`}
            onPress={() => setAdding(entry)}
          />
        </View>
      ))}
      <Dialog
        visible={adding !== null}
        title={`Add ${adding?.displayName ?? ''} to ${tripName}?`}
        message="Creates REGISTERED participation from the waitlist for this trip only. It uses a free spot and never goes over capacity."
        primaryLabel="Add to trip"
        primaryLoading={saving}
        onPrimary={() => void confirm()}
        secondaryLabel="Cancel"
        onSecondary={close}
        onDismiss={close}
      >
        {error ? <Text color="emergency">{error}</Text> : null}
      </Dialog>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  text: { flex: 1 },
});
