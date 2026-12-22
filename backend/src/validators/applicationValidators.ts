import { z } from 'zod';

export const createApplicationSchema = z.object({
  franchiseId: z.string().min(1, 'Franchise ID is required'),
  proposedLocationCity: z.string().min(2, 'Proposed city is required'),
  proposedLocationState: z.string().optional(),
  unitsInterested: z.number().int().min(1, 'Units interested must be at least 1').default(1),
  investmentBudget: z.number().min(1000, 'Investment budget is required'),
  availableLiquidCapital: z.number().min(0, 'Available liquid capital is required'),
  timeline: z.string().min(1, 'Expected timeline is required'),
  businessBackgroundSummary: z.string().min(2, 'Background summary is required').default('Investor Profile'),
  additionalMessage: z.string().optional(),
  privacyConsentGiven: z.boolean().refine((val) => val === true, {
    message: 'You must consent to privacy terms to submit your application',
  }),
});

export const updateApplicationStatusSchema = z.object({
  status: z.enum([
    'NEW',
    'ASSIGNED',
    'CONTACTED',
    'QUALIFIED',
    'IN_PROGRESS',
    'CONVERTED',
    'CLOSED',
    'submitted',
    'under_review',
    'shortlisted',
    'vetted_by_broker',
    'introduced_to_owner',
    'in_discussion',
    'documentation_review',
    'negotiation',
    'approved_for_deal',
    'deal_closed',
    'rejected',
    'withdrawn',
  ]),
  note: z.string().optional(),
  rejectionReason: z.string().optional(),
  brokerNotes: z.string().optional(),
  internalNotes: z.string().optional(),
  assignedBrokerId: z.string().optional(),
});

export const shortlistApplicationSchema = z.object({
  note: z.string().max(1000).optional(),
});

export const rejectApplicationSchema = z.object({
  reason: z.string().trim().min(5, 'Rejection reason (minimum 5 characters) is mandatory'),
});

export const acceptAndIntroduceSchema = z.object({
  notes: z.string().max(1500).optional(),
});

export const assignApplicationBrokerSchema = z.object({
  brokerId: z.string().min(1, 'Active broker ID is required'),
  note: z.string().max(500).optional(),
});

export const scheduleApplicationMeetingSchema = z.object({
  title: z.string().trim().min(3, 'Meeting title is required').max(150),
  meetingType: z
    .enum(['franchise_intro', 'fdd_review', 'sop_consultation', 'negotiation', 'deal_closing', 'readiness_audit'])
    .default('franchise_intro'),
  scheduledStartTime: z.string().min(1, 'Start time is required'),
  scheduledEndTime: z.string().min(1, 'End time is required'),
  meetingUrl: z.string().max(500).optional(),
  locationDetails: z.string().max(300).optional(),
  agenda: z.string().trim().min(5, 'Meeting agenda is required').max(1000),
});

