import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ApiClientError } from '../../../src/api/apiClient';
import { convertWaitlistEntry, getWaitlist } from '../../../src/features/roster/rosterApi';
import { WaitlistSection } from '../../../src/features/roster/WaitlistSection';
import { PANKAJ } from './fixtures';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return { useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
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

function renderSection(onConverted = jest.fn()) {
  render(
    <WaitlistSection
      tripId="trip-palisades"
      tripName="Palisades Tahoe club day"
      timeZone="America/Los_Angeles"
      onConverted={onConverted}
    />,
  );
  return onConverted;
}

describe('WaitlistSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lists waiting members oldest first', async () => {
    jest.mocked(getWaitlist).mockResolvedValue({ entries: ENTRIES, spotsLeft: 1 });
    renderSection();
    expect(await screen.findByText('WAITLIST (2)')).toBeTruthy();
    expect(screen.getByText('1. Ava Chen')).toBeTruthy();
    expect(screen.getByText('2. Ben Ortiz')).toBeTruthy();
    expect(screen.getByText('Joined Jan 12, 9:00 AM')).toBeTruthy();
  });

  it('adds a waiting member after confirming and tells the roster', async () => {
    jest.mocked(getWaitlist).mockResolvedValue({ entries: ENTRIES, spotsLeft: 1 });
    jest.mocked(convertWaitlistEntry).mockResolvedValue({ ...PANKAJ, userId: 'u-ava' });
    const onConverted = renderSection();
    fireEvent.press((await screen.findAllByRole('button', { name: 'Add to trip' }))[0]!);
    expect(screen.getByText('Add Ava Chen to Palisades Tahoe club day?')).toBeTruthy();
    const buttons = screen.getAllByRole('button', { name: 'Add to trip' });
    fireEvent.press(buttons[buttons.length - 1]!);
    await waitFor(() =>
      expect(convertWaitlistEntry).toHaveBeenCalledWith('trip-palisades', 'u-ava'),
    );
    expect(onConverted).toHaveBeenCalledWith('Ava Chen');
  });

  it('disables Add to trip when no spot is free', async () => {
    jest.mocked(getWaitlist).mockResolvedValue({ entries: ENTRIES, spotsLeft: 0 });
    renderSection();
    expect(await screen.findByText('No spots free. Add someone once a spot opens.')).toBeTruthy();
    for (const button of screen.getAllByRole('button', { name: 'Add to trip' })) {
      expect(button).toBeDisabled();
    }
  });

  it('explains when the trip filled up before the add', async () => {
    jest.mocked(getWaitlist).mockResolvedValue({ entries: ENTRIES, spotsLeft: 1 });
    jest
      .mocked(convertWaitlistEntry)
      .mockRejectedValue(
        new ApiClientError(
          { code: 'CONFLICT', message: 'full', details: { reason: 'TRIP_FULL' } },
          409,
        ),
      );
    renderSection();
    fireEvent.press((await screen.findAllByRole('button', { name: 'Add to trip' }))[0]!);
    const buttons = screen.getAllByRole('button', { name: 'Add to trip' });
    fireEvent.press(buttons[buttons.length - 1]!);
    expect(await screen.findByText('The trip is full again. Free a spot first.')).toBeTruthy();
  });

  it('shows nothing when nobody is waiting', async () => {
    jest.mocked(getWaitlist).mockResolvedValue({ entries: [], spotsLeft: 3 });
    renderSection();
    await waitFor(() => expect(getWaitlist).toHaveBeenCalled());
    expect(screen.queryByTestId('waitlist-section')).toBeNull();
  });
});
