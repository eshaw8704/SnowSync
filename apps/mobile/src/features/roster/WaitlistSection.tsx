import type { WaitlistEntry, WaitlistResponse } from '@snowsync/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiClientError } from '../../api/apiClient';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { Text } from '../../components/Text';
import { spacing } from '../../theme';
import { formatDateTime } from '../trips/tripFormat';
import { convertWaitlistEntry, getWaitlist } from './rosterApi';

export interface WaitlistSectionProps {
  tripId: string;
  tripName: string;
  timeZone: string;
  refreshKey?: number;
  onConverted: (displayName: string) => void;
  onReconcile?: () => void;
}

/**
 * Officer waitlist for a trip.
 * Displays waiting members in queue order and allows officers
 * to convert a waiting member into a registered participant
 * when capacity is available.
 */
export function WaitlistSection({
  tripId,
  tripName,
  timeZone,
  refreshKey,
  onConverted,
  onReconcile,
}: WaitlistSectionProps) {
  const [waitlist, setWaitlist] = useState<WaitlistResponse | null>(null);
  const [adding, setAdding] = useState<WaitlistEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [loadError, setLoadError] = useState(false);

  const latest = useRef(0);
  const savingRef = useRef(false);

  /**
   * Load the latest waitlist.
   * Ignore outdated responses to prevent older requests
   * from overwriting newer data.
   */
  const load = useCallback(() => {
    const requestId = ++latest.current;

    getWaitlist(tripId).then(
      (next) => {
        if (requestId !== latest.current) return;

        setWaitlist(next);
        setLoadError(false);
      },
      () => {
        if (requestId !== latest.current) return;

        setLoadError(true);
      },
    );
  }, [tripId]);

  // Refresh when the officer opens or returns to the screen.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // Refresh when the parent roster changes.
  useEffect(() => {
    if (refreshKey === undefined || refreshKey === 0) return;

    load();
  }, [refreshKey, load]);

  /**
   * Do not dismiss a confirmation while the server
   * is processing a conversion.
   */
  const close = () => {
    if (savingRef.current) return;

    setAdding(null);
    setError(undefined);
  };

  /**
   * Convert a waitlisted member to REGISTERED.
   * Reconcile the roster and waitlist regardless of whether
   * the conversion request succeeds or fails.
   */
  const confirm = async () => {
    if (!adding || savingRef.current) return;

    savingRef.current = true;
    setSaving(true);
    setError(undefined);

    try {
      await convertWaitlistEntry(tripId, adding.userId);

      onConverted(adding.displayName);
      setAdding(null);
    } catch (caught) {
      const code = caught instanceof ApiClientError ? caught.code : undefined;

      const reason = caught instanceof ApiClientError ? caught.details?.reason : undefined;

      if (reason === 'TRIP_FULL') {
        setError('The trip is full again. Free a spot first.');
      } else if (code === 'NETWORK_ERROR' || code === 'TIMEOUT') {
        setError(
          'The request could not be confirmed. Check the refreshed roster before trying again.',
        );
      } else {
        setError(
          'This member could not be added. Their eligibility or waitlist status may have changed.',
        );
      }
    } finally {
      savingRef.current = false;
      setSaving(false);

      // Refresh both views, including after uncertain outcomes.
      load();
      onReconcile?.();
    }
  };

  // Show an error and retry option if the first load fails.
  if (loadError && !waitlist) {
    return (
      <Card style={styles.card} testID="waitlist-error">
        <Text color="emergency">Unable to load the waitlist.</Text>

        <Button label="Try again" variant="secondary" onPress={load} />
      </Card>
    );
  }

  // Hide the section when there are no waiting members.
  if (!waitlist || waitlist.entries.length === 0) {
    return null;
  }

  const full = waitlist.spotsLeft === 0;

  return (
    <Card style={styles.card} testID="waitlist-section">
      <Text variant="label" color="textMuted" accessibilityRole="header">
        WAITLIST ({waitlist.entries.length})
      </Text>

      {loadError ? (
        <View style={styles.error}>
          <Text color="emergency">
            Unable to refresh the waitlist. Information may be outdated.
          </Text>

          <Button label="Try again" variant="secondary" onPress={load} />
        </View>
      ) : null}

      <Text variant="caption" color="textMuted">
        {full
          ? 'No spots free. Add someone once a spot opens.'
          : `${waitlist.spotsLeft} ${
              waitlist.spotsLeft === 1 ? 'spot' : 'spots'
            } free. Oldest first.`}
      </Text>

      {waitlist.entries.map((entry, index) => (
        <View key={entry.userId} style={styles.row}>
          <View style={styles.text}>
            <Text variant="bodyStrong">
              {index + 1}. {entry.displayName}
            </Text>

            {/* Distinguish members with identical names. */}
            <Text variant="caption" color="textMuted">
              {entry.email}
            </Text>

            <Text variant="caption" color="textMuted">
              Joined {formatDateTime(entry.joinedAt, timeZone)}
            </Text>
          </View>

          <Button
            label="Add to trip"
            variant="secondary"
            disabled={full || loadError || saving}
            accessibilityHint={`Adds ${entry.displayName} (${entry.email}) to the roster`}
            onPress={() => {
              setError(undefined);
              setAdding(entry);
            }}
          />
        </View>
      ))}

      <Dialog
        visible={adding !== null}
        title={`Add ${adding?.displayName ?? ''} to ${tripName}?`}
        message={
          adding
            ? `${adding.email}\n\nCreates REGISTERED participation from the waitlist for this trip only. It uses a free spot and never goes over capacity.`
            : undefined
        }
        primaryLabel="Add to trip"
        primaryLoading={saving}
        primaryDisabled={saving || loadError || full}
        onPrimary={() => void confirm()}
        secondaryLabel={saving ? undefined : 'Cancel'}
        onSecondary={close}
        onDismiss={close}
      >
        {saving ? (
          <Text color="textMuted">Adding member. Please wait for confirmation.</Text>
        ) : null}

        {error ? <Text color="emergency">{error}</Text> : null}
      </Dialog>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  text: {
    flex: 1,
  },
  error: {
    gap: spacing.sm,
  },
});
