import mongoose from 'mongoose';
import { env } from '../config/env';
import { User } from '../models/User';
import { InvestorProfile } from '../models/InvestorProfile';
import { FranchiseApplication } from '../models/FranchiseApplication';
import { IntroductionRequest } from '../models/IntroductionRequest';
import { DealRoom } from '../models/DealRoom';
import { hasVerifiedNdaAcceptance, isMutuallyConsentedIntroduction } from '../utils/privacyAndAuth';

export interface PhaseC4ADiagnosticReport {
  generatedAt: string;
  databaseName: string;
  readOnly: true;
  summary: {
    invalidInvestorProfilesCount: number;
    staffApplicationsCount: number;
    ambiguousIntroductionsCount: number;
    ambiguousDealRoomNdasCount: number;
    ambiguousAgreementConfirmationsCount: number;
    dealRoomsMissingIntroductionCount: number;
    dealRoomsMissingDealCount: number;
  };
  details: {
    invalidInvestorProfiles: Array<{ profileId: string; userId: string; userRole: string }>;
    staffApplications: Array<{ applicationId: string; referenceNumber?: string; userId: string; userRole: string; status: string }>;
    ambiguousIntroductions: Array<{ introductionId: string; status: string; missingFields: string[] }>;
    ambiguousDealRoomNdas: Array<{ dealRoomId: string; stage: string; legacyNdaSigned: boolean }>;
    ambiguousAgreementConfirmations: Array<{ dealRoomId: string; rolesMissingMetadata: string[] }>;
    dealRoomsMissingIntroduction: Array<{ dealRoomId: string; stage: string }>;
    dealRoomsMissingDeal: Array<{ dealRoomId: string; stage: string }>;
  };
  remediationPlan: string[];
}

/**
 * Strictly READ-ONLY diagnostic inspection of historical records for Phase C.4A patterns.
 * Performs zero writes, zero updates, and zero deletions.
 */
