import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { ApiClientError } from '../../../src/api/apiClient';
import { JoinWaitlistScreen } from '../../../src/features/registration/JoinWaitlistScreen';
import { joinWaitlist } from '../../../src/features/registration/registrationApi';
import { getTrip } from '../../../src/features/trips/tripsApi';
import { HEAVENLY_DETAIL, MY_REGISTRATION } from '../trips/fixtures';

jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) },
  useLocalSearchParams: () => ({ tripId: 'trip-heavenly' }),
}));

jest.mock('../../../src/features/trips/tripsApi', () => ({
  getTrip: jest.fn(),
}));

jest.mock('../../../src/features/registration/registrationApi', () => ({
  joinWaitlist: jest.fn(),
}));

describe('JoinWaitlistScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getTrip).mockResolvedValue({ ...HEAVENLY_DETAIL, registeredCount: 24 });
  });

  it("says joining doesn't register you", async () => {
    render(<JoinWaitlistScreen />);
    expect(await screen.findByRole('header', { name: 'Join the waitlist' })).toBeTruthy();
    expect(screen.getByLabelText('Status: WAITLIST')).toBeTruthy();
    expect(screen.getByText(/Joining doesn't register you/)).toBeTruthy();
  });

  it('joins and returns to the trip', async () => {
    jest.mocked(joinWaitlist).mockResolvedValue({ ...MY_REGISTRATION, waitlisted: true });
    render(<JoinWaitlistScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Express interest' }));
    await waitFor(() => expect(joinWaitlist).toHaveBeenCalledWith('trip-heavenly'));
    expect(router.back).toHaveBeenCalled();
  });

  it('explains when the waitlist is no longer open', async () => {
    jest
      .mocked(joinWaitlist)
      .mockRejectedValue(
        new ApiClientError(
          { code: 'CONFLICT', message: 'no', details: { reason: 'WAITLIST_NOT_ALLOWED' } },
          409,
        ),
      );

    render(<JoinWaitlistScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Express interest' }));
    expect(await screen.findByText("The waitlist isn't open")).toBeTruthy();
  });

  it('leaves without joining from Not now', async () => {
    render(<JoinWaitlistScreen />);
    fireEvent.press(await screen.findByRole('button', { name: 'Not now' }));
    expect(router.back).toHaveBeenCalled();
    expect(joinWaitlist).not.toHaveBeenCalled();
  });
});
