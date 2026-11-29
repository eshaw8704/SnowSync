import type { ApiSuccess, MyRegistration, RosterEntry, WaitlistResponse } from '@snowsync/shared';
import { Router } from 'express';
import { parseTripId, parseUserId } from '../../lib/routeParams';
import { requireApprovedMember, requireAuth } from '../../middleware/requireAuth';
import { requirePermission } from '../../middleware/requirePermission';
import { convertWaitlistEntry, getWaitlist, joinWaitlist, leaveWaitlist } from './waitlistService';

//Member waitlist on /trips/:tripId/waitlist (SS-79). Guards are listed on each route
export const memberWaitlistRouter: Router = Router();

//Officer waitlist on /admin/trips/:tripId/waitlist (SS-79). Guards are listed on each route
export const adminWaitlistRouter: Router = Router();

memberWaitlistRouter.post(
  '/:tripId/waitlist',
  requireAuth,
  requireApprovedMember,
  async (req, res) => {
    const body: ApiSuccess<MyRegistration> = {
      ok: true,
      data: await joinWaitlist(req.auth!.userId, parseTripId(req.params.tripId)),
    };
    res.json(body);
  },
);

memberWaitlistRouter.delete(
  '/:tripId/waitlist',
  requireAuth,
  requireApprovedMember,
  async (req, res) => {
    const body: ApiSuccess<MyRegistration> = {
      ok: true,
      data: await leaveWaitlist(req.auth!.userId, parseTripId(req.params.tripId)),
    };
    res.json(body);
  },
);

adminWaitlistRouter.get(
  '/:tripId/waitlist',
  requireAuth,
  requirePermission('MANAGE_ROSTER'),
  async (req, res) => {
    const body: ApiSuccess<WaitlistResponse> = {
      ok: true,
      data: await getWaitlist(parseTripId(req.params.tripId)),
    };
    res.json(body);
  },
);

adminWaitlistRouter.post(
  '/:tripId/waitlist/:userId/convert',
  requireAuth,
  requirePermission('MANAGE_ROSTER'),
  async (req, res) => {
    const entry = await convertWaitlistEntry(
      req.auth!.userId,
      parseTripId(req.params.tripId),
      parseUserId(req.params.userId),
    );
    const body: ApiSuccess<RosterEntry> = { ok: true, data: entry };
    res.status(201).json(body);
  },
);
