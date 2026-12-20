import mongoose from 'mongoose';
import { env } from '../config/env';
import { DealRoom } from '../models/DealRoom';
import { BrokerageDeal } from '../models/BrokerageDeal';
import { DealDocument } from '../models/DealDocument';
import { DealMessage } from '../models/DealMessage';
import { DueDiligenceChecklist } from '../models/DueDiligenceChecklist';
import { FranchiseListing } from '../models/FranchiseListing';
import { IntroductionRequest } from '../models/IntroductionRequest';
import { initializeTrustedSignatureParticipants } from '../utils/dealCompliance';

export interface OrphanRoomReportEntry {
  dealRoomId: string;
  roomName: string;
  franchiseListingId: string;
  investorId: string;
  franchisorId: string;
  action: 'WOULD_LINK_EXISTING_DEAL' | 'WOULD_CREATE_AND_LINK_DEAL' | 'LINKED_EXISTING_DEAL' | 'CREATED_AND_LINKED_DEAL';
  targetDealId?: string;
  orphanMessagesCount: number;
  orphanDocumentsCount: number;
}

/**
 * Safe dry-run migration plan for legacy DealRooms missing a BrokerageDeal link.
 * Defaults strictly to dryRun = true unless `--apply` is explicitly supplied.
 */
export async function planOrRepairOrphanDealRooms(options?: {
  apply?: boolean;
  disconnectOnFinish?: boolean;
}): Promise<{
  mode: 'DRY_RUN' | 'APPLY';
  orphanRoomsFound: number;
  alreadyLinkedCount: number;
  entries: OrphanRoomReportEntry[];
}> {
  const apply = Boolean(options?.apply);
  let connectedHere = false;

  if (mongoose.connection.readyState === 0) {
    if (!env.MONGODB_URI) {
      throw new Error('MONGODB_URI is not configured in environment.');
    }
    await mongoose.connect(env.MONGODB_URI);
    connectedHere = true;
  }

  try {
    const [orphanRooms, alreadyLinkedCount] = await Promise.all([
      DealRoom.find({
        $and: [
          { $or: [{ deal: { $exists: false } }, { deal: null }] },
          { $or: [{ dealRef: { $exists: false } }, { dealRef: null }] },
        ],
      }),
      DealRoom.countDocuments({
        $or: [{ deal: { $type: 'objectId' } }, { dealRef: { $type: 'objectId' } }],
      }),
    ]);

    const entries: OrphanRoomReportEntry[] = [];

    for (const room of orphanRooms) {
      const franchisorId = (room.franchisor || room.businessOwner) as any;
      const [intro, existingDeal, orphanMessagesCount, orphanDocumentsCount] = await Promise.all([
        IntroductionRequest.findOne({ dealRoom: room._id }).select('_id referenceNumber investmentBudget assignedBroker'),
        BrokerageDeal.findOne({
          franchiseListing: room.franchiseListing,
          businessOwner: franchisorId,
          investor: room.investor,
          stage: { $nin: ['CLOSED_LOST', 'lost_cancelled'] },
        }).select('_id'),
        DealMessage.countDocuments({ dealRoom: room._id, $or: [{ deal: { $exists: false } }, { deal: null }] }),
        DealDocument.countDocuments({ dealRoom: room._id, $or: [{ deal: { $exists: false } }, { deal: null }] }),
      ]);

      if (!apply) {
        entries.push({
          dealRoomId: room._id.toString(),
          roomName: room.roomName,
          franchiseListingId: room.franchiseListing?.toString(),
          investorId: room.investor?.toString(),
          franchisorId: franchisorId?.toString(),
          action: existingDeal ? 'WOULD_LINK_EXISTING_DEAL' : 'WOULD_CREATE_AND_LINK_DEAL',
          targetDealId: existingDeal?._id?.toString(),
          orphanMessagesCount,
          orphanDocumentsCount,
        });
        continue;
      }

      let deal = existingDeal ? await BrokerageDeal.findById(existingDeal._id) : null;
      if (!deal) {
        const listing = await FranchiseListing.findById(room.franchiseListing).select(
          'totalInvestmentMin initialFranchiseFee'
        );
        const dealValue = Number(listing?.totalInvestmentMin) || Number(intro?.investmentBudget) || 2500000;
        const franchiseFee = Number(listing?.initialFranchiseFee) || 500000;
        deal = await BrokerageDeal.create({
          dealTitle: `${room.roomName} (Migrated CRM Link)`,
          franchiseListing: room.franchiseListing,
          businessOwner: franchisorId,
          investor: room.investor,
          introductionRef: intro?._id,
          dealValue,
          franchiseFee,
          commissionType: 'percentage',
          commissionRate: 0.05,
          expectedCommission: Math.round(dealValue * 0.05),
          assignedBroker: room.assignedBroker || room.broker || intro?.assignedBroker,
          stage: room.stage === 'deal_finalized' ? 'CLOSED_WON' : 'DUE_DILIGENCE',
          notes: `Backfilled during orphan DealRoom migration for room ${room._id}.`,
        });
      } else if (intro?._id && !deal.introductionRef) {
        deal.introductionRef = intro._id;
        await deal.save();
      }

      room.deal = deal._id;
      room.dealRef = deal._id;
      if (intro?._id && !room.introduction) {
        room.introduction = intro._id;
      }
      await initializeTrustedSignatureParticipants(room);
      await room.save();

      await Promise.all([
        DueDiligenceChecklist.updateMany(
          { dealRoom: room._id, $or: [{ deal: { $exists: false } }, { deal: null }] },
          { $set: { deal: deal._id, brokerageDeal: deal._id } }
        ),
        DealMessage.updateMany(
          { dealRoom: room._id, $or: [{ deal: { $exists: false } }, { deal: null }] },
          { $set: { deal: deal._id } }
        ),
        DealDocument.updateMany(
          { dealRoom: room._id, $or: [{ deal: { $exists: false } }, { deal: null }] },
          { $set: { deal: deal._id } }
        ),
      ]);

      entries.push({
        dealRoomId: room._id.toString(),
        roomName: room.roomName,
        franchiseListingId: room.franchiseListing?.toString(),
        investorId: room.investor?.toString(),
        franchisorId: franchisorId?.toString(),
        action: existingDeal ? 'LINKED_EXISTING_DEAL' : 'CREATED_AND_LINKED_DEAL',
        targetDealId: deal._id.toString(),
        orphanMessagesCount,
        orphanDocumentsCount,
      });
    }

    return {
      mode: apply ? 'APPLY' : 'DRY_RUN',
      orphanRoomsFound: orphanRooms.length,
      alreadyLinkedCount,
      entries,
    };
  } finally {
    if (connectedHere && options?.disconnectOnFinish !== false) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  const apply = process.argv.includes('--apply');
  planOrRepairOrphanDealRooms({ apply })
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('[MigrateOrphanDealRooms] Failed:', err.message);
      process.exit(1);
    });
}
