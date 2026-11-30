import { fireEvent, render, screen, waitFor, act } from '@testing-library/react-native';
import { ApiClientError } from '../../../src/api/apiClient';
import { convertWaitlistEntry, getWaitlist } from '../../../src/features/roster/rosterApi';
import { WaitlistSection } from '../../../src/features/roster/WaitlistSection';
import { PANKAJ } from './fixtures';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');

  return {
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
  };
});

jest.mock('../../../src/features/roster/rosterApi', () => ({
  getWaitlist: jest.fn(),
  convertWaitlistEntry: jest.fn(),
}));

const ENTRIES = [
  {
    userId: 'u-ava',
    displayName: 'Ava Chen',
    email: 'ava@csus.edu',
    joinedAt: '2027-01-12T17:00:00.000Z',
    status: 'WAITING' as const,
  },
  {
    userId: 'u-ben',
    displayName: 'Ben Ortiz',
    email: 'ben@csus.edu',
    joinedAt: '2027-01-13T17:00:00.000Z',
    status: 'WAITING' as const,
  },
];

const WAITLIST = {
  entries: ENTRIES,
  spotsLeft: 1,
};

function renderSection(onConverted = jest.fn(), onReconcile = jest.fn(), refreshKey = 0) {
  const view = render(
    <WaitlistSection
      tripId="trip-palisades"
      tripName="Palisades Tahoe club day"
      timeZone="America/Los_Angeles"
      refreshKey={refreshKey}
      onConverted={onConverted}
      onReconcile={onReconcile}
    />,
  );

  return { ...view, onConverted, onReconcile };
}

async function openConfirmation(index = 0) {
  const buttons = await screen.findAllByRole('button', {
    name: 'Add to trip',
  });

  fireEvent.press(buttons[index]!);
}

function pressConfirm() {
  const buttons = screen.getAllByRole('button', {
    name: 'Add to trip',
  });

  fireEvent.press(buttons[buttons.length - 1]!);
}