export async function runPhaseC4ADiagnostic(): Promise<PhaseC4ADiagnosticReport> {
  const dbName = mongoose.connection.name || 'unknown';

  const users = await User.find({}).select('_id role').lean();
  const userRoleMap = new Map<string, string>(
    users.map((u: any) => [u._id.toString(), String(u.role || 'unknown')])
  );

  // 1. Invalid InvestorProfile records (non-investor role or orphaned user)
  const profiles = await InvestorProfile.find({}).select('_id user').lean();
  const invalidInvestorProfiles: PhaseC4ADiagnosticReport['details']['invalidInvestorProfiles'] = [];
  for (const profile of profiles as any[]) {
    const uid = profile.user ? profile.user.toString() : 'missing';
    const role = userRoleMap.get(uid) || 'orphaned';
    if (role !== 'investor') {
      invalidInvestorProfiles.push({
        profileId: profile._id.toString(),
        userId: uid,
        userRole: role,
      });
    }
  }

  // 2. FranchiseApplications submitted by non-investor accounts
  const applications = await FranchiseApplication.find({})
    .select('_id investorUser referenceNumber status')
    .lean();
  const staffApplications: PhaseC4ADiagnosticReport['details']['staffApplications'] = [];
  for (const app of applications as any[]) {
    const uid = (app.investorUser || '').toString();
    const role = userRoleMap.get(uid) || 'orphaned';
    if (role !== 'investor') {
      staffApplications.push({
        applicationId: app._id.toString(),
        referenceNumber: app.referenceNumber,
        userId: uid,
        userRole: role,
        status: app.status,
      });
    }
  }

  // 3. IntroductionRequests marked accepted without explicit party timestamps
  const introductions = await IntroductionRequest.find({
    status: { $in: ['MUTUALLY_ACCEPTED', 'DEAL_ROOM_CREATED'] },
  })
    .select('_id status franchisorConsent investorConsent')
    .lean();
  const ambiguousIntroductions: PhaseC4ADiagnosticReport['details']['ambiguousIntroductions'] = [];
  for (const intro of introductions as any[]) {
    if (!isMutuallyConsentedIntroduction(intro)) {
      const missingFields: string[] = [];
      if (!intro.franchisorConsent?.consented) missingFields.push('franchisorConsent.consented');
      if (!intro.franchisorConsent?.consentedAt) missingFields.push('franchisorConsent.consentedAt');
      if (!intro.investorConsent?.consented) missingFields.push('investorConsent.consented');
      if (!intro.investorConsent?.consentedAt) missingFields.push('investorConsent.consentedAt');
      ambiguousIntroductions.push({
        introductionId: intro._id.toString(),
        status: intro.status,
        missingFields,
      });
    }
  }

  // 4. DealRooms with ambiguous NDAs, unverified confirmations, or missing references
  const dealRooms = await DealRoom.find({})
    .select(
      '_id stage deal dealRef introduction ndaSigned ndaStatus ndaAcceptedBy ndaAcceptedAt ndaParticipants signatureRequest'
    )
    .lean();
  const ambiguousDealRoomNdas: PhaseC4ADiagnosticReport['details']['ambiguousDealRoomNdas'] = [];
  const ambiguousAgreementConfirmations: PhaseC4ADiagnosticReport['details']['ambiguousAgreementConfirmations'] = [];
  const dealRoomsMissingIntroduction: PhaseC4ADiagnosticReport['details']['dealRoomsMissingIntroduction'] = [];
  const dealRoomsMissingDeal: PhaseC4ADiagnosticReport['details']['dealRoomsMissingDeal'] = [];

  for (const room of dealRooms as any[]) {
    if (room.ndaSigned && !hasVerifiedNdaAcceptance(room)) {
      ambiguousDealRoomNdas.push({
        dealRoomId: room._id.toString(),
        stage: room.stage,
        legacyNdaSigned: Boolean(room.ndaSigned),
      });
    }

    const participants = Array.isArray(room.signatureRequest?.participants)
      ? room.signatureRequest.participants
      : [];
    const rolesMissingMetadata: string[] = [];
    for (const p of participants) {
      if (p.status === 'signed' && (!p.signedAt || !p.confirmationMethod || typeof p.signedVersion !== 'number')) {
        rolesMissingMetadata.push(String(p.role || 'unknown'));
      }
    }
    if (rolesMissingMetadata.length > 0) {
      ambiguousAgreementConfirmations.push({
        dealRoomId: room._id.toString(),
        rolesMissingMetadata,
      });
    }

    if (!room.introduction) {
      dealRoomsMissingIntroduction.push({
        dealRoomId: room._id.toString(),
        stage: room.stage,
      });
    }
    if (!room.deal && !room.dealRef) {
      dealRoomsMissingDeal.push({
        dealRoomId: room._id.toString(),
        stage: room.stage,
      });
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    databaseName: dbName,
    readOnly: true,
    summary: {
      invalidInvestorProfilesCount: invalidInvestorProfiles.length,
      staffApplicationsCount: staffApplications.length,
      ambiguousIntroductionsCount: ambiguousIntroductions.length,
      ambiguousDealRoomNdasCount: ambiguousDealRoomNdas.length,
      ambiguousAgreementConfirmationsCount: ambiguousAgreementConfirmations.length,
      dealRoomsMissingIntroductionCount: dealRoomsMissingIntroduction.length,
      dealRoomsMissingDealCount: dealRoomsMissingDeal.length,
    },
    details: {
      invalidInvestorProfiles,
      staffApplications,
      ambiguousIntroductions,
      ambiguousDealRoomNdas,
      ambiguousAgreementConfirmations,
      dealRoomsMissingIntroduction,
      dealRoomsMissingDeal,
    },
    remediationPlan: [
      '1. Non-investor InvestorProfile rows are automatically excluded from matching/analytics by Phase C.4A query filters; archive or flag them with explicit admin review rather than hard-deleting.',
      '2. Staff/non-investor FranchiseApplication rows should be archived with an audit note (`status: rejected` or `archived`) after operator confirmation; Phase C.4A excludes them from broker/admin pipelines.',
      '3. Ambiguous IntroductionRequest rows missing explicit party consent timestamps remain treated as unconsented (identities masked) until both parties explicitly confirm.',
      '4. Legacy DealRooms with `ndaSigned: true` but without `ndaAcceptedBy`/`ndaAcceptedAt` fail `hasVerifiedNdaAcceptance()` closed until the investor explicitly completes `POST /deal-rooms/:id/nda/accept`.',
      '5. Legacy agreement confirmations lacking `signedAt`/`confirmationMethod` fail `isVerifiedAgreementConfirmation()` until re-confirmed under explicit agreement version.',
    ],
  };
}

async function main(): Promise<void> {
  const uri = process.env.MONGODB_URI || env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is required to run the read-only diagnostic.');
    process.exit(1);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  try {
    const report = await runPhaseC4ADiagnostic();
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log('=== FranchiseBridge Phase C.4A Read-Only Data Diagnostic ===');
      console.log(`Database: ${report.databaseName} (READ-ONLY)`);
      console.log('Summary:', JSON.stringify(report.summary, null, 2));
      console.log('Remediation Plan:');
      report.remediationPlan.forEach((step) => console.log(`  ${step}`));
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Diagnostic failed:', err.message);
    process.exit(1);
  });
}
