import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { ApiClientError } from '../../../src/api/apiClient';
import { CheckInMemberScreen } from '../../../src/features/roster/CheckInMemberScreen';
import { checkInMember, getRoster } from '../../../src/features/roster/rosterApi';
import { PALISADES_ROSTER, PANKAJ } from './fixtures';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) },
  useLocalSearchParams: () => ({ tripId: 'trip-palisades', userId: 'u-pankaj' }),
}));

jest.mock('../../../src/features/roster/rosterApi', () => ({
  ...jest.requireActual('../../../src/features/roster/rosterApi'),
  getRoster: jest.fn(),
  checkInMember: jest.fn(),
}));

const CHECKED_IN = {
  ...PANKAJ,
  participation: 'CHECKED_IN' as const,
  checkedInAt: '2027-01-18T16:10:00.000Z',
  checkInMethod: 'OFFICER' as const,
  checkedInByName: 'Maya Lee',
};

describe('CheckInMemberScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getRoster).mockResolvedValue(PALISADES_ROSTER);
  });

  it('asks the officer to confirm the member is present', async () => {
    render(<CheckInMemberScreen />);

    expect(await screen.findByRole('header', { name: 'Check in Pankaj Kaul?' })).toBeTruthy();
    expect(screen.getByLabelText('Status: OFFICER')).toBeTruthy();
    expect(screen.getByLabelText('Status: Registered')).toBeTruthy();
    expect(screen.getByText(/physically present at the resort/)).toBeTruthy();
  });

  it('records the check-in and shows who verified it and when', async () => {
    jest.mocked(checkInMember).mockResolvedValue({
      entry: CHECKED_IN,
      alreadyCheckedIn: false,
    });

    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Confirm manual check-in' }));

    expect(await screen.findByRole('header', { name: 'Manual check-in confirmed' })).toBeTruthy();

    expect(checkInMember).toHaveBeenCalledWith('trip-palisades', 'u-pankaj', expect.any(String));

    expect(screen.getByLabelText('Verified by: Maya Lee')).toBeTruthy();
    expect(screen.getByLabelText('Timestamp: 8:10 AM')).toBeTruthy();
    expect(screen.getByLabelText('Participation: CHECKED IN')).toBeTruthy();
  });

  it('shows lateness as an annotation', async () => {
    jest.mocked(checkInMember).mockResolvedValue({
      entry: { ...CHECKED_IN, lateMinutes: 18 },
      alreadyCheckedIn: false,
    });

    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Confirm manual check-in' }));

    expect(await screen.findByLabelText('Arrival: Late · 18 min')).toBeTruthy();
  });

  it('says no duplicate was added when already checked in', async () => {
    jest.mocked(checkInMember).mockResolvedValue({
      entry: CHECKED_IN,
      alreadyCheckedIn: true,
    });

    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Confirm manual check-in' }));

    expect(await screen.findByRole('header', { name: 'Already checked in' })).toBeTruthy();
    expect(screen.getByText(/No duplicate attendance record was added/)).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Back to roster' }));

    expect(router.back).toHaveBeenCalled();
  });

  it('labels an existing self check-in correctly', async () => {
    jest.mocked(checkInMember).mockResolvedValue({
      entry: {
        ...CHECKED_IN,
        checkInMethod: 'SELF',
        checkedInByName: null,
      },
      alreadyCheckedIn: true,
    });

    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Confirm manual check-in' }));

    expect(await screen.findByLabelText('Verified by: Self check-in')).toBeTruthy();
  });

  it('labels an existing geofence check-in correctly', async () => {
    jest.mocked(checkInMember).mockResolvedValue({
      entry: {
        ...CHECKED_IN,
        checkInMethod: 'GEOFENCE',
        checkedInByName: null,
      },
      alreadyCheckedIn: true,
    });

    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Confirm manual check-in' }));

    expect(await screen.findByLabelText('Verified by: Automatic')).toBeTruthy();
  });

  it('retries a failed send with the same opId', async () => {
    jest
      .mocked(checkInMember)
      .mockRejectedValueOnce(new ApiClientError({ code: 'NETWORK_ERROR', message: 'offline' }))
      .mockResolvedValueOnce({
        entry: CHECKED_IN,
        alreadyCheckedIn: false,
      });

    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Confirm manual check-in' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(checkInMember).toHaveBeenCalledTimes(2));

    const [first, second] = jest.mocked(checkInMember).mock.calls;

    expect(second![2]).toBe(first![2]);
  });

  it('explains when check-in is not open yet', async () => {
    jest.mocked(checkInMember).mockRejectedValue(
      new ApiClientError(
        {
          code: 'CONFLICT',
          message: 'no',
          details: { reason: 'CHECK_IN_NOT_OPEN' },
        },
        409,
      ),
    );

    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Confirm manual check-in' }));

    expect(await screen.findByText("Check-in isn't open")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to roster' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('does not offer retry when member is no longer on the roster', async () => {
    jest.mocked(checkInMember).mockRejectedValue(
      new ApiClientError(
        {
          code: 'CONFLICT',
          message: 'Member removed',
          details: { reason: 'NOT_ON_ROSTER' },
        },
        409,
      ),
    );

    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Confirm manual check-in' }));

    expect(await screen.findByText('Member is no longer on the roster')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to roster' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('does not offer retry when participation is finalized', async () => {
    jest.mocked(checkInMember).mockRejectedValue(
      new ApiClientError(
        {
          code: 'CONFLICT',
          message: 'Attendance finalized',
          details: { reason: 'PARTICIPATION_NOT_ALLOWED' },
        },
        409,
      ),
    );

    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Confirm manual check-in' }));

    expect(await screen.findByText('Check-in is no longer allowed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to roster' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('leaves without checking in from Cancel', async () => {
    render(<CheckInMemberScreen />);

    fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }));

    expect(router.back).toHaveBeenCalled();
    expect(checkInMember).not.toHaveBeenCalled();
  });
});