describe('WaitlistSection', () => {
  beforeEach(() => {
    jest.resetAllMocks();

    jest.mocked(getWaitlist).mockResolvedValue(WAITLIST);
    jest.mocked(convertWaitlistEntry).mockResolvedValue({
      ...PANKAJ,
      userId: 'u-ava',
    });
  });

  it('lists waiting members oldest first', async () => {
    renderSection();

    expect(await screen.findByText('WAITLIST (2)')).toBeTruthy();
    expect(screen.getByText('1. Ava Chen')).toBeTruthy();
    expect(screen.getByText('2. Ben Ortiz')).toBeTruthy();
    expect(screen.getByText('Joined Jan 12, 9:00 AM')).toBeTruthy();
  });

  it('shows member emails in the waitlist', async () => {
    renderSection();

    expect(await screen.findByText('ava@csus.edu')).toBeTruthy();
    expect(screen.getByText('ben@csus.edu')).toBeTruthy();
  });

  it('distinguishes members with identical names in confirmation', async () => {
    jest.mocked(getWaitlist).mockResolvedValue({
      entries: [
        ENTRIES[0]!,
        {
          ...ENTRIES[1]!,
          displayName: 'Ava Chen',
        },
      ],
      spotsLeft: 1,
    });

    renderSection();

    expect(await screen.findByText('ava@csus.edu')).toBeTruthy();
    expect(screen.getByText('ben@csus.edu')).toBeTruthy();

    await openConfirmation(1);

    expect(screen.getByText('Add Ava Chen to Palisades Tahoe club day?')).toBeTruthy();

    expect(screen.getAllByText(/ben@csus\.edu/)).toHaveLength(2);

    pressConfirm();

    await waitFor(() => {
      expect(convertWaitlistEntry).toHaveBeenCalledWith('trip-palisades', 'u-ben');
    });
  });

  it('adds a waiting member and refreshes the roster', async () => {
    const { onConverted, onReconcile } = renderSection();

    await openConfirmation();
    pressConfirm();

    await waitFor(() => {
      expect(convertWaitlistEntry).toHaveBeenCalledWith('trip-palisades', 'u-ava');
    });

    await waitFor(() => {
      expect(onConverted).toHaveBeenCalledWith('Ava Chen');
      expect(onReconcile).toHaveBeenCalled();
      expect(getWaitlist).toHaveBeenCalledTimes(2);
    });
  });

  it('disables Add to trip when no spot is free', async () => {
    jest.mocked(getWaitlist).mockResolvedValue({
      entries: ENTRIES,
      spotsLeft: 0,
    });

    renderSection();

    expect(await screen.findByText('No spots free. Add someone once a spot opens.')).toBeTruthy();

    for (const button of screen.getAllByRole('button', {
      name: 'Add to trip',
    })) {
      expect(button).toBeDisabled();
    }
  });

  it('refreshes the waitlist when the parent refreshKey changes', async () => {
    const onConverted = jest.fn();
    const onReconcile = jest.fn();

    const view = renderSection(onConverted, onReconcile, 0);

    expect(await screen.findByText('WAITLIST (2)')).toBeTruthy();

    jest.mocked(getWaitlist).mockResolvedValue({
      entries: ENTRIES,
      spotsLeft: 2,
    });

    view.rerender(
      <WaitlistSection
        tripId="trip-palisades"
        tripName="Palisades Tahoe club day"
        timeZone="America/Los_Angeles"
        refreshKey={1}
        onConverted={onConverted}
        onReconcile={onReconcile}
      />,
    );

    expect(await screen.findByText('2 spots free. Oldest first.')).toBeTruthy();

    expect(getWaitlist).toHaveBeenCalledTimes(2);
  });

  it('shows an error and retry option when initial loading fails', async () => {
    jest
      .mocked(getWaitlist)
      .mockRejectedValueOnce(new Error('Server unavailable'))
      .mockResolvedValueOnce(WAITLIST);

    renderSection();

    expect(await screen.findByText('Unable to load the waitlist.')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('WAITLIST (2)')).toBeTruthy();
    expect(getWaitlist).toHaveBeenCalledTimes(2);
  });

  it('keeps stale data visible but disables adds after refresh failure', async () => {
    jest
      .mocked(getWaitlist)
      .mockResolvedValueOnce(WAITLIST)
      .mockRejectedValueOnce(new Error('Refresh failed'));

    const view = renderSection();

    expect(await screen.findByText('WAITLIST (2)')).toBeTruthy();

    view.rerender(
      <WaitlistSection
        tripId="trip-palisades"
        tripName="Palisades Tahoe club day"
        timeZone="America/Los_Angeles"
        refreshKey={1}
        onConverted={view.onConverted}
        onReconcile={view.onReconcile}
      />,
    );

    expect(
      await screen.findByText('Unable to refresh the waitlist. Information may be outdated.'),
    ).toBeTruthy();

    for (const button of screen.getAllByRole('button', {
      name: 'Add to trip',
    })) {
      expect(button).toBeDisabled();
    }
  });

  it('explains when the trip fills up and reconciles both views', async () => {
    jest.mocked(convertWaitlistEntry).mockRejectedValue(
      new ApiClientError(
        {
          code: 'CONFLICT',
          message: 'full',
          details: { reason: 'TRIP_FULL' },
        },
        409,
      ),
    );

    const { onReconcile } = renderSection();

    await openConfirmation();
    pressConfirm();

    expect(await screen.findByText('The trip is full again. Free a spot first.')).toBeTruthy();

    await waitFor(() => {
      expect(onReconcile).toHaveBeenCalled();
      expect(getWaitlist).toHaveBeenCalledTimes(2);
    });
  });

  it('shows a server-state message for eligibility conflicts', async () => {
    jest.mocked(convertWaitlistEntry).mockRejectedValue(
      new ApiClientError(
        {
          code: 'CONFLICT',
          message: 'Not eligible',
          details: { reason: 'NOT_ELIGIBLE' },
        },
        409,
      ),
    );

    const { onReconcile } = renderSection();

    await openConfirmation();
    pressConfirm();

    expect(
      await screen.findByText(
        'This member could not be added. Their eligibility or waitlist status may have changed.',
      ),
    ).toBeTruthy();

    await waitFor(() => {
      expect(onReconcile).toHaveBeenCalled();
    });
  });

  it('explains uncertain outcomes after a timeout', async () => {
    jest.mocked(convertWaitlistEntry).mockRejectedValue(
      new ApiClientError(
        {
          code: 'TIMEOUT',
          message: 'Request timed out',
        },
        408,
      ),
    );

    const { onReconcile } = renderSection();

    await openConfirmation();
    pressConfirm();

    expect(
      await screen.findByText(
        'The request could not be confirmed. Check the refreshed roster before trying again.',
      ),
    ).toBeTruthy();

    await waitFor(() => {
      expect(onReconcile).toHaveBeenCalled();
      expect(getWaitlist).toHaveBeenCalledTimes(2);
    });
  });

  it('prevents dismissal while conversion is pending', async () => {
    let resolveConversion!: (value: typeof PANKAJ) => void;

    jest.mocked(convertWaitlistEntry).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveConversion = resolve;
        }),
    );

    renderSection();

    await openConfirmation();
    pressConfirm();

    expect(screen.getByText('Adding member. Please wait for confirmation.')).toBeTruthy();

    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();

    await act(async () => {
      resolveConversion(PANKAJ);
    });

    await waitFor(() => {
      expect(screen.queryByText('Adding member. Please wait for confirmation.')).toBeNull();
    });
  });

  it('shows nothing when nobody is waiting', async () => {
    jest.mocked(getWaitlist).mockResolvedValue({
      entries: [],
      spotsLeft: 3,
    });

    renderSection();

    await waitFor(() => {
      expect(getWaitlist).toHaveBeenCalled();
    });

    expect(screen.queryByTestId('waitlist-section')).toBeNull();
  });
});
