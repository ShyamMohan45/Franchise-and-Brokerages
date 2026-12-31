'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  Calendar,
  Clock,
  Video,
  Edit3,
  RefreshCw,
  XCircle,
  CheckCircle2,
  UserX,
  History,
  AlertTriangle,
  Plus,
  Lock,
} from 'lucide-react';
import { api, ApiRequestError } from '@/lib/api';
import {
  DealMeeting,
  MeetingFilterTab,
  ViewerContext,
  filterMeetings,
  getMeetingFilterCounts,
  getMeetingTypeLabel,
  getMeetingStatusMeta,
  sanitizeMeetingHttpsUrl,
  formatMeetingIstDate,
  formatMeetingIstTimeRange,
  formatMeetingIstDateTime,
  formatMeetingDuration,
  toIstDateTimeLocalInput,
  fromIstDateTimeLocalInput,
  getMeetingActionPermissions,
  getActorName,
  buildMeetingHistoryTimeline,
} from '@/lib/meetingLifecycle';

interface DealRoomMeetingsSectionProps {
  roomId: string;
  meetings: DealMeeting[];
  viewer: ViewerContext;
  onMeetingsUpdated: () => Promise<void>;
  onOpenScheduleModal: () => void;
}

const FILTER_TABS: Array<{ key: MeetingFilterTab; label: string }> = [
  { key: 'all', label: 'All Meetings' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
];

export default function DealRoomMeetingsSection({
  roomId,
  meetings,
  viewer,
  onMeetingsUpdated,
  onOpenScheduleModal,
}: DealRoomMeetingsSectionProps) {
  const [activeFilter, setActiveFilter] = useState<MeetingFilterTab>('all');
  const [bannerError, setBannerError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');

  // Edit modal state
  const [editTarget, setEditTarget] = useState<DealMeeting | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAgenda, setEditAgenda] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editError, setEditError] = useState('');
  const [editConflict, setEditConflict] = useState(false);

  // Reschedule modal state
  const [rescheduleTarget, setRescheduleTarget] = useState<DealMeeting | null>(null);
  const [rescheduleStart, setRescheduleStart] = useState('');
  const [rescheduleEnd, setRescheduleEnd] = useState('');
  const [rescheduleUrl, setRescheduleUrl] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [rescheduleError, setRescheduleError] = useState('');
  const [rescheduleConflict, setRescheduleConflict] = useState(false);

  // Cancel modal state
  const [cancelTarget, setCancelTarget] = useState<DealMeeting | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState('');

  // Status (Complete / No-Show) modal state
  const [statusTarget, setStatusTarget] = useState<{
    meeting: DealMeeting;
    status: 'completed' | 'no_show';
  } | null>(null);
  const [statusNotes, setStatusNotes] = useState('');
  const [statusError, setStatusError] = useState('');

  // History modal state
  const [historyTarget, setHistoryTarget] = useState<DealMeeting | null>(null);

  // Global submission lock
  const [submitting, setSubmitting] = useState(false);

  // Periodic clock tick so time-dependent controls (Upcoming->Past, Mark Completed, Mark No-Show)
  // update automatically without requiring a page reload.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  // Sync open modal targets with authoritative server meetingVersion/state after refresh (e.g. 409)
  // while preserving unsaved user form inputs.
  useEffect(() => {
    if (editTarget) {
      const latest = meetings.find((m) => m._id === editTarget._id);
      if (latest && latest.meetingVersion !== editTarget.meetingVersion) {
        setEditTarget(latest);
      }
    }
    if (rescheduleTarget) {
      const latest = meetings.find((m) => m._id === rescheduleTarget._id);
      if (latest && latest.meetingVersion !== rescheduleTarget.meetingVersion) {
        setRescheduleTarget(latest);
      }
    }
    if (cancelTarget) {
      const latest = meetings.find((m) => m._id === cancelTarget._id);
      if (latest && latest.meetingVersion !== cancelTarget.meetingVersion) {
        setCancelTarget(latest);
      }
    }
    if (statusTarget) {
      const latest = meetings.find((m) => m._id === statusTarget.meeting._id);
      if (latest && latest.meetingVersion !== statusTarget.meeting.meetingVersion) {
        setStatusTarget({ ...statusTarget, meeting: latest });
      }
    }
    if (historyTarget) {
      const latest = meetings.find((m) => m._id === historyTarget._id);
      if (latest && latest.meetingVersion !== historyTarget.meetingVersion) {
        setHistoryTarget(latest);
      }
    }
  }, [meetings, editTarget, rescheduleTarget, cancelTarget, statusTarget, historyTarget]);

  const nowDate = useMemo(() => new Date(nowTick), [nowTick]);
  const counts = useMemo(() => getMeetingFilterCounts(meetings, nowDate), [meetings, nowDate]);
  const filteredMeetings = useMemo(
    () => filterMeetings(meetings, activeFilter, nowDate),
    [meetings, activeFilter, nowDate]
  );

  const openEditModal = (meet: DealMeeting) => {
    setEditTarget(meet);
    setEditTitle(meet.title || '');
    setEditAgenda(meet.agenda || '');
    setEditUrl(meet.meetingUrl || '');
    setEditLocation(meet.locationDetails || '');
    setEditError('');
    setEditConflict(false);
  };

  const openRescheduleModal = (meet: DealMeeting) => {
    setRescheduleTarget(meet);
    setRescheduleStart(toIstDateTimeLocalInput(meet.scheduledStartTime));
    setRescheduleEnd(toIstDateTimeLocalInput(meet.scheduledEndTime));
    setRescheduleUrl(meet.meetingUrl || '');
    setRescheduleReason('');
    setRescheduleError('');
    setRescheduleConflict(false);
  };

  const openCancelModal = (meet: DealMeeting) => {
    setCancelTarget(meet);
    setCancelReason('');
    setCancelError('');
  };

  const openStatusModal = (meeting: DealMeeting, status: 'completed' | 'no_show') => {
    setStatusTarget({ meeting, status });
    setStatusNotes('');
    setStatusError('');
  };

  const extractFriendlyError = (err: unknown, fallback: string): string => {
    if (err instanceof ApiRequestError) {
      if (err.status === 401) return 'Your session has expired. Please sign in again.';
      if (err.status === 403) return err.message || 'You are not authorized to perform this action.';
      if (err.status === 404) return 'This meeting could not be found or is no longer accessible.';
      return err.message || fallback;
    }
    if (err instanceof Error && err.message) return err.message;
    return fallback;
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || submitting) return;

    const trimmedTitle = editTitle.trim();
    const trimmedAgenda = editAgenda.trim();
    const trimmedUrl = editUrl.trim();
    if (trimmedTitle.length < 2 || trimmedTitle.length > 200) {
      setEditError('Meeting title must be between 2 and 200 characters.');
      return;
    }
    if (trimmedAgenda.length < 3 || trimmedAgenda.length > 2000) {
      setEditError('Agenda must be between 3 and 2000 characters.');
      return;
    }
    if (trimmedUrl && !sanitizeMeetingHttpsUrl(trimmedUrl)) {
      setEditError('Meeting URL must be a valid https:// link or left blank.');
      return;
    }

    setSubmitting(true);
    setEditError('');
    setEditConflict(false);
    try {
      await api.patch(`/deal-rooms/${roomId}/meetings/${editTarget._id}`, {
        expectedVersion: editTarget.meetingVersion || 1,
        title: trimmedTitle,
        agenda: trimmedAgenda,
        meetingUrl: trimmedUrl,
        locationDetails: editLocation.trim(),
      });
      await onMeetingsUpdated();
      setEditTarget(null);
      setBannerSuccess('Meeting details updated successfully.');
      setBannerError('');
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409) {
        await onMeetingsUpdated();
        setEditConflict(true);
        setEditError(
          'This meeting was modified by another participant. Latest data has been refreshed—please review your changes and submit again.'
        );
      } else {
        setEditError(extractFriendlyError(err, 'Failed to update meeting details.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget || submitting) return;

    const startIso = fromIstDateTimeLocalInput(rescheduleStart);
    const endIso = fromIstDateTimeLocalInput(rescheduleEnd);
    const trimmedReason = rescheduleReason.trim();
    const trimmedUrl = rescheduleUrl.trim();

    if (!startIso || !endIso) {
      setRescheduleError('Please enter valid IST start and end dates and times.');
      return;
    }
    if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setRescheduleError('End time must be after start time.');
      return;
    }
    if (new Date(startIso).getTime() <= Date.now()) {
      setRescheduleError('Rescheduled start time must be in the future.');
      return;
    }
    if (trimmedReason.length < 3 || trimmedReason.length > 1000) {
      setRescheduleError('Please provide a reason (at least 3 characters) for rescheduling.');
      return;
    }
    if (trimmedUrl && !sanitizeMeetingHttpsUrl(trimmedUrl)) {
      setRescheduleError('Meeting URL must be a valid https:// link or left blank.');
      return;
    }

    setSubmitting(true);
    setRescheduleError('');
    setRescheduleConflict(false);
    try {
      await api.post(`/deal-rooms/${roomId}/meetings/${rescheduleTarget._id}/reschedule`, {
        expectedVersion: rescheduleTarget.meetingVersion || 1,
        scheduledStartTime: startIso,
        scheduledEndTime: endIso,
        meetingUrl: trimmedUrl,
        reason: trimmedReason,
      });
      await onMeetingsUpdated();
      setRescheduleTarget(null);
      setBannerSuccess('Meeting rescheduled and participants notified.');
      setBannerError('');
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409) {
        await onMeetingsUpdated();
        setRescheduleConflict(true);
        setRescheduleError(
          'This meeting was updated by another participant. Latest schedule has been refreshed—please review before submitting again.'
        );
      } else {
        setRescheduleError(extractFriendlyError(err, 'Failed to reschedule meeting.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || submitting) return;

    const trimmedReason = cancelReason.trim();
    if (trimmedReason.length < 3 || trimmedReason.length > 1000) {
      setCancelError('Please provide a cancellation reason (at least 3 characters).');
      return;
    }

    setSubmitting(true);
    setCancelError('');
    try {
      await api.post(`/deal-rooms/${roomId}/meetings/${cancelTarget._id}/cancel`, {
        expectedVersion: cancelTarget.meetingVersion || 1,
        reason: trimmedReason,
      });
      await onMeetingsUpdated();
      setCancelTarget(null);
      setBannerSuccess('Meeting cancelled and participants notified.');
      setBannerError('');
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409) {
        await onMeetingsUpdated();
        setCancelError(
          'This meeting was already updated or closed. Latest status has been refreshed.'
        );
      } else {
        setCancelError(extractFriendlyError(err, 'Failed to cancel meeting.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusTarget || submitting) return;

    setSubmitting(true);
    setStatusError('');
    try {
      await api.patch(`/deal-rooms/${roomId}/meetings/${statusTarget.meeting._id}/status`, {
        expectedVersion: statusTarget.meeting.meetingVersion || 1,
        status: statusTarget.status,
        notes: statusNotes.trim() || undefined,
      });
      await onMeetingsUpdated();
      const label = statusTarget.status === 'completed' ? 'Completed' : 'No-Show';
      setStatusTarget(null);
      setBannerSuccess(`Meeting marked as ${label}.`);
      setBannerError('');
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409) {
        await onMeetingsUpdated();
        setStatusError(
          'This meeting was already updated by another participant. Latest status has been refreshed.'
        );
      } else {
        setStatusError(extractFriendlyError(err, 'Failed to update meeting status.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="surface-card p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-[#E7ECF2] dark:border-slate-800">
        <div>
          <h3 className="text-sm font-bold text-[#14243A] dark:text-slate-100 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#315EFB]" />
            Scheduled Negotiation &amp; Diligence Meetings
          </h3>
          <p className="text-xs text-[#64748B] dark:text-slate-400">
            All times displayed in India Standard Time (IST).
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenScheduleModal}
          className="btn-primary py-2 px-4 text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          Schedule Meeting
        </button>
      </div>

      {/* Feedback Banners */}
      {bannerSuccess && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 rounded-xl text-xs flex items-center justify-between gap-2">
          <span>{bannerSuccess}</span>
          <button
            type="button"
            onClick={() => setBannerSuccess('')}
            className="text-emerald-600 dark:text-emerald-400 font-bold"
          >
            ✕
          </button>
        </div>
      )}
      {bannerError && (
        <div className="bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 rounded-xl text-xs flex items-center justify-between gap-2">
          <span>{bannerError}</span>
          <button
            type="button"
            onClick={() => setBannerError('')}
            className="text-rose-600 dark:text-rose-400 font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter meetings">
        {FILTER_TABS.map((tab) => {
          const isActive = activeFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveFilter(tab.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border ${
                isActive
                  ? 'bg-[#14243A] text-white border-[#14243A] dark:bg-[#315EFB] dark:border-[#315EFB]'
                  : 'bg-[#F8FAFD] text-[#475569] border-[#E7ECF2] hover:bg-[#EEF2F8] dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label} ({counts[tab.key]})
            </button>
          );
        })}
      </div>

      {/* Meetings List */}
      {filteredMeetings.length === 0 ? (
        <div className="p-8 text-center text-xs text-[#64748B] dark:text-slate-400 bg-[#F8FAFD] dark:bg-slate-900/50 rounded-xl border border-dashed border-[#E7ECF2] dark:border-slate-800">
          <Calendar className="w-8 h-8 text-[#94A3B8] mx-auto mb-2" />
          <p className="font-semibold text-[#14243A] dark:text-slate-200 mb-1">
            {activeFilter === 'all'
              ? 'No negotiation meetings scheduled yet'
              : `No ${activeFilter} meetings`}
          </p>
          <p>
            {activeFilter === 'all'
              ? 'Coordinate commercial negotiation, FDD review, or closing alignment sessions with deal participants.'
              : 'Switch tabs or schedule a new session with deal participants.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredMeetings.map((meet) => {
            const perms = getMeetingActionPermissions(meet, viewer, nowDate);
            const statusMeta = getMeetingStatusMeta(meet.status);
            const safeUrl = !perms.isTerminal
              ? sanitizeMeetingHttpsUrl(meet.meetingUrl)
              : null;
            const rescheduleCount = meet.rescheduleHistory?.length || 0;

            return (
              <div
                key={meet._id}
                className="p-4 rounded-xl border border-[#E7ECF2] dark:border-slate-800 bg-[#F8FAFD] dark:bg-slate-900/60 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-bold text-[#14243A] dark:text-slate-100">
                        {meet.title}
                      </h4>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-[#475569] dark:text-slate-300">
                        {getMeetingTypeLabel(meet.meetingType)}
                      </span>
                      {rescheduleCount > 0 && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                          Rescheduled {rescheduleCount}x
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#475569] dark:text-slate-300">
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Calendar className="w-3.5 h-3.5 text-[#315EFB]" />
                        {formatMeetingIstDate(meet.scheduledStartTime)}
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Clock className="w-3.5 h-3.5 text-[#315EFB]" />
                        {formatMeetingIstTimeRange(
                          meet.scheduledStartTime,
                          meet.scheduledEndTime
                        )}
                      </span>
                      <span className="text-[#64748B] dark:text-slate-400">
                        Duration: {formatMeetingDuration(meet.scheduledStartTime, meet.scheduledEndTime)}
                      </span>
                    </div>

                    <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                      Organizer: <span className="font-semibold text-[#14243A] dark:text-slate-200">{getActorName(meet.organizer)}</span>
                      {meet.locationDetails ? ` • Location: ${meet.locationDetails}` : ''}
                    </p>
                  </div>

                  {safeUrl && (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-primary py-2 px-3.5 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 self-start"
                    >
                      <Video className="w-3.5 h-3.5" />
                      Join Meeting
                    </a>
                  )}
                </div>

                {/* Agenda */}
                <p className="text-xs text-[#475569] dark:text-slate-300 bg-white dark:bg-slate-950/60 p-3 rounded-lg border border-[#E7ECF2] dark:border-slate-800 whitespace-pre-wrap">
                  {meet.agenda}
                </p>

                {/* Cancellation Reason */}
                {meet.status === 'cancelled' && meet.cancellationReason && (
                  <div className="text-xs bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800 p-2.5 rounded-lg">
                    <span className="font-semibold">Cancellation Reason:</span> {meet.cancellationReason}
                  </div>
                )}

                {/* Internal Broker / Admin Notes (strictly staff-only) */}
                {perms.canViewInternalNotes && (meet.notes || (meet.actionItems && meet.actionItems.length > 0)) && (
                  <div className="text-xs bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800 p-2.5 rounded-lg space-y-1">
                    <div className="font-semibold flex items-center gap-1 text-[11px]">
                      <Lock className="w-3 h-3" />
                      Internal Staff Notes (Hidden from Investor &amp; Franchisor)
                    </div>
                    {meet.notes && <p>{meet.notes}</p>}
                  </div>
                )}

                {/* Lifecycle Actions Row */}
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#E7ECF2] dark:border-slate-800">
                  {perms.canEditDetails && (
                    <button
                      type="button"
                      onClick={() => openEditModal(meet)}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 text-[#14243A] dark:text-slate-200 border border-[#E7ECF2] dark:border-slate-700 hover:bg-[#F1F5F9] dark:hover:bg-slate-700 inline-flex items-center gap-1"
                    >
                      <Edit3 className="w-3 h-3" />
                      Edit
                    </button>
                  )}

                  {perms.canReschedule && (
                    <button
                      type="button"
                      onClick={() => openRescheduleModal(meet)}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 text-[#315EFB] dark:text-blue-400 border border-[#E7ECF2] dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-700 inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Reschedule
                    </button>
                  )}

                  {perms.canCancel && (
                    <button
                      type="button"
                      onClick={() => openCancelModal(meet)}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1"
                    >
                      <XCircle className="w-3 h-3" />
                      Cancel
                    </button>
                  )}

                  {perms.canCompleteOrNoShowRole && !perms.isTerminal && (
                    <>
                      <button
                        type="button"
                        disabled={!perms.canMarkCompleted}
                        title={perms.completeBlockedReason || 'Mark meeting as completed'}
                        onClick={() => openStatusModal(meet, 'completed')}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Mark Completed
                      </button>
                      <button
                        type="button"
                        disabled={!perms.canMarkNoShow}
                        title={perms.noShowBlockedReason || 'Mark meeting as no-show'}
                        onClick={() => openStatusModal(meet, 'no_show')}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-200 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1"
                      >
                        <UserX className="w-3 h-3" />
                        Mark No-Show
                      </button>
                    </>
                  )}

                  {(perms.hasHistory || meet.createdAt) && (
                    <button
                      type="button"
                      onClick={() => setHistoryTarget(meet)}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 text-[#475569] dark:text-slate-300 border border-[#E7ECF2] dark:border-slate-700 hover:bg-[#F1F5F9] dark:hover:bg-slate-700 inline-flex items-center gap-1 ml-auto"
                    >
                      <History className="w-3 h-3" />
                      History{rescheduleCount > 0 ? ` (${rescheduleCount})` : ''}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Edit Meeting */}
      {editTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl text-xs border border-[#E7ECF2] dark:border-slate-800 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2] dark:border-slate-800">
              <h3 className="text-sm font-bold text-[#14243A] dark:text-slate-100 flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#315EFB]" />
                Edit Meeting Details
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="text-[#64748B] hover:text-[#14243A] dark:hover:text-white text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {editError && (
              <div
                className={`p-3 rounded-lg text-xs border flex items-start gap-2 ${
                  editConflict
                    ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800'
                    : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleEditSubmit} className="space-y-3">
              <div>
                <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                  Meeting Title
                </label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                  required
                />
              </div>

              <div>
                <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                  Meeting Link (HTTPS only, optional)
                </label>
                <input
                  type="text"
                  placeholder="https://meet.google.com/..."
                  value={editUrl}
                  onChange={(e) => setEditUrl(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                  Location Details (optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Video conference or Mumbai office"
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                  Agenda
                </label>
                <textarea
                  rows={3}
                  value={editAgenda}
                  onChange={(e) => setEditAgenda(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                  required
                />
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-[#E7ECF2] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="btn-secondary py-2 px-4 text-xs"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-primary py-2 px-5 text-xs font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Reschedule Meeting */}
      {rescheduleTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl text-xs border border-[#E7ECF2] dark:border-slate-800 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2] dark:border-slate-800">
              <h3 className="text-sm font-bold text-[#14243A] dark:text-slate-100 flex items-center gap-2">
                <RefreshCw className="w-4 h-4 text-[#315EFB]" />
                Reschedule Meeting (IST)
              </h3>
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="text-[#64748B] hover:text-[#14243A] dark:hover:text-white text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <div className="bg-[#F8FAFD] dark:bg-slate-800/60 p-3 rounded-lg border border-[#E7ECF2] dark:border-slate-700 text-[11px] text-[#475569] dark:text-slate-300">
              Current schedule: <span className="font-semibold">{formatMeetingIstDate(rescheduleTarget.scheduledStartTime)}</span>,{' '}
              {formatMeetingIstTimeRange(rescheduleTarget.scheduledStartTime, rescheduleTarget.scheduledEndTime)}
            </div>

            {rescheduleError && (
              <div
                className={`p-3 rounded-lg text-xs border flex items-start gap-2 ${
                  rescheduleConflict
                    ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800'
                    : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{rescheduleError}</span>
              </div>
            )}

            <form onSubmit={handleRescheduleSubmit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                    New Start Time (IST)
                  </label>
                  <input
                    type="datetime-local"
                    value={rescheduleStart}
                    onChange={(e) => setRescheduleStart(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                    New End Time (IST)
                  </label>
                  <input
                    type="datetime-local"
                    value={rescheduleEnd}
                    onChange={(e) => setRescheduleEnd(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                  Meeting Link (HTTPS only, optional)
                </label>
                <input
                  type="text"
                  placeholder="https://meet.google.com/..."
                  value={rescheduleUrl}
                  onChange={(e) => setRescheduleUrl(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                  Reason for Rescheduling *
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Investor requested afternoon IST slot for FDD walkthrough"
                  value={rescheduleReason}
                  onChange={(e) => setRescheduleReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                  required
                />
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-[#E7ECF2] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setRescheduleTarget(null)}
                  className="btn-secondary py-2 px-4 text-xs"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-primary py-2 px-5 text-xs font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Rescheduling...' : 'Confirm Reschedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Cancel Meeting */}
      {cancelTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl text-xs border border-[#E7ECF2] dark:border-slate-800 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2] dark:border-slate-800">
              <h3 className="text-sm font-bold text-rose-700 dark:text-rose-400 flex items-center gap-2">
                <XCircle className="w-4 h-4" />
                Cancel Meeting
              </h3>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="text-[#64748B] hover:text-[#14243A] dark:hover:text-white text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-[#475569] dark:text-slate-300">
              Are you sure you want to cancel <span className="font-bold">{cancelTarget.title}</span>? All
              participants will be notified and this meeting cannot be reopened once cancelled.
            </p>

            {cancelError && (
              <div className="bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-200 p-2.5 rounded-lg text-xs border border-rose-200 dark:border-rose-800">
                {cancelError}
              </div>
            )}

            <form onSubmit={handleCancelSubmit} className="space-y-3">
              <div>
                <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                  Cancellation Reason *
                </label>
                <textarea
                  rows={3}
                  placeholder="Provide reason for cancelling this meeting..."
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                  required
                />
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-[#E7ECF2] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCancelTarget(null)}
                  className="btn-secondary py-2 px-4 text-xs"
                >
                  Keep Meeting
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="py-2 px-5 text-xs font-semibold rounded-xl bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {submitting ? 'Cancelling...' : 'Confirm Cancellation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Mark Completed / No-Show */}
      {statusTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl text-xs border border-[#E7ECF2] dark:border-slate-800 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2] dark:border-slate-800">
              <h3 className="text-sm font-bold text-[#14243A] dark:text-slate-100 flex items-center gap-2">
                {statusTarget.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <UserX className="w-4 h-4 text-slate-600" />
                )}
                {statusTarget.status === 'completed' ? 'Mark Meeting Completed' : 'Mark Meeting No-Show'}
              </h3>
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
                className="text-[#64748B] hover:text-[#14243A] dark:hover:text-white text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-[#475569] dark:text-slate-300">
              Confirm updating <span className="font-bold">{statusTarget.meeting.title}</span> to{' '}
              <span className="font-bold">
                {statusTarget.status === 'completed' ? 'Completed' : 'No-Show'}
              </span>
              . Terminal statuses cannot be reverted.
            </p>

            {statusError && (
              <div className="bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-200 p-2.5 rounded-lg text-xs border border-rose-200 dark:border-rose-800">
                {statusError}
              </div>
            )}

            <form onSubmit={handleStatusSubmit} className="space-y-3">
              <div>
                <label className="block text-[#64748B] dark:text-slate-400 font-semibold mb-1">
                  Internal Broker / Admin Notes (optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="Optional internal summary (visible only to staff)..."
                  value={statusNotes}
                  onChange={(e) => setStatusNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E7ECF2] dark:border-slate-700 bg-white dark:bg-slate-950 text-[#14243A] dark:text-slate-100"
                />
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-[#E7ECF2] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setStatusTarget(null)}
                  className="btn-secondary py-2 px-4 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-primary py-2 px-5 text-xs font-semibold disabled:opacity-50"
                >
                  {submitting
                    ? 'Updating...'
                    : statusTarget.status === 'completed'
                    ? 'Confirm Completed'
                    : 'Confirm No-Show'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Meeting History Timeline */}
      {historyTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl text-xs border border-[#E7ECF2] dark:border-slate-800 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E7ECF2] dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-[#14243A] dark:text-slate-100 flex items-center gap-2">
                  <History className="w-4 h-4 text-[#315EFB]" />
                  Meeting Lifecycle History
                </h3>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400">{historyTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="text-[#64748B] hover:text-[#14243A] dark:hover:text-white text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              {buildMeetingHistoryTimeline(
                historyTarget,
                getMeetingActionPermissions(historyTarget, viewer).isStaff
              ).map((event) => (
                <div
                  key={event.id}
                  className="p-3 rounded-xl border border-[#E7ECF2] dark:border-slate-800 bg-[#F8FAFD] dark:bg-slate-800/50 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#14243A] dark:text-slate-100">
                      {event.title}
                    </span>
                    <span className="text-[10px] text-[#64748B] dark:text-slate-400">
                      {formatMeetingIstDateTime(event.timestamp)}
                    </span>
                  </div>
                  <p className="text-[#475569] dark:text-slate-300">{event.description}</p>
                  {event.previousTimeRange && (
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                      Previous: {event.previousTimeRange}
                    </p>
                  )}
                  {event.newTimeRange && (
                    <p className="text-[11px] text-[#315EFB] dark:text-blue-400 font-medium">
                      Updated: {event.newTimeRange}
                    </p>
                  )}
                  {event.newMeetingUrl && (
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                      Link: {event.newMeetingUrl}
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="pt-2 flex justify-end border-t border-[#E7ECF2] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="btn-secondary py-2 px-4 text-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
