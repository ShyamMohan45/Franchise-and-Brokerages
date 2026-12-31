import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { Outlet } from '../models/Outlet';
import { ExpansionPlan, IMilestone } from '../models/ExpansionPlan';
import { BusinessProfile } from '../models/BusinessProfile';

const DEFAULT_MILESTONES: IMilestone[] = [
  {
    stageKey: 'market_analysis',
    title: '1. Market & Demographics Analysis',
    description: 'Evaluate city footfall, target consumer demographics, competitor pricing, and saturation levels.',
    status: 'pending',
    targetDays: 14,
    deliverables: ['Regional demographic report', 'Competitor benchmarking sheet'],
  },
  {
    stageKey: 'partner_screening',
    title: '2. Franchisee / Investor Screening',
    description: 'Vetting investor net worth, operational experience, background check, and interview.',
    status: 'pending',
    targetDays: 14,
    deliverables: ['Financial net worth certification', 'KYC and background verification'],
  },
  {
    stageKey: 'real_estate_scouting',
    title: '3. Site Selection & Lease Negotiation',
    description: 'Scout prime high-street or mall retail locations with required frontage and utilities.',
    status: 'pending',
    targetDays: 21,
    deliverables: ['Site evaluation scorecard', 'Signed Letter of Intent (LOI)'],
  },
  {
    stageKey: 'legal_and_fdd',
    title: '4. Legal Disclosures & Agreement Execution',
    description: 'Deliver FDD packet, complete 14-day mandatory disclosure window, sign Franchise Agreement.',
    status: 'pending',
    targetDays: 14,
    deliverables: ['FDD acknowledgement receipt', 'Executed Franchise Agreement'],
  },
  {
    stageKey: 'fitout_and_tech',
    title: '5. Architecture, Fitout & POS Integration',
    description: 'Contractor fitout, kitchen/store hardware installation, cloud POS & surveillance setup.',
    status: 'pending',
    targetDays: 30,
    deliverables: ['Approved architectural layout', 'POS and IT integration signoff'],
  },
  {
    stageKey: 'sop_training',
    title: '6. SOP Certification & Staff Training',
    description: '14-day intensive training for store manager and frontline crew on standard operating procedures.',
    status: 'pending',
    targetDays: 14,
    deliverables: ['Staff SOP exam certification', 'Food safety / hygiene certification'],
  },
  {
    stageKey: 'soft_launch',
    title: '7. Soft Launch & Quality Audit',
    description: 'Limited menu dry-run for 3-5 days to fine-tune service speed, prep quality, and billing.',
    status: 'pending',
    targetDays: 7,
    deliverables: ['Operational punch-list resolution', 'Audit score > 90%'],
  },
  {
    stageKey: 'grand_opening',
    title: '8. Grand Opening & Local PR Campaign',
    description: 'Official ribbon cutting, influencer tastings, regional PR distribution, and launch promos.',
    status: 'pending',
    targetDays: 3,
    deliverables: ['Press release coverage', 'Day 1 sales revenue benchmark'],
  },
];

// --- Outlets ---
export const getMyOutlets = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const business = await BusinessProfile.findOne({ user: req.user?.id });
    if (!business) {
      res.status(404).json({ success: false, message: 'Business profile not found' });
      return;
    }

    const outlets = await Outlet.find({ business: business._id }).sort({ createdAt: -1 });

    res.json({ success: true, count: outlets.length, data: outlets });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const createOutlet = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const business = await BusinessProfile.findOne({ user: req.user?.id });
    if (!business) {
      res.status(404).json({ success: false, message: 'Business profile not found' });
      return;
    }

    const outlet = await Outlet.create({
      ...req.body,
      business: business._id,
    });

    res.status(201).json({ success: true, data: outlet });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const updateOutlet = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const business = await BusinessProfile.findOne({ user: req.user!._id });
    if (!business) {
      res.status(404).json({ success: false, message: 'Business profile not found' });
      return;
    }
    const fields = ['outletName', 'unitCode', 'storeType', 'city', 'state', 'address', 'pincode',
      'managerName', 'managerPhone', 'managerEmail', 'sizeSqFt', 'monthlyRevenue', 'staffCount',
      'status', 'openingDate', 'fitoutProgressPercent'];
    const changes = Object.fromEntries(fields.filter(k => Object.prototype.hasOwnProperty.call(req.body, k)).map(k => [k, req.body[k]]));
    const outlet = await Outlet.findOneAndUpdate(
      { _id: id, business: business._id }, { $set: changes }, { returnDocument: 'after', runValidators: true }
    );
    if (!outlet) {
      res.status(404).json({ success: false, message: 'Outlet not found' });
      return;
    }
    res.json({ success: true, data: outlet });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const deleteOutlet = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const business = await BusinessProfile.findOne({ user: req.user!._id });
    if (!business || !await Outlet.findOneAndDelete({ _id: id, business: business._id })) {
      res.status(404).json({ success: false, message: 'Outlet not found' });
      return;
    }
    res.json({ success: true, message: 'Outlet removed successfully' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// --- Expansion Plans & Roadmaps ---
export const getMyExpansionPlan = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const business = await BusinessProfile.findOne({ user: req.user?.id });
    if (!business) {
      res.status(404).json({ success: false, message: 'Business profile not found' });
      return;
    }

    // Preview an empty roadmap without inserting data during a dashboard read.
    const plan = await ExpansionPlan.findOne({ business: business._id }) ?? {
      planName: 'Expansion plan', targetCities: [], milestones: DEFAULT_MILESTONES, overallProgressPercent: 0,
    };
    res.json({ success: true, data: plan });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateExpansionPlan = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const business = await BusinessProfile.findOne({ user: req.user?.id });
    if (!business) {
      res.status(404).json({ success: false, message: 'Business profile not found' });
      return;
    }

    const plan = await ExpansionPlan.findOneAndUpdate(
      { business: business._id },
      {
        $set: Object.fromEntries(['planName', 'targetYear', 'targetTotalOutlets', 'targetCities', 'notes']
          .filter(k => Object.prototype.hasOwnProperty.call(req.body, k)).map(k => [k, req.body[k]])),
        $setOnInsert: { milestones: DEFAULT_MILESTONES, ...(req.body.planName === undefined ? { planName: 'Expansion plan' } : {}) },
      },
      { returnDocument: 'after', upsert: true, runValidators: true }
    );

    res.json({ success: true, data: plan });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
};

export const updateMilestone = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { stageKey, status } = req.body;
    const business = await BusinessProfile.findOne({ user: req.user?.id });
    if (!business) {
      res.status(404).json({ success: false, message: 'Business profile not found' });
      return;
    }

    if (!DEFAULT_MILESTONES.some(m => m.stageKey === stageKey) ||
        !['pending', 'in_progress', 'completed', 'delayed'].includes(status)) {
      res.status(400).json({ success: false, message: 'Invalid milestone or status' });
      return;
    }
    const plan = await ExpansionPlan.findOne({ business: business._id }) ??
      new ExpansionPlan({ business: business._id, planName: 'Expansion plan', milestones: DEFAULT_MILESTONES });
    const milestone = plan.milestones.find(m => m.stageKey === stageKey);
    if (!milestone) {
      res.status(404).json({ success: false, message: 'Milestone not found' });
      return;
    }
    milestone.status = status;
    milestone.completedAt = status === 'completed' ? new Date() : undefined;

    const completedCount = plan.milestones.filter((m) => m.status === 'completed').length;
    plan.overallProgressPercent = Math.round((completedCount / plan.milestones.length) * 100);

    await plan.save();
    res.json({ success: true, data: plan });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
};
