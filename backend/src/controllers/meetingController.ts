import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Meeting } from '../models/Meeting';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { DealRoom } from '../models/DealRoom';
import { dispatchMeetingInvitations } from '../services/meetingNotificationService';
import {
  MeetingLifecycleError,
  authorizeMeetingAction,
  atomicMeetingVersionUpdate,
  sanitizeMeetingForViewer,
  validateMeetingScheduleInputs,
  validateMeetingStatusTransition,
} from '../services/meetingLifecycleService';
import { sendSuccess, sendError } from '../utils/response';
import { AuditLog } from '../models/AuditLog';

export async function scheduleMeeting(req: Request, res: Response): Promise<any> {
  const userId = req.user!._id;
  const { participantIds, ...data } = req.body;

  try {
    const validated = validateMeetingScheduleInputs({
      title: data.title,
      agenda: data.agenda,
      scheduledStartTime: data.scheduledStartTime,
      scheduledEndTime: data.scheduledEndTime,
      meetingUrl: data.meetingUrl,
      requireFutureStart: true,
      requireTitleAndAgenda: true,
    });

    const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
    if (!isAdmin && data.relatedDeal) {
      const dealDoc = await BrokerageDeal.findById(data.relatedDeal)
        .select('investor investorUser businessOwner assignedBroker')
        .lean();
      const uid = userId.toString();
      const isDealParty =
        dealDoc &&
        [
          dealDoc.investor?.toString(),
          dealDoc.businessOwner?.toString(),
          dealDoc.assignedBroker?.toString(),
        ].includes(uid);
      if (!isDealParty) {
        return sendError(res, 'Unauthorized to schedule a meeting for this deal.', 403);
      }
    }
    if (!isAdmin && data.relatedDealRoom) {
      const roomDoc = await DealRoom.findById(data.relatedDealRoom)
        .select('investor franchisor businessOwner broker assignedBroker')
        .lean();
      const uid = userId.toString();
      const isRoomParty =
        roomDoc &&
        [
          roomDoc.investor?.toString(),
          roomDoc.franchisor?.toString(),
          roomDoc.businessOwner?.toString(),
          roomDoc.assignedBroker?.toString(),
          roomDoc.broker?.toString(),
        ].includes(uid);
      if (!isRoomParty) {
        return sendError(res, 'Unauthorized to schedule a meeting for this Deal Room.', 403);
      }
    }

    const participants = Array.from(new Set([...(participantIds || []), userId.toString()]));

    const meeting = await Meeting.create({
      ...data,
      title: String(data.title).trim(),
      agenda: String(data.agenda).trim(),
      scheduledStartTime: validated.start!,
      scheduledEndTime: validated.end!,
      meetingUrl: validated.sanitizedUrl ?? '',
      organizer: userId,
      participants,
      status: 'scheduled',
      meetingVersion: 1,
    });

    await meeting.populate('organizer', 'fullName email role');
    await meeting.populate('participants', 'fullName email role');

    await dispatchMeetingInvitations({
      meeting,
      organizerId: userId.toString(),
      organizerName: req.user!.fullName || 'FranchiseBridge Member',
      brandOrRoomName: 'FranchiseBridge Consultation',
      dedupPrefix: 'meeting_invite',
      notificationType: 'meeting_invite',
    });

    await AuditLog.create({
      actor: userId,
      actorRole: req.user!.role,
      actorEmail: req.user!.email,
      action: 'MEETING_SCHEDULED',
      entityType: 'Meeting',
      entityId: meeting._id.toString(),
      details: { meetingVersion: 1 },
    });

    return sendSuccess(
      res,
      sanitizeMeetingForViewer(meeting, req.user!.role),
      'Meeting scheduled successfully',
      201
    );
  } catch (err: any) {
    if (err instanceof MeetingLifecycleError) {
      return sendError(res, err.message, err.statusCode);
    }
    throw err;
  }
}

export async function getMyMeetings(req: Request, res: Response): Promise<any> {
  const userId = req.user!._id;
  const meetings = await Meeting.find({ participants: userId })
    .populate('organizer', 'fullName email role')
    .populate('participants', 'fullName email role')
    .populate('relatedFranchise', 'brandName logoUrl')
    .sort({ scheduledStartTime: 1 });

  return sendSuccess(
    res,
    meetings.map((m) => sanitizeMeetingForViewer(m, req.user!.role))
  );
}

export async function updateMeetingStatus(req: Request, res: Response): Promise<any> {
  const { id } = req.params;
  const { status, notes, actionItems, expectedVersion } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return sendError(res, 'Meeting not found', 404);
  }

  const meeting = await Meeting.findById(id);
  if (!meeting) {
    return sendError(res, 'Meeting not found or unauthorized', 404);
  }

  try {
    const action =
      status === 'completed' || status === 'no_show'
        ? status
        : status === 'cancelled'
        ? 'cancel'
        : 'edit';
    await authorizeMeetingAction({ user: req.user!, meeting, action });

    if (status) {
      validateMeetingStatusTransition(meeting.status, status, meeting);
    }

    const versionToCheck =
      expectedVersion !== undefined ? Number(expectedVersion) : meeting.meetingVersion || 1;
    const $set: Record<string, any> = {};
    if (status) {
      $set.status = status;
      if (status === 'completed') {
        $set.completedAt = new Date();
        $set.completedBy = req.user!._id;
      } else if (status === 'no_show') {
        $set.noShowAt = new Date();
        $set.noShowBy = req.user!._id;
      }
    }
    if (typeof notes === 'string') $set.notes = notes.trim();
    if (Array.isArray(actionItems)) $set.actionItems = actionItems;

    const updated = await atomicMeetingVersionUpdate({
      meetingId: meeting._id.toString(),
      expectedVersion: versionToCheck,
      update: { $set },
    });

    await AuditLog.create({
      actor: req.user!._id,
      actorRole: req.user!.role,
      actorEmail: req.user!.email,
      action: 'MEETING_STATUS_UPDATED',
      entityType: 'Meeting',
      entityId: updated._id.toString(),
      details: { status: updated.status, meetingVersion: updated.meetingVersion },
    });

    return sendSuccess(
      res,
      sanitizeMeetingForViewer(updated, req.user!.role),
      'Meeting details updated'
    );
  } catch (err: any) {
    if (err instanceof MeetingLifecycleError) {
      return sendError(res, err.message, err.statusCode);
    }
    throw err;
  }
}
