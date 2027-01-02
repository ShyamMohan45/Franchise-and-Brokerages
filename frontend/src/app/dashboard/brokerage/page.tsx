"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  TrendingUp,
  Users,
  Clock,
  CheckCircle2,
  AlertCircle,
  Search,
  Filter,
  Plus,
  ArrowRight,
  ShieldCheck,
  Calendar,
  Layers,
  Phone,
  Mail,
  MoreVertical,
  CheckSquare,
  Lock,
  X,
  Edit3,
  UserCheck,
  ChevronRight,
  ExternalLink,
  DollarSign,
  Award,
  Video,
  FileText,
  Activity,
  ArrowUpRight,
  RefreshCw,
  Download,
  CreditCard,
  FileSpreadsheet,
  Bell,
  Check,
} from "lucide-react";
import { usePipeline } from "@/providers/LiveProvider";
import { useAuth } from "@/providers/AuthProvider";
import { EmailVerificationBanner } from "@/components/auth/EmailVerificationBanner";
import { api, API_V1_URL } from "@/lib/api";
import { executeRazorpayCheckout, downloadAuthorizedPdf } from "@/lib/razorpay";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  formatMeetingIstDate,
  formatMeetingIstTimeRange,
  formatMeetingDuration,
  getMeetingTypeLabel,
  getMeetingStatusMeta,
  isTerminalMeetingStatus,
  sanitizeMeetingHttpsUrl,
} from "@/lib/meetingLifecycle";
import { StatusBadge } from "@/components/StatusBadge";
import { DashboardTabs } from "@/components/ui/DashboardTabs";
import { BrokerEarningsSection } from "@/components/BrokerEarningsSection";

const STAGES = [
  { key: "NEW_ENQUIRY", label: "New Enquiry", color: "border-l-blue-500 bg-blue-50/30" },
  { key: "INITIAL_CONTACT", label: "Initial Contact", color: "border-l-sky-500 bg-sky-50/30" },
  { key: "QUALIFICATION", label: "Qualification", color: "border-l-indigo-500 bg-indigo-50/30" },
  { key: "BRAND_MATCHING", label: "Brand Matching", color: "border-l-purple-500 bg-purple-50/30" },
  { key: "MEETING_SCHEDULED", label: "Meeting Scheduled", color: "border-l-amber-500 bg-amber-50/30" },
  { key: "NEGOTIATION", label: "Negotiation", color: "border-l-orange-500 bg-orange-50/30" },
  { key: "DUE_DILIGENCE", label: "Due Diligence", color: "border-l-cyan-500 bg-cyan-50/30" },
  { key: "AGREEMENT", label: "Agreement", color: "border-l-teal-500 bg-teal-50/30" },
  { key: "CLOSED_WON", label: "Closed Won", color: "border-l-emerald-500 bg-emerald-50/30" },
  { key: "CLOSED_LOST", label: "Closed Lost", color: "border-l-rose-500 bg-rose-50/30" },
];

export default function BrokerageDashboardPage() {
  const router = useRouter();
  const { user, isLoading } = useAuth();

  const [activeTab, setActiveTab] = useState<"leads" | "pipeline" | "tasks" | "meetings" | "analytics" | "commissions" | "earnings" | "reminders">("leads");

  // Core Data States
  const [metrics, setMetrics] = useState<any>(null);
  const [leads, setLeads] = useState<any[]>([]);
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [activeBrokers, setActiveBrokers] = useState<any[]>([]);
  const [selectedAppBroker, setSelectedAppBroker] = useState<Record<string, string>>({});
  const [pipelineDeals, setPipelineDeals] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [meetings, setMeetings] = useState<any[]>([]);
  const [agreements, setAgreements] = useState<any[]>([]);
  const [commissionConfig, setCommissionConfig] = useState<any>({
    defaultCommissionRatePercent: 5,
    defaultGstRatePercent: 18,
    currency: "INR",
  });
  const [reminders, setReminders] = useState<any>(null);
  const [notifPreferences, setNotifPreferences] = useState<any>(null);
  const [analyticsOverview, setAnalyticsOverview] = useState<any>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [statementModal, setStatementModal] = useState<any | null>(null);
  const [agreementDetailModal, setAgreementDetailModal] = useState<any | null>(null);
  const [agreementInvoices, setAgreementInvoices] = useState<any[]>([]);
  const [issueInvoiceModalAgreement, setIssueInvoiceModalAgreement] = useState<any | null>(null);
  const [issueInvoiceForm, setIssueInvoiceForm] = useState({
    milestoneTitle: "Brokerage Success Fee Milestone",
    amountINR: 0,
    dueDate: "",
    status: "issued" as "draft" | "issued",
    notes: "",
  });
  const [onlinePayModalAgreement, setOnlinePayModalAgreement] = useState<any | null>(null);
  const [onlinePayAmount, setOnlinePayAmount] = useState<string>("");
  const [onlinePayError, setOnlinePayError] = useState<string>("");
  const [onlinePayLinkedInvoice, setOnlinePayLinkedInvoice] = useState<any | null>(null);
  const [refundModalPayment, setRefundModalPayment] = useState<any | null>(null);
  const [refundForm, setRefundForm] = useState({
    amount: 0,
    type: "refund" as "refund" | "reversal",
    reason: "",
  });
  const [createAgreementOpen, setCreateAgreementOpen] = useState(false);
  const [handledDeepLinkDealId, setHandledDeepLinkDealId] = useState<string | null>(null);
  const [agreementForm, setAgreementForm] = useState({
    dealId: "",
    payer: "brand" as "brand" | "investor" | "split",
    splitBrandPercent: 50,
    splitInvestorPercent: 50,
    commissionType: "percentage" as "percentage" | "fixed",
    commissionRate: 5,
    fixedAmount: 100000,
    calculationBasis: "deal_value" as "deal_value" | "franchise_fee" | "fixed",
    dueDate: "",
    termsAndConditions: "",
    notes: "",
    submitForApproval: true,
  });
  const [paymentModalAgreement, setPaymentModalAgreement] = useState<any | null>(null);
  const [paymentForm, setPaymentForm] = useState({
    amount: 100000,
    paymentReference: "",
    paymentMethod: "RTGS",
    payerName: "",
    payerRole: "brand",
    notes: "",
  });
  const [loading, setLoading] = useState(true);

  // Filter & Search states
  const [searchLead, setSearchLead] = useState("");
  const [leadTypeFilter, setLeadTypeFilter] = useState("ALL");
  const [qualificationFilter, setQualificationFilter] = useState("ALL");
  const [industryFilter, setIndustryFilter] = useState("ALL");

  // Drawer / Modal states
  const [selectedLead, setSelectedLead] = useState<any | null>(null);
  const [qualifyModalLead, setQualifyModalLead] = useState<any | null>(null);
  const [convertModalLead, setConvertModalLead] = useState<any | null>(null);
  const [stageModalDeal, setStageModalDeal] = useState<any | null>(null);
  const [meetingModalOpen, setMeetingModalOpen] = useState(false);
  const [activityText, setActivityText] = useState("");
  const [isUpdating, setIsUpdating] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Qualification form state
  const [qualBudgetMin, setQualBudgetMin] = useState<number>(5000000);
  const [qualBudgetMax, setQualBudgetMax] = useState<number>(10000000);
  const [qualReadiness, setQualReadiness] = useState<string>("ready_to_invest");
  const [qualStatus, setQualStatus] = useState<string>("QUALIFIED");
  const [qualNotes, setQualNotes] = useState<string>("");
  const [qualTimeline, setQualTimeline] = useState<string>("1_3_months");
  const [qualExperience, setQualExperience] = useState<string>("");

  // Deal conversion form state
  const [convDealTitle, setConvDealTitle] = useState("");
  const [convDealValue, setConvDealValue] = useState(5000000);
  const [convFranchiseFee, setConvFranchiseFee] = useState(500000);
  const [convListingId, setConvListingId] = useState("");
  const [convNotes, setConvNotes] = useState("");

  // Stage change form state
  const [targetStage, setTargetStage] = useState("");
  const [stageChangeNote, setStageChangeNote] = useState("");

  // New Meeting form state
  const [newMeetingTitle, setNewMeetingTitle] = useState("");
  const [newMeetingType, setNewMeetingType] = useState("franchise_intro");
  const [newMeetingStartTime, setNewMeetingStartTime] = useState("");
  const [newMeetingEndTime, setNewMeetingEndTime] = useState("");
  const [newMeetingAgenda, setNewMeetingAgenda] = useState("");
  const [newMeetingLeadId, setNewMeetingLeadId] = useState("");

  const showFeedback = (type: "success" | "error", text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 5000);
  };

  usePipeline(async () => {
    if (!user || !['admin','super_admin','broker'].includes(user.role)) return;
    const [items, summary, agreements] = await Promise.all([
      api.get<any>('/crm/pipeline'), api.get<any>('/crm/metrics'),
      activeTab === 'commissions' ? api.get<any>('/commissions/agreements') : null
    ]);
    if (agreements?.success && agreements.data) setAgreements(Array.isArray(agreements.data) ? agreements.data : agreements.data.data || []);
    if (items.success && items.data) setPipelineDeals(Array.isArray(items.data) ? items.data : items.data.deals || []);
    if (summary.success && summary.data) setMetrics(summary.data);
  });


  async function loadData() {
    try {
      setLoading(true);
      const [
        metricsRes,
        leadsRes,
        dealsRes,
        tasksRes,
        meetingsRes,
        enqRes,
        brokersRes,
        commsRes,
        commConfigRes,
        remRes,
        prefRes,
        analyticsRes,
      ] = await Promise.all([
        api.get<any>("/crm/metrics"),
        api.get<any>("/crm/leads"),
        api.get<any>("/crm/pipeline"),
        api.get<any>("/crm/tasks"),
        api.get<any>("/crm/meetings"),
        api.get<any>("/applications/broker"),
        user?.role === "admin" || user?.role === "super_admin"
          ? api.get<any[]>("/admin/brokers").catch(() => ({ success: false, data: [] }))
          : Promise.resolve({ success: false, data: [] }),
        api.get<any>("/commissions/agreements").catch(() => ({ success: false, data: [] })),
        api.get<any>("/commissions/config").catch(() => ({ success: false, data: null })),
        api.get<any>("/notifications/reminders").catch(() => ({ success: false, data: null })),
        api.get<any>("/notifications/preferences").catch(() => ({ success: false, data: null })),
        api.get<any>("/analytics/dashboard").catch(() => ({ success: false, data: null })),
      ]);

      if (metricsRes.success && metricsRes.data) setMetrics(metricsRes.data);
      if (leadsRes.success && leadsRes.data) {
        setLeads(Array.isArray(leadsRes.data) ? leadsRes.data : leadsRes.data.leads || []);
      }
      if (dealsRes.success && dealsRes.data) {
        setPipelineDeals(Array.isArray(dealsRes.data) ? dealsRes.data : dealsRes.data.deals || []);
      }
      if (tasksRes.success && tasksRes.data) {
        setTasks(Array.isArray(tasksRes.data) ? tasksRes.data : []);
      }
      if (meetingsRes.success && meetingsRes.data) {
        setMeetings(Array.isArray(meetingsRes.data) ? meetingsRes.data : []);
      }
      if (enqRes.success && enqRes.data) {
        setEnquiries(Array.isArray(enqRes.data) ? enqRes.data : []);
      }
      if (brokersRes?.success && Array.isArray(brokersRes.data)) {
        setActiveBrokers(brokersRes.data);
      }
      if (commsRes.success && commsRes.data) {
        setAgreements(Array.isArray(commsRes.data) ? commsRes.data : commsRes.data.data || []);
      }
      if (commConfigRes.success && commConfigRes.data) {
        setCommissionConfig(commConfigRes.data);
        setAgreementForm((prev) => ({
          ...prev,
          commissionRate: commConfigRes.data.defaultCommissionRatePercent ?? prev.commissionRate,
        }));
      }
      if (remRes.success && remRes.data) {
        setReminders(remRes.data);
      }
      if (prefRes.success && prefRes.data) {
        setNotifPreferences(prefRes.data);
      }
      if (analyticsRes.success && analyticsRes.data) {
        setAnalyticsOverview(analyticsRes.data);
      }
    } catch (err) {
      console.error("CRM dashboard load error", err);
    } finally {
      setLoading(false);
    }
  }

  const handleDownloadCsv = async (endpoint: string, filename: string) => {
    try {
      setIsExporting(true);
      const token = typeof window !== "undefined" ? localStorage.getItem("fb_auth_token") : null;
      const res = await fetch(`${API_V1_URL}${endpoint}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to export CSV report");
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showFeedback("success", `Downloaded ${filename}`);
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to download CSV");
    } finally {
      setIsExporting(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalAgreement) return;
    try {
      setIsUpdating(true);
      const res = await api.post<any>("/commissions/payments", {
        agreementId: paymentModalAgreement._id,
        amount: Number(paymentForm.amount),
        paymentReference: paymentForm.paymentReference,
        paymentMethod: paymentForm.paymentMethod,
        payerName: paymentForm.payerName || user?.fullName || "Brand Representative",
        payerRole: paymentForm.payerRole,
        notes: paymentForm.notes,
      });
      if (res.success) {
        showFeedback("success", "Payment submitted for financial verification!");
        setPaymentModalAgreement(null);
        await loadData();
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to submit payment");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleOpenCreateAgreement = () => {
    const activeAgreementDealIds = new Set(
      agreements
        .filter((a) => !["CANCELLED", "TERMINATED"].includes(a.status))
        .map((a) => (typeof a.deal === "string" ? a.deal : a.deal?._id))
    );
    const eligibleDeal = pipelineDeals.find(
      (d) => !activeAgreementDealIds.has(d._id) && !["CLOSED_LOST", "lost_cancelled"].includes(d.stage)
    );
    setAgreementForm({
      dealId: eligibleDeal?._id || "",
      payer: "brand",
      splitBrandPercent: 50,
      splitInvestorPercent: 50,
      commissionType: "percentage",
      commissionRate: commissionConfig?.defaultCommissionRatePercent || 5,
      fixedAmount: 100000,
      calculationBasis: "deal_value",
      dueDate: "",
      termsAndConditions: "",
      notes: "",
      submitForApproval: true,
    });
    setCreateAgreementOpen(true);
  };

  const handleCreateAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsUpdating(true);
      const payload: any = {
        dealId: agreementForm.dealId,
        payer: agreementForm.payer,
        commissionType: agreementForm.commissionType,
        calculationBasis:
          agreementForm.commissionType === "fixed" ? "fixed" : agreementForm.calculationBasis,
        submitForApproval: agreementForm.submitForApproval,
        termsAndConditions: agreementForm.termsAndConditions || undefined,
        notes: agreementForm.notes || undefined,
        dueDate: agreementForm.dueDate || undefined,
      };
      if (agreementForm.payer === "split") {
        payload.splitAllocation = {
          brandPercent: Number(agreementForm.splitBrandPercent),
          investorPercent: Number(agreementForm.splitInvestorPercent),
        };
      }
      if (agreementForm.commissionType === "percentage") {
        payload.commissionRate = Number(agreementForm.commissionRate);
      } else {
        payload.fixedAmount = Number(agreementForm.fixedAmount);
      }
      const res = await api.post<any>("/commissions/agreements", payload);
      if (res.success) {
        showFeedback("success", res.message || "Commission agreement created.");
        setCreateAgreementOpen(false);
        await loadData();
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to create commission agreement");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleUpdateAgreementStatus = async (agreementId: string, status: string, notes?: string) => {
    try {
      setIsUpdating(true);
      const res = await api.patch<any>(`/commissions/agreements/${agreementId}/status`, {
        status,
        notes,
      });
      if (res.success) {
        showFeedback("success", res.message || `Agreement status updated to ${status}`);
        await loadData();
        if (agreementDetailModal?._id === agreementId) {
          await handleViewStatement(agreementId);
        }
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to update agreement status");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleVerifyPayment = async (paymentId: string, action: "VERIFY" | "REJECT", agreementId: string) => {
    try {
      setIsUpdating(true);
      const res = await api.patch<any>(`/commissions/payments/${paymentId}/verify`, {
        action,
        notes:
          action === "VERIFY"
            ? "Verified against bank reconciliation ledger"
            : "Rejected during reconciliation",
        rejectionReason: action === "REJECT" ? "Reference not found in bank statement" : undefined,
      });
      if (res.success) {
        showFeedback("success", res.message || `Payment ${action.toLowerCase()}ed.`);
        await loadData();
        await handleViewStatement(agreementId);
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to verify payment");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleRefundPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundModalPayment) return;
    try {
      setIsUpdating(true);
      const res = await api.post<any>(`/commissions/payments/${refundModalPayment._id}/refund`, {
        amount: Number(refundForm.amount),
        type: refundForm.type,
        reason: refundForm.reason,
      });
      if (res.success) {
        showFeedback("success", res.message || "Refund/reversal recorded.");
        const agId =
          typeof refundModalPayment.agreement === "string"
            ? refundModalPayment.agreement
            : agreementDetailModal?._id;
        setRefundModalPayment(null);
        await loadData();
        if (agId) await handleViewStatement(agId);
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to process refund/reversal");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleViewStatement = async (agreementId: string) => {
    try {
      setIsUpdating(true);
      const [stmtRes, detailRes, invRes] = await Promise.all([
        api.get<any>(`/commissions/agreements/${agreementId}/statement`),
        api.get<any>(`/commissions/agreements/${agreementId}`),
        api.get<any>("/payments/invoices").catch(() => ({ success: false, data: [] })),
      ]);
      if (stmtRes.success && stmtRes.data) {
        setStatementModal(stmtRes.data);
      }
      if (detailRes.success && detailRes.data) {
        setAgreementDetailModal(detailRes.data);
      }
      if (invRes?.success && Array.isArray(invRes.data)) {
        setAgreementInvoices(
          invRes.data.filter(
            (i: any) =>
              i.commissionAgreement === agreementId ||
              i.commissionAgreement?._id === agreementId
          )
        );
      } else {
        setAgreementInvoices([]);
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to load commission statement");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleIssueAgreementInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueInvoiceModalAgreement) return;
    try {
      setIsUpdating(true);
      const res = await api.post<any>(
        `/payments/commissions/agreements/${issueInvoiceModalAgreement._id}/invoices`,
        {
          milestoneTitle: issueInvoiceForm.milestoneTitle,
          amountINR: Number(issueInvoiceForm.amountINR),
          dueDate: issueInvoiceForm.dueDate || undefined,
          status: issueInvoiceForm.status,
          notes: issueInvoiceForm.notes || undefined,
        }
      );
      if (res.success) {
        showFeedback("success", res.message || "Invoice issued successfully.");
        const agId = issueInvoiceModalAgreement._id;
        setIssueInvoiceModalAgreement(null);
        await loadData();
        if (statementModal) await handleViewStatement(agId);
      } else {
        showFeedback("error", res.message || "Failed to issue invoice");
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to issue invoice");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleOnlineCommissionCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onlinePayModalAgreement || isUpdating) return;
    const gstRate = Number(commissionConfig?.defaultGstRatePercent ?? 18);
    const defaultTotalGstInclusive =
      onlinePayLinkedInvoice?.outstandingBalance ??
      Math.round((onlinePayModalAgreement.pendingCommission || 0) * (1 + gstRate / 100));
    const amt = Number(onlinePayAmount || defaultTotalGstInclusive || 0);
    if (!amt || amt <= 0) {
      setOnlinePayError("Enter a positive INR amount to pay online.");
      showFeedback("error", "Enter a positive INR amount to pay online.");
      return;
    }
    try {
      setOnlinePayError("");
      setIsUpdating(true);
      const result = await executeRazorpayCheckout({
        purpose: "commission",
        entityType: "CommissionAgreement",
        entityId: onlinePayModalAgreement._id,
        invoiceId: onlinePayLinkedInvoice?._id,
        customAmountINR: amt,
        metadata: onlinePayLinkedInvoice?._id ? undefined : { gstInclusive: true },
        title: `Dealbranzo Commission (${onlinePayModalAgreement.agreementNumber})`,
        description: `Brokerage settlement (${onlinePayModalAgreement.deal?.dealTitle || onlinePayModalAgreement.agreementNumber})`,
        prefill: {
          name: user?.fullName || "",
          email: user?.email || "",
          contact: user?.phone || "",
        },
      });
      if (result.success) {
        showFeedback("success", `Online payment of ${formatCurrency(amt)} verified via Razorpay.`);
        const agId = onlinePayModalAgreement._id;
        setOnlinePayModalAgreement(null);
        setOnlinePayLinkedInvoice(null);
        await loadData();
        if (statementModal) await handleViewStatement(agId);
      } else if (result.cancelled) {
        setOnlinePayError("Online commission checkout was cancelled. You can retry whenever ready.");
        showFeedback("error", "Online commission checkout was cancelled.");
      }
    } catch (err: any) {
      const msg = err?.message || "Online commission payment failed.";
      setOnlinePayError(msg);
      showFeedback("error", msg);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleTogglePreference = async (key: string, value: boolean) => {
    try {
      const updated = { ...notifPreferences, [key]: value };
      setNotifPreferences(updated);
      await api.put<any>("/notifications/preferences", { [key]: value });
      showFeedback("success", "Preferences saved.");
    } catch (err: any) {
      showFeedback("error", "Failed to update preference");
    }
  };

  useEffect(() => {
    if (!isLoading && !user) {
      router.push("/login");
      return;
    }
    if (!isLoading && user && !["broker", "admin", "super_admin"].includes(user.role)) {
      router.push("/dashboard");
      return;
    }
    if (!isLoading && user) {
      loadData();
    }
  }, [isLoading, user, router]);

  useEffect(() => {
    if (typeof window === "undefined" || loading || pipelineDeals.length === 0) return;
    const dealIdParam = new URLSearchParams(window.location.search).get("createCommissionDealId");
    if (!dealIdParam || handledDeepLinkDealId === dealIdParam) return;
    const matchedDeal = pipelineDeals.find((d) => d._id === dealIdParam);
    setHandledDeepLinkDealId(dealIdParam);
    if (matchedDeal) {
      setAgreementForm({
        dealId: matchedDeal._id,
        payer: "brand",
        splitBrandPercent: 50,
        splitInvestorPercent: 50,
        commissionType: "percentage",
        commissionRate: commissionConfig?.defaultCommissionRatePercent || 5,
        fixedAmount: 100000,
        calculationBasis: "deal_value",
        dueDate: "",
        termsAndConditions: "",
        notes: "",
        submitForApproval: true,
      });
      setCreateAgreementOpen(true);
    }
  }, [loading, pipelineDeals, handledDeepLinkDealId, commissionConfig]);

  // --- ACTIONS ---

  const handleAssignToMe = async (leadId: string) => {
    try {
      setIsUpdating(true);
      const res = await api.post<any>(`/crm/leads/${leadId}/assign`, {
        brokerId: user?.id || user?._id,
        note: `Self-assigned by ${user?.fullName || "Broker"}`,
      });
      if (res.success) {
        showFeedback("success", "Lead assigned to your desk.");
        await loadData();
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to assign lead");
    } finally {
      setIsUpdating(false);
    }
  };

  const isAdminUser = user?.role === "admin" || user?.role === "super_admin";

  const handleAssignBrokerForRecord = async (
    entityType: "lead" | "application",
    entityId: string,
    brokerId: string
  ) => {
    if (!brokerId) return;
    try {
      setIsUpdating(true);
      const res = await api.post<any>("/admin/assign-broker", {
        entityType,
        entityId,
        brokerId,
      });
      if (res.success) {
        showFeedback("success", res.message || "Broker assigned across workflow.");
        await loadData();
      } else {
        showFeedback("error", res.message || "Failed to assign broker");
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to assign broker");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleBrokerUpdateEnquiryStatus = async (appId: string, status: string) => {
    try {
      setIsUpdating(true);
      const res = await api.patch<any>(`/applications/${appId}/status`, {
        status,
        note: `Updated from Brokerage Desk to ${status.replace(/_/g, " ")}`,
      });
      if (res.success) {
        showFeedback("success", "Enquiry status updated.");
        await loadData();
      } else {
        showFeedback("error", res.message || "Failed to update enquiry status");
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to update enquiry status");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleOpenDealRoomFromBrokerage = async (introId: string) => {
    try {
      setIsUpdating(true);
      const res = await api.post<any>(`/introductions/${introId}/deal-room`, {});
      if (res.success && res.data?.dealRoom?._id) {
        showFeedback("success", "Deal Room ready.");
        await loadData();
      } else {
        showFeedback("error", res.message || "Unable to open Deal Room.");
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Unable to open Deal Room.");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleOpenQualifyModal = (lead: any) => {
    setQualifyModalLead(lead);
    setQualBudgetMin(lead.budgetMin || 5000000);
    setQualBudgetMax(lead.budgetMax || 10000000);
    setQualReadiness(lead.investmentReadiness || "ready_to_invest");
    setQualStatus(lead.qualificationStatus || "QUALIFIED");
    setQualNotes(lead.qualificationNotes || "");
    setQualTimeline(lead.investmentTimeline || "1_3_months");
    setQualExperience(lead.businessExperience || "");
  };

  const handleSaveQualification = async () => {
    if (!qualifyModalLead) return;
    try {
      setIsUpdating(true);
      const res = await api.post<any>(`/crm/leads/${qualifyModalLead._id}/qualify`, {
        budgetMin: Number(qualBudgetMin),
        budgetMax: Number(qualBudgetMax),
        investmentReadiness: qualReadiness,
        qualificationStatus: qualStatus,
        qualificationNotes: qualNotes,
        investmentTimeline: qualTimeline,
        businessExperience: qualExperience,
      });
      if (res.success) {
        showFeedback("success", `Lead qualified as ${qualStatus}`);
        setQualifyModalLead(null);
        await loadData();
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to qualify investor lead");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleOpenConvertModal = (lead: any) => {
    setConvertModalLead(lead);
    setConvDealTitle(`${lead.fullName} — Franchise Rollout`);
    setConvDealValue(lead.budgetMin || 5000000);
    setConvFranchiseFee(750000);
    setConvNotes(`Converted from qualified CRM Lead #${lead._id}`);
  };

  const handleExecuteConversion = async () => {
    if (!convertModalLead) return;
    try {
      setIsUpdating(true);
      const res = await api.post<any>(`/crm/leads/${convertModalLead._id}/convert-to-deal`, {
        dealTitle: convDealTitle,
        dealValue: Number(convDealValue),
        franchiseFee: Number(convFranchiseFee),
        notes: convNotes,
      });
      if (res.success) {
        showFeedback("success", "Lead successfully converted to pipeline deal!");
        setConvertModalLead(null);
        setActiveTab("pipeline");
        await loadData();
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to convert lead to deal");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleOpenStageModal = (deal: any, newStage: string) => {
    setStageModalDeal(deal);
    setTargetStage(newStage);
    setStageChangeNote(`Progressing deal from ${deal.stage} to ${newStage}`);
  };

  const handleConfirmStageChange = async () => {
    if (!stageModalDeal || !targetStage) return;
    try {
      setIsUpdating(true);
      const res = await api.patch<any>(`/crm/deals/${stageModalDeal._id}/stage`, {
        stage: targetStage,
        stageChangeNote: stageChangeNote,
      });
      if (res.success) {
        showFeedback("success", `Deal moved to stage: ${targetStage}`);
        setStageModalDeal(null);
        await loadData();
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to update deal stage");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleScheduleMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsUpdating(true);
      const res = await api.post<any>("/crm/meetings", {
        title: newMeetingTitle,
        meetingType: newMeetingType,
        participantIds: [user?.id || user?._id],
        scheduledStartTime: newMeetingStartTime,
        scheduledEndTime: newMeetingEndTime,
        relatedLead: newMeetingLeadId || undefined,
        agenda: newMeetingAgenda,
      });
      if (res.success) {
        showFeedback("success", "Investor-Brand meeting scheduled successfully!");
        setMeetingModalOpen(false);
        setNewMeetingTitle("");
        setNewMeetingAgenda("");
        await loadData();
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to schedule meeting");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleCompleteMeeting = async (meetingId: string, expectedVersion?: number) => {
    try {
      const res = await api.patch<any>(`/crm/meetings/${meetingId}/status`, {
        expectedVersion: expectedVersion || 1,
        status: "completed",
        notes: "Meeting completed successfully with parties aligned.",
      });
      if (res.success) {
        showFeedback("success", "Meeting marked as completed.");
        await loadData();
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to update meeting status");
    }
  };

  // Filtered Leads
  const filteredLeads = leads.filter((l) => {
    const q = searchLead.toLowerCase();
    const matchesSearch =
      !q ||
      l.fullName?.toLowerCase().includes(q) ||
      l.email?.toLowerCase().includes(q) ||
      l.company?.toLowerCase().includes(q) ||
      l.preferredCity?.toLowerCase().includes(q);
    const matchesType = leadTypeFilter === "ALL" || l.leadType === leadTypeFilter;
    const matchesQual = qualificationFilter === "ALL" || l.qualificationStatus === qualificationFilter;
    const matchesInd =
      industryFilter === "ALL" ||
      l.preferredIndustry?.toLowerCase().includes(industryFilter.toLowerCase()) ||
      l.targetIndustry?.toLowerCase().includes(industryFilter.toLowerCase());

    return matchesSearch && matchesType && matchesQual && matchesInd;
  });

  return (
    <div className="bg-[#F8FAFC] min-h-screen py-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <EmailVerificationBanner />
        {/* Feedback Alert */}
        {feedback && (
          <div
            className={`p-4 rounded-2xl text-xs font-semibold flex items-center justify-between border shadow-sm transition-all ${
              feedback.type === "success"
                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                : "bg-rose-50 text-rose-800 border-rose-200"
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600" />
              )}
              <span>{feedback.text}</span>
            </div>
            <button onClick={() => setFeedback(null)} className="text-slate-400 hover:text-slate-600">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Executive Banner */}
        <div className="bg-[#14243A] text-white rounded-3xl p-8 border border-[#1C2A3E] shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#315EFB]/25 text-blue-200 border border-[#315EFB]/40 text-xs font-semibold">
              <Briefcase className="w-3.5 h-3.5" />
              Brokerage CRM &amp; Deal Execution Desk
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Investor Enquiries, Deal Pipeline &amp; Brokerage Desk
            </h1>
            <p className="text-xs sm:text-sm text-slate-200 max-w-2xl">
              Unified institutional CRM for franchise leads, broker assignment, multi-stage transaction progression, task reminders, and scheduled diligence calls.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => setMeetingModalOpen(true)}
              className="bg-blue-600 hover:bg-blue-500 text-white font-bold py-2.5 px-4 text-xs rounded-xl shadow-md transition-all flex items-center gap-1.5"
            >
              <Calendar className="w-3.5 h-3.5" /> Schedule Diligence Meeting
            </button>
            <button
              onClick={loadData}
              className="bg-slate-800 hover:bg-slate-700 text-slate-200 p-2.5 rounded-xl border border-slate-700 transition-colors"
              title="Refresh CRM Data"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 8 Core Milestone 5 CRM Metrics Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Total Leads</span>
            <div className="text-xl font-extrabold text-[#14243A]">{metrics?.totalLeads ?? leads.length}</div>
            <span className="text-[10px] text-blue-600 font-semibold">All Inbounds</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">New Enquiries</span>
            <div className="text-xl font-extrabold text-blue-600">
              {metrics?.newEnquiries ?? enquiries.filter((e) => e.status === "NEW").length}
            </div>
            <span className="text-[10px] text-slate-500">Unprocessed</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Qualified</span>
            <div className="text-xl font-extrabold text-indigo-600">
              {metrics?.qualifiedInvestors ?? leads.filter((l) => l.qualificationStatus === "QUALIFIED").length}
            </div>
            <span className="text-[10px] text-indigo-600 font-semibold">Capital Ready</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Active Deals</span>
            <div className="text-xl font-extrabold text-amber-600">{metrics?.activeDeals ?? pipelineDeals.length}</div>
            <span className="text-[10px] text-amber-600 font-semibold">In Pipeline</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Meetings</span>
            <div className="text-xl font-extrabold text-purple-600">
              {metrics?.meetingsScheduled ?? meetings.length}
            </div>
            <span className="text-[10px] text-purple-600 font-semibold">Scheduled</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Deals Won</span>
            <div className="text-xl font-extrabold text-emerald-600">
              {metrics?.dealsWon ?? pipelineDeals.filter((d) => d.stage === "CLOSED_WON").length}
            </div>
            <span className="text-[10px] text-emerald-600 font-semibold">Closed</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Deals Lost</span>
            <div className="text-xl font-extrabold text-rose-600">
              {metrics?.dealsLost ?? pipelineDeals.filter((d) => d.stage === "CLOSED_LOST").length}
            </div>
            <span className="text-[10px] text-rose-500">Archived</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Overdue Tasks</span>
            <div className="text-xl font-extrabold text-rose-600">
              {metrics?.overdueFollowups ?? metrics?.overdueFollowUps ?? 0}
            </div>
            <span className="text-[10px] text-rose-500 font-semibold">Action Required</span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <DashboardTabs
          activeTab={activeTab}
          onChange={(id) => setActiveTab(id as any)}
          tabs={[
            { id: "leads", label: "Leads & Enquiries Desk", badge: leads.length + enquiries.length },
            { id: "pipeline", label: "10-Stage Deal Pipeline", badge: pipelineDeals.length },
            { id: "tasks", label: "Follow-Up Tasks", badge: tasks.length },
            { id: "meetings", label: "Scheduled Meetings", badge: meetings.length },
            { id: "analytics", label: "Operations & Analytics", badge: metrics?.brokerPerformance?.length || 0 },
            { id: "commissions", label: "Commission Agreements", badge: agreements.length },
            { id: "earnings", label: "My Earnings & Payouts" },
            {
              id: "reminders",
              label: "Reminders & Alerts",
              badge: (reminders?.upcomingFollowUps?.length || 0) + (reminders?.tasks?.length || 0),
              badgeTone: "amber",
            },
          ]}
        />

        {/* TAB 1: LEADS & ENQUIRIES DESK */}
        {activeTab === "leads" && (
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-sm">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-xl font-extrabold text-navy-900">Institutional Leads & Investor Enquiries</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Qualify candidate wealth profiles, assign brokers with full audit logs, log outreach activities, and spawn territory deals.
                </p>
              </div>

              {/* Search Bar */}
              <div className="relative w-full lg:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search lead name, email, city, company..."
                  value={searchLead}
                  onChange={(e) => setSearchLead(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Filter Bar */}
            <div className="flex flex-wrap items-center gap-3">
              {/* Type Filter */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-400">Type:</span>
                {["ALL", "franchise_investor", "brand_partnership", "brand_owner"].map((t) => (
                  <button
                    key={t}
                    onClick={() => setLeadTypeFilter(t)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                      leadTypeFilter === t
                        ? "bg-navy-900 text-white border-navy-900"
                        : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {t === "ALL" ? "All Types" : t.replace(/_/g, " ")}
                  </button>
                ))}
              </div>

              {/* Qualification Filter */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-400">Status:</span>
                {["ALL", "NEW", "CONTACTED", "QUALIFIED", "NOT_QUALIFIED"].map((q) => (
                  <button
                    key={q}
                    onClick={() => setQualificationFilter(q)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                      qualificationFilter === q
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            {/* Leads Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-400 uppercase font-bold text-[10px]">
                    <th className="pb-3">Candidate / Type</th>
                    <th className="pb-3">Target Industry & City</th>
                    <th className="pb-3">Investment Budget</th>
                    <th className="pb-3">Readiness & Qualification</th>
                    <th className="pb-3">Assigned Broker</th>
                    <th className="pb-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLeads.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No leads match current filter criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredLeads.map((lead) => (
                      <tr key={lead._id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-4">
                          <div className="font-bold text-navy-900">{lead.fullName}</div>
                          <div className="text-[11px] text-slate-500">{lead.email} | {lead.phone}</div>
                          <span className="text-[10px] font-mono uppercase bg-slate-100 px-1.5 py-0.5 rounded text-slate-600 mt-1 inline-block">
                            {lead.leadType?.replace(/_/g, " ")} &bull; {lead.source}
                          </span>
                        </td>

                        <td className="py-4">
                          <div className="font-semibold text-slate-800">
                            {lead.preferredIndustry || lead.targetIndustry || "General Franchising"}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {lead.preferredCity || "Any City"}, {lead.preferredState || "India"}
                          </div>
                        </td>

                        <td className="py-4">
                          <div className="font-bold text-navy-900">
                            {formatCurrency(lead.budgetMin || 5000000)} &ndash; {formatCurrency(lead.budgetMax || 10000000)}
                          </div>
                          {lead.liquidCapital && (
                            <div className="text-[10px] text-slate-400">
                              Liquid: {formatCurrency(lead.liquidCapital)}
                            </div>
                          )}
                        </td>

                        <td className="py-4 space-y-1">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              lead.qualificationStatus === "QUALIFIED"
                                ? "bg-emerald-100 text-emerald-800"
                                : lead.qualificationStatus === "NOT_QUALIFIED"
                                ? "bg-rose-100 text-rose-800"
                                : lead.qualificationStatus === "CONTACTED"
                                ? "bg-blue-100 text-blue-800"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {lead.qualificationStatus || "NEW"}
                          </span>
                          <div className="text-[10px] text-slate-500 capitalize">
                            Readiness: {lead.investmentReadiness?.replace(/_/g, " ") || "exploring"}
                          </div>
                        </td>

                        <td className="py-4">
                          {lead.assignedBroker ? (
                            <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                              <UserCheck className="w-3.5 h-3.5 text-blue-600" />
                              <span>{lead.assignedBroker.fullName || lead.assignedBroker.email}</span>
                            </div>
                          ) : lead.convertedToDeal || lead.status === "CONVERTED" ? (
                            <span className="text-[11px] text-slate-600 font-semibold bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200">
                              Broker Locked (Converted)
                            </span>
                          ) : isAdminUser ? (
                            <select
                              defaultValue=""
                              onChange={(e) => {
                                if (e.target.value) handleAssignBrokerForRecord("lead", lead._id, e.target.value);
                              }}
                              className="text-[11px] border border-slate-200 rounded-lg px-2 py-1 bg-white font-semibold"
                            >
                              <option value="">Assign Active Broker...</option>
                              {activeBrokers.map((b) => (
                                <option key={b._id} value={b._id}>
                                  {b.fullName}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[11px] text-amber-700 font-semibold bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200">
                              Unassigned (Pending Admin)
                            </span>
                          )}
                        </td>

                        <td className="py-4 text-right space-x-2">
                          <button
                            onClick={() => handleOpenQualifyModal(lead)}
                            className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold px-2.5 py-1.5 rounded-lg text-xs transition-colors"
                          >
                            Qualify
                          </button>
                          {lead.convertedToDeal ? (
                            <span className="text-[11px] text-emerald-600 font-bold px-2 py-1 bg-emerald-50 rounded-lg">
                              Converted ✓
                            </span>
                          ) : (
                            <button
                              onClick={() => handleOpenConvertModal(lead)}
                              className="bg-navy-900 hover:bg-navy-800 text-white font-bold px-3 py-1.5 rounded-lg text-xs shadow-sm transition-all"
                            >
                              Convert to Deal &rarr;
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Assigned Marketplace Applications & Linked Workflow Queue */}
            <div className="pt-6 border-t border-slate-100 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-base font-extrabold text-navy-900">
                    Assigned Investor Enquiries ({enquiries.length})
                  </h4>
                  <p className="text-xs text-slate-500">
                    Marketplace franchise applications synchronized with CRM Leads, Introductions, Deals, and Deal Rooms.
                  </p>
                </div>
              </div>

              {enquiries.length === 0 ? (
                <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500">
                  No franchise enquiries are currently assigned to your desk.
                </div>
              ) : (
                <div className="space-y-3">
                  {enquiries
                    .filter((app) => {
                      const q = searchLead.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        app.referenceNumber?.toLowerCase().includes(q) ||
                        app.franchise?.brandName?.toLowerCase().includes(q) ||
                        app.proposedLocationCity?.toLowerCase().includes(q) ||
                        app.investorUser?.fullName?.toLowerCase().includes(q)
                      );
                    })
                    .map((app) => {
                      const introSummary = app.introductionSummary;
                      const roomSummary = app.dealRoomSummary;
                      const dealSummary = app.dealSummary;

                      return (
                        <div
                          key={app._id}
                          className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200">
                                  {app.referenceNumber}
                                </span>
                                <span className="font-bold text-navy-900 text-sm">
                                  {app.franchise?.brandName || app.brandName || "Franchise"}
                                </span>
                                {app.unifiedStatus && (
                                  <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[11px]">
                                    {app.unifiedStatus}
                                  </span>
                                )}
                              </div>
                              <p className="text-slate-500 mt-1">
                                Candidate:{" "}
                                <strong className="text-slate-800">
                                  {app.investorUser?.isMasked
                                    ? app.investorUser?.anonymizedId || "Masked Pending Mutual Consent"
                                    : app.investorUser?.fullName || "Investor"}
                                </strong>{" "}
                                • City: <strong className="text-slate-700">{app.proposedLocationCity}</strong> • Budget:{" "}
                                <strong className="text-slate-700">{formatCurrency(app.investmentBudget || 0)}</strong>
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {introSummary && (
                                <span className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 font-semibold">
                                  Intro: {introSummary.status}
                                </span>
                              )}
                              {dealSummary && (
                                <span className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-blue-700 font-semibold">
                                  Deal: {dealSummary.stage}
                                </span>
                              )}
                              {roomSummary?._id && (
                                <Link
                                  href={`/deal-room/${roomSummary._id}`}
                                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold inline-flex items-center gap-1"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  Enter Deal Room
                                </Link>
                              )}
                              {app.dealRoomEligible && !roomSummary?._id && introSummary?._id && (
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() => handleOpenDealRoomFromBrokerage(introSummary._id)}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                                >
                                  Open Deal Room
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                            <div className="text-slate-600">
                              Broker:{" "}
                              <strong>{app.assignedBroker?.fullName || "Unassigned"}</strong>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {isAdminUser &&
                              !(
                                app.status === "deal_closed" ||
                                app.dealSummary?.stage === "CLOSED_WON" ||
                                app.dealSummary?.stage === "deal_closed" ||
                                app.dealRoomSummary?.stage === "deal_finalized"
                              ) ? (
                                <div className="flex items-center gap-1.5">
                                  <select
                                    value={selectedAppBroker[app._id] ?? app.assignedBroker?._id ?? ""}
                                    onChange={(e) =>
                                      setSelectedAppBroker((prev) => ({ ...prev, [app._id]: e.target.value }))
                                    }
                                    className="px-2 py-1 rounded-lg border border-slate-200 bg-white font-semibold"
                                  >
                                    <option value="">Select Broker...</option>
                                    {activeBrokers.map((b) => (
                                      <option key={b._id} value={b._id}>
                                        {b.fullName}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={isUpdating || !(selectedAppBroker[app._id] ?? app.assignedBroker?._id)}
                                    onClick={() =>
                                      handleAssignBrokerForRecord(
                                        "application",
                                        app._id,
                                        selectedAppBroker[app._id] ?? app.assignedBroker?._id
                                      )
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-bold disabled:opacity-50"
                                  >
                                    Assign
                                  </button>
                                </div>
                              ) : isAdminUser ? (
                                <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 font-semibold">
                                  Broker Locked (Finalized)
                                </span>
                              ) : null}

                              <select
                                value={app.status}
                                disabled={isUpdating}
                                onChange={(e) => handleBrokerUpdateEnquiryStatus(app._id, e.target.value)}
                                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white font-semibold"
                              >
                                <option value={app.status}>{app.status?.replace(/_/g, " ")}</option>
                                <option value="under_review">Under Review</option>
                                <option value="vetted_by_broker">Vetted by Broker</option>
                              </select>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: 10-STAGE DEAL PIPELINE KANBAN */}
        {activeTab === "pipeline" && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xl font-extrabold text-navy-900">Territory Deal Pipeline (10 Formal Stages)</h3>
                <p className="text-xs text-slate-500">
                  Track expansion contracts from initial discovery through FDD due diligence, negotiation, and closed won execution.
                </p>
              </div>
              <span className="text-xs font-bold text-slate-500 bg-white border border-slate-200 px-3 py-1.5 rounded-xl shadow-sm">
                Active Deals: {pipelineDeals.length}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 overflow-x-auto pb-4">
              {STAGES.map((col) => {
                const columnDeals = pipelineDeals.filter((d) => d.stage === col.key);
                return (
                  <div
                    key={col.key}
                    className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 min-w-[240px] shadow-sm flex flex-col"
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <span className="text-xs font-bold text-navy-900 truncate">{col.label}</span>
                      <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                        {columnDeals.length}
                      </span>
                    </div>

                    <div className="space-y-2.5 flex-1 min-h-[140px]">
                      {columnDeals.length === 0 ? (
                        <div className="text-center py-8 text-slate-300 text-xs italic">No deals in stage</div>
                      ) : (
                        columnDeals.map((deal) => (
                          <div
                            key={deal._id}
                            className={`p-3 rounded-xl border border-slate-200 shadow-sm space-y-2 border-l-4 ${col.color}`}
                          >
                            <div className="font-bold text-xs text-navy-900 leading-tight">{deal.dealTitle}</div>
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-bold text-emerald-700">
                                {formatCurrency(deal.dealValue || 5000000)}
                              </span>
                              <span className="text-slate-400 text-[10px]">
                                Fee: {formatCurrency(deal.franchiseFee || 500000)}
                              </span>
                            </div>

                            {/* Stage Mover Selector */}
                            <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                              <span className="text-[10px] text-slate-400">Move:</span>
                              <select
                                value={deal.stage}
                                onChange={(e) => handleOpenStageModal(deal, e.target.value)}
                                className="text-[10px] font-bold bg-slate-50 border border-slate-200 rounded-lg p-1 text-slate-700 focus:outline-none focus:border-blue-500"
                              >
                                {STAGES.map((s) => (
                                  <option key={s.key} value={s.key}>
                                    {s.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: FOLLOW-UP TASKS */}
        {activeTab === "tasks" && (
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-sm">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-xl font-extrabold text-navy-900">CRM Follow-Up & Diligence Tasks</h3>
                <p className="text-xs text-slate-500">
                  Track overdue milestones, territory inspections, FDD disclosures, and franchise agreement reviews.
                </p>
              </div>
              <span className="text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1.5 rounded-xl">
                {tasks.length} Total Registered
              </span>
            </div>

            <div className="space-y-3">
              {tasks.length === 0 ? (
                <div className="py-10 text-center text-slate-400 text-xs">No active tasks recorded.</div>
              ) : (
                tasks.map((task) => {
                  const isOverdue = new Date(task.dueDate) < new Date() && task.status !== "completed";
                  return (
                    <div
                      key={task._id}
                      className={`p-4 rounded-2xl border transition-all flex items-start justify-between gap-4 ${
                        task.status === "completed"
                          ? "bg-slate-50/60 border-slate-200 opacity-60"
                          : isOverdue
                          ? "bg-rose-50/30 border-rose-200"
                          : "bg-white border-slate-200 shadow-sm"
                      }`}
                    >
                      <div className="space-y-1 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-bold text-xs ${
                              task.status === "completed" ? "line-through text-slate-400" : "text-navy-900"
                            }`}
                          >
                            {task.title}
                          </span>
                          {isOverdue && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800">
                              OVERDUE
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                              task.priority === "urgent" || task.priority === "high"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {task.priority}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">{task.description}</p>
                        <div className="flex items-center gap-4 text-[10px] text-slate-400 pt-1">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" /> Due: {formatDate(task.dueDate)}
                          </span>
                          {task.relatedLead && <span>Lead: {task.relatedLead.fullName}</span>}
                          {task.relatedDeal && <span>Deal: {task.relatedDeal.dealTitle}</span>}
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="text-[11px] font-mono text-slate-500 uppercase">{task.status}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 4: SCHEDULED MEETINGS */}
        {activeTab === "meetings" && (
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-xl font-extrabold text-navy-900">Investor-Brand Diligence Meetings</h3>
                <p className="text-xs text-slate-500">
                  Tri-party videoconferences, site walk-throughs, and legal agreement alignment sessions.
                </p>
              </div>

              <button
                onClick={() => setMeetingModalOpen(true)}
                className="bg-blue-600 hover:bg-blue-500 text-white font-bold py-2.5 px-4 text-xs rounded-xl shadow-md transition-all flex items-center gap-1.5 self-start"
              >
                <Plus className="w-4 h-4" /> Schedule New Meeting
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {meetings.length === 0 ? (
                <div className="col-span-3 py-10 text-center text-slate-400 text-xs">
                  No scheduled meetings currently on the calendar.
                </div>
              ) : (
                meetings.map((m) => {
                  const statusMeta = getMeetingStatusMeta(m.status);
                  const safeJoinUrl = !isTerminalMeetingStatus(m.status)
                    ? sanitizeMeetingHttpsUrl(m.meetingUrl)
                    : null;
                  const canComplete = !isTerminalMeetingStatus(m.status);
                  return (
                    <div key={m._id} className="p-5 rounded-2xl border border-slate-200 bg-white shadow-sm space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-navy-900 line-clamp-1 block">{m.title}</span>
                          <span className="text-[10px] font-semibold text-slate-500">
                            {getMeetingTypeLabel(m.meetingType)}
                          </span>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>

                      <p className="text-xs text-slate-500 line-clamp-2">{m.agenda}</p>

                      <div className="text-[11px] text-slate-600 space-y-1 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                        <div className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span>
                            {formatMeetingIstDate(m.scheduledStartTime)} •{" "}
                            {formatMeetingIstTimeRange(m.scheduledStartTime, m.scheduledEndTime)}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Duration: {formatMeetingDuration(m.scheduledStartTime, m.scheduledEndTime)}
                        </div>
                        {safeJoinUrl && (
                          <div className="flex items-center gap-1.5 text-blue-600 truncate">
                            <Video className="w-3.5 h-3.5 shrink-0" />
                            <a href={safeJoinUrl} target="_blank" rel="noopener noreferrer" className="underline">
                              Join Meeting
                            </a>
                          </div>
                        )}
                      </div>

                      {canComplete && (
                        <button
                          onClick={() => handleCompleteMeeting(m._id, m.meetingVersion)}
                          className="w-full text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 py-1.5 rounded-lg border border-emerald-200 transition-colors"
                        >
                          Mark as Completed ✓
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 5: BUSINESS OPERATIONS ANALYTICS & CSV REPORTING */}
        {activeTab === "analytics" && (
          <div className="space-y-6 animate-fade-in">
            <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <h3 className="text-xl font-extrabold text-navy-900">Operations & Financial Analytics</h3>
                  <p className="text-xs text-slate-500">
                    Live database-backed conversion metrics, deal volume closed, and brokerage revenue performance.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => handleDownloadCsv("/reports/deals/csv", `dealbranzo_deals_${Date.now()}.csv`)}
                    disabled={isExporting}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition-all disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5 text-blue-400" />
                    <span>{isExporting ? "Exporting..." : "Export Deals CSV"}</span>
                  </button>
                  <button
                    onClick={() => handleDownloadCsv("/reports/commissions/csv", `dealbranzo_commissions_${Date.now()}.csv`)}
                    disabled={isExporting}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl transition-all disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-200" />
                    <span>{isExporting ? "Exporting..." : "Export Commission CSV"}</span>
                  </button>
                </div>
              </div>

              {/* 5 Core Operations KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Conversion Rate</span>
                  <div className="text-2xl font-black text-indigo-700">
                    {analyticsOverview?.summary?.conversionRate ?? 0}%
                  </div>
                  <span className="text-[10px] text-indigo-600 font-semibold">Won vs Closed</span>
                </div>
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Avg Deal Size</span>
                  <div className="text-2xl font-black text-navy-900">
                    {formatCurrency(analyticsOverview?.summary?.averageDealValue || 0)}
                  </div>
                  <span className="text-[10px] text-slate-500">Per Mandate</span>
                </div>
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Total Deal Volume</span>
                  <div className="text-2xl font-black text-blue-600">
                    {formatCurrency(analyticsOverview?.summary?.totalDealValue || 0)}
                  </div>
                  <span className="text-[10px] text-blue-600 font-semibold">Pipeline Gross Value</span>
                </div>
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Expected vs Earned</span>
                  <div className="text-2xl font-black text-amber-600">
                    {formatCurrency(analyticsOverview?.summary?.earnedCommission || 0)}
                  </div>
                  <span className="text-[10px] text-amber-700 font-semibold">
                    Expected: {formatCurrency(analyticsOverview?.summary?.expectedCommission || 0)}
                  </span>
                </div>
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Net Verified Revenue</span>
                  <div className="text-2xl font-black text-emerald-600">
                    {formatCurrency(analyticsOverview?.summary?.receivedRevenue || 0)}
                  </div>
                  <span className="text-[10px] text-emerald-600 font-semibold">
                    Outstanding: {formatCurrency(analyticsOverview?.summary?.outstandingCommission || 0)}
                  </span>
                </div>
              </div>

              {/* Monthly Trend & Industry Breakdown */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-slate-50/50 p-5 rounded-2xl border border-slate-200 space-y-3">
                  <h4 className="text-xs font-extrabold text-navy-900 uppercase tracking-wider">
                    Monthly Performance Trends
                  </h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-400 font-bold text-[10px] uppercase">
                          <th className="pb-2">Month</th>
                          <th className="pb-2">Deals Closed</th>
                          <th className="pb-2">Volume</th>
                          <th className="pb-2 text-right">Commission</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(analyticsOverview?.monthlyPerformance || []).length === 0 ? (
                          <tr><td colSpan={4} className="py-4 text-center text-slate-400">No monthly records yet.</td></tr>
                        ) : (
                          (analyticsOverview?.monthlyPerformance || []).map((m: any) => (
                            <tr key={m.month} className="hover:bg-slate-100/50">
                              <td className="py-2.5 font-bold text-slate-700">{m.month}</td>
                              <td className="py-2.5 text-slate-600">{m.dealsCount}</td>
                              <td className="py-2.5 font-medium text-navy-900">{formatCurrency(m.volume || 0)}</td>
                              <td className="py-2.5 font-bold text-emerald-700 text-right">{formatCurrency(m.revenue || 0)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-slate-50/50 p-5 rounded-2xl border border-slate-200 space-y-3">
                  <h4 className="text-xs font-extrabold text-navy-900 uppercase tracking-wider">
                    Industry Sector Distribution
                  </h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-400 font-bold text-[10px] uppercase">
                          <th className="pb-2">Industry</th>
                          <th className="pb-2">Deals</th>
                          <th className="pb-2">Gross Value</th>
                          <th className="pb-2 text-right">Won</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(analyticsOverview?.industryPerformance || []).length === 0 ? (
                          <tr><td colSpan={4} className="py-4 text-center text-slate-400">No sector records yet.</td></tr>
                        ) : (
                          (analyticsOverview?.industryPerformance || []).map((ind: any) => (
                            <tr key={ind.industry} className="hover:bg-slate-100/50">
                              <td className="py-2.5 font-bold text-navy-900">{ind.industry}</td>
                              <td className="py-2.5 text-slate-600">{ind.dealCount}</td>
                              <td className="py-2.5 font-medium text-navy-900">{formatCurrency(ind.totalValue || 0)}</td>
                              <td className="py-2.5 font-bold text-emerald-700 text-right">{ind.dealsWon}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Broker Leaderboard */}
              <div className="pt-2">
                <h4 className="text-xs font-extrabold text-navy-900 uppercase tracking-wider mb-3">
                  Advisor Performance Leaderboard
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-400 uppercase font-bold text-[10px]">
                        <th className="pb-3">Advisor / Broker</th>
                        <th className="pb-3">Assigned Leads</th>
                        <th className="pb-3">Qualified Leads</th>
                        <th className="pb-3">Active Pipeline</th>
                        <th className="pb-3">Deals Won</th>
                        <th className="pb-3">Volume Closed</th>
                        <th className="pb-3 text-right">Commission Earned</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(analyticsOverview?.brokerPerformance || metrics?.brokerPerformance || []).length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400">
                            No broker performance records available.
                          </td>
                        </tr>
                      ) : (
                        (analyticsOverview?.brokerPerformance || metrics?.brokerPerformance || []).map((bp: any) => (
                          <tr key={bp.brokerId} className="hover:bg-slate-50 transition-colors">
                            <td className="py-4">
                              <div className="font-bold text-navy-900">{bp.brokerName || bp.name}</div>
                              <div className="text-[11px] text-slate-500">{bp.email}</div>
                            </td>
                            <td className="py-4 font-semibold text-slate-700">{bp.totalDeals ?? bp.assignedLeads ?? 0}</td>
                            <td className="py-4 font-bold text-indigo-700">{bp.qualifiedLeads ?? 0}</td>
                            <td className="py-4 font-semibold text-amber-700">{bp.activeDeals ?? 0}</td>
                            <td className="py-4 font-bold text-emerald-700">{bp.dealsWon ?? 0}</td>
                            <td className="py-4 font-bold text-navy-900">{formatCurrency(bp.totalVolume ?? bp.volumeWon ?? 0)}</td>
                            <td className="py-4 font-extrabold text-emerald-700 text-right">
                              {formatCurrency(bp.earnedCommission ?? bp.commissionEarned ?? 0)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: COMMISSION AGREEMENTS & REVENUE TRACKING */}
        {activeTab === "commissions" && (
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-sm animate-fade-in">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-xl font-extrabold text-navy-900">Commission Agreements & Financial Ledger</h3>
                <p className="text-xs text-slate-500">
                  Manage commission contracts, approval workflows, verified bank remittances, refunds, and financial statements.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs text-slate-500 font-medium">
                  {agreements.length} Total Agreement{agreements.length === 1 ? "" : "s"}
                </span>
                {(user?.role === "broker" || user?.role === "admin" || user?.role === "super_admin") && (
                  <button
                    onClick={handleOpenCreateAgreement}
                    className="bg-blue-600 hover:bg-blue-500 text-white font-bold px-4 py-2 rounded-xl text-xs shadow-sm transition-all flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Create Commission Agreement
                  </button>
                )}
              </div>
            </div>

            {/* Segregated Financial Summary Cards */}
            {(() => {
              const activeList = agreements.filter((a) => !["CANCELLED", "TERMINATED"].includes(a.status));
              const totalExpected = activeList.reduce((s, a) => s + (a.expectedCommission || 0), 0);
              const totalEarned = activeList.reduce((s, a) => s + (a.earnedCommission || 0), 0);
              const totalReceived = activeList.reduce((s, a) => s + (a.receivedRevenue || 0), 0);
              const totalRefunded = activeList.reduce((s, a) => s + (a.refundedAmount || 0), 0);
              const totalOutstanding = activeList.reduce((s, a) => s + (a.pendingCommission || 0), 0);
              return (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Expected Fee</span>
                    <div className="text-base font-extrabold text-navy-900 mt-0.5">{formatCurrency(totalExpected)}</div>
                  </div>
                  <div className="bg-indigo-50/70 p-3.5 rounded-2xl border border-indigo-200">
                    <span className="text-[10px] font-bold text-indigo-600 uppercase block">Earned Eligible</span>
                    <div className="text-base font-extrabold text-indigo-800 mt-0.5">{formatCurrency(totalEarned)}</div>
                  </div>
                  <div className="bg-emerald-50/70 p-3.5 rounded-2xl border border-emerald-200">
                    <span className="text-[10px] font-bold text-emerald-600 uppercase block">Net Received</span>
                    <div className="text-base font-extrabold text-emerald-800 mt-0.5">{formatCurrency(totalReceived)}</div>
                  </div>
                  <div className="bg-amber-50/70 p-3.5 rounded-2xl border border-amber-200">
                    <span className="text-[10px] font-bold text-amber-600 uppercase block">Outstanding</span>
                    <div className="text-base font-extrabold text-amber-800 mt-0.5">{formatCurrency(totalOutstanding)}</div>
                  </div>
                  <div className="bg-rose-50/70 p-3.5 rounded-2xl border border-rose-200">
                    <span className="text-[10px] font-bold text-rose-600 uppercase block">Refunded</span>
                    <div className="text-base font-extrabold text-rose-700 mt-0.5">{formatCurrency(totalRefunded)}</div>
                  </div>
                </div>
              );
            })()}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-400 uppercase font-bold text-[10px]">
                    <th className="pb-3">Agreement #</th>
                    <th className="pb-3">Deal Title</th>
                    <th className="pb-3">Payer & Basis</th>
                    <th className="pb-3">Expected</th>
                    <th className="pb-3">Earned</th>
                    <th className="pb-3">Net Received</th>
                    <th className="pb-3">Outstanding</th>
                    <th className="pb-3">Status</th>
                    <th className="pb-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {agreements.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-400">
                        No commission agreements recorded for your assigned deals yet.
                      </td>
                    </tr>
                  ) : (
                    agreements.map((a: any) => {
                      const isAdmin = user?.role === "admin" || user?.role === "super_admin";
                      const canCollect = ["APPROVED", "ACTIVE"].includes(a.status) && (a.pendingCommission || 0) > 0;
                      return (
                        <tr key={a._id} className="hover:bg-slate-50 transition-colors">
                          <td className="py-4 font-mono font-bold text-navy-900">
                            {a.agreementNumber}
                            {a.dueDate && (
                              <span className="block text-[10px] text-slate-400 font-normal">
                                Due: {new Date(a.dueDate).toLocaleDateString()}
                              </span>
                            )}
                          </td>
                          <td className="py-4">
                            <div className="font-bold text-navy-900">{a.deal?.dealTitle || "Franchise Deal"}</div>
                            <div className="text-[11px] text-slate-500">Brand: {a.brand?.fullName || "Brand Owner"}</div>
                          </td>
                          <td className="py-4">
                            <span className="uppercase font-semibold text-[11px] text-slate-700 block">{a.payer}</span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              {a.commissionType === "percentage" ? `${a.commissionRate}%` : "Fixed"} ({a.calculationBasis})
                            </span>
                          </td>
                          <td className="py-4 font-bold text-navy-900">{formatCurrency(a.expectedCommission || 0)}</td>
                          <td className="py-4 font-bold text-indigo-700">{formatCurrency(a.earnedCommission || 0)}</td>
                          <td className="py-4 font-bold text-emerald-700">{formatCurrency(a.receivedRevenue || 0)}</td>
                          <td className="py-4 font-bold text-amber-700">{formatCurrency(a.pendingCommission || 0)}</td>
                          <td className="py-4">
                            <StatusBadge status={a.status} />
                          </td>
                          <td className="py-4 text-right space-x-1.5 whitespace-nowrap">
                            {a.status === "DRAFT" && (
                              <button
                                onClick={() => handleUpdateAgreementStatus(a._id, "PENDING_APPROVAL", "Submitted for financial admin approval")}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 transition-colors"
                              >
                                Submit
                              </button>
                            )}
                            {isAdmin && (a.status === "DRAFT" || a.status === "PENDING_APPROVAL") && (
                              <button
                                onClick={() => handleUpdateAgreementStatus(a._id, "APPROVED", "Approved by financial admin")}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
                              >
                                Approve
                              </button>
                            )}
                            {isAdmin && a.status === "APPROVED" && (
                              <button
                                onClick={() => handleUpdateAgreementStatus(a._id, "ACTIVE", "Activated for commission eligibility")}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition-colors"
                              >
                                Activate
                              </button>
                            )}
                            {canCollect && (user?.role === "broker" || isAdmin) && (
                              <>
                                <button
                                  onClick={() => {
                                    setIssueInvoiceModalAgreement(a);
                                    setIssueInvoiceForm({
                                      milestoneTitle: "Brokerage Success Fee Milestone",
                                      amountINR: a.pendingCommission || 0,
                                      dueDate: new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0],
                                      status: "issued",
                                      notes: `Invoice for ${a.agreementNumber}`,
                                    });
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-200 transition-colors"
                                >
                                  Issue Invoice
                                </button>
                                <button
                                  onClick={() => {
                                    setPaymentModalAgreement(a);
                                    setPaymentForm({
                                      amount: a.pendingCommission,
                                      paymentReference: "",
                                      paymentMethod: "RTGS",
                                      payerName: a.brand?.fullName || "",
                                      payerRole: a.payer === "investor" ? "investor" : "brand",
                                      notes: `Milestone settlement for ${a.agreementNumber}`,
                                    });
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition-colors"
                                >
                                  Submit UTR
                                </button>
                              </>
                            )}
                            {canCollect && (isAdmin || a.brand?._id === (user?.id || user?._id) || a.investor?._id === (user?.id || user?._id)) && (
                              <button
                                onClick={async () => {
                                  const ps = a.paymentSummary;
                                  const gstRate = Number(ps?.applicableGstRatePercent ?? commissionConfig?.defaultGstRatePercent ?? 0);
                                  const defaultTotal =
                                    ps?.actualCheckoutINR ??
                                    Math.round((a.pendingCommission || 0) * (1 + gstRate / 100));
                                  setOnlinePayError("");
                                  setOnlinePayLinkedInvoice(
                                    ps?.linkedInvoiceId
                                      ? { _id: ps.linkedInvoiceId, invoiceNumber: ps.linkedInvoiceNumber, outstandingBalance: ps.outstandingGrossINR, gstAmount: ps.gstAmountINR, totalAmount: ps.grossTotalINR }
                                      : null
                                  );
                                  setOnlinePayModalAgreement(a);
                                  setOnlinePayAmount(String(defaultTotal));
                                  try {
                                    const invRes = await api.get<any[]>(`/payments/invoices?commissionAgreementId=${a._id}`);
                                    if (invRes.success && Array.isArray(invRes.data)) {
                                      const openInv = invRes.data.find(
                                        (inv: any) =>
                                          inv.commissionAgreement === a._id &&
                                          !["cancelled", "void", "paid", "refunded"].includes(inv.status) &&
                                          (inv.outstandingBalance ?? inv.totalAmount ?? 0) > 0
                                      );
                                      if (openInv) {
                                        setOnlinePayLinkedInvoice(openInv);
                                        setOnlinePayAmount(
                                          String(openInv.outstandingBalance ?? openInv.totalAmount ?? defaultTotal)
                                        );
                                      }
                                    }
                                  } catch {}
                                }}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-600 text-white hover:bg-indigo-500 transition-colors"
                              >
                                Pay Online
                              </button>
                            )}
                            <button
                              onClick={() => handleViewStatement(a._id)}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 transition-colors"
                            >
                              Details & Statement
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 6B: MY EARNINGS & PAYOUTS */}
        {activeTab === "earnings" && (
          <BrokerEarningsSection onFeedback={(fb) => showFeedback(fb.type, fb.text)} />
        )}

        {/* TAB 7: OPERATIONAL REMINDERS & NOTIFICATION PREFERENCES */}
        {activeTab === "reminders" && (
          <div className="space-y-6 animate-fade-in">
            {/* Operational Reminders Overview */}
            <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-sm">
              <div className="pb-4 border-b border-slate-100">
                <h3 className="text-xl font-extrabold text-navy-900">Operational Reminders & Deadlines</h3>
                <p className="text-xs text-slate-500">
                  Aggregated time-sensitive actions across follow-ups, overdue tasks, discovery conferences, and outstanding payments.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {/* 1. Upcoming Follow-ups */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-navy-900 uppercase tracking-wider">Lead Follow-ups</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">
                      {reminders?.upcomingFollowUps?.length || 0}
                    </span>
                  </div>
                  <div className="space-y-2 max-h-48 overflow-y-auto text-xs">
                    {(reminders?.upcomingFollowUps || []).length === 0 ? (
                      <p className="text-slate-400 py-3 text-center">No scheduled follow-ups.</p>
                    ) : (
                      (reminders?.upcomingFollowUps || []).map((f: any) => (
                        <div key={f.leadId} className="bg-white p-2.5 rounded-xl border border-slate-200 space-y-1">
                          <div className="font-bold text-navy-900 flex justify-between">
                            <span>{f.leadName}</span>
                            {f.isOverdue && <span className="text-[10px] text-rose-600 font-bold">OVERDUE</span>}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Due: {new Date(f.followUpDate).toLocaleDateString()}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* 2. Tasks */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-navy-900 uppercase tracking-wider">Action Tasks</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                      {reminders?.tasks?.length || 0}
                    </span>
                  </div>
                  <div className="space-y-2 max-h-48 overflow-y-auto text-xs">
                    {(reminders?.tasks || []).length === 0 ? (
                      <p className="text-slate-400 py-3 text-center">No pending tasks.</p>
                    ) : (
                      (reminders?.tasks || []).map((t: any) => (
                        <div key={t.taskId} className="bg-white p-2.5 rounded-xl border border-slate-200 space-y-1">
                          <div className="font-bold text-navy-900 flex justify-between">
                            <span className="truncate pr-2">{t.title}</span>
                            {t.isOverdue && <span className="text-[10px] text-rose-600 font-bold shrink-0">OVERDUE</span>}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Due: {new Date(t.dueDate).toLocaleDateString()} • {t.priority}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* 3. Upcoming Meetings */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-navy-900 uppercase tracking-wider">Scheduled Conferences</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800">
                      {reminders?.meetings?.length || 0}
                    </span>
                  </div>
                  <div className="space-y-2 max-h-48 overflow-y-auto text-xs">
                    {(reminders?.meetings || []).length === 0 ? (
                      <p className="text-slate-400 py-3 text-center">No scheduled meetings.</p>
                    ) : (
                      (reminders?.meetings || []).map((m: any) => (
                        <div key={m.meetingId} className="bg-white p-2.5 rounded-xl border border-slate-200 space-y-1">
                          <div className="font-bold text-navy-900">{m.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {new Date(m.scheduledStartTime).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Notification Preferences Card */}
            <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-sm">
              <div className="pb-4 border-b border-slate-100 flex items-center gap-2">
                <Bell className="w-5 h-5 text-indigo-600" />
                <div>
                  <h3 className="text-xl font-extrabold text-navy-900">Notification Channels & Delivery Preferences</h3>
                  <p className="text-xs text-slate-500">
                    Control in-app alerts and notifications dispatched for deals, leads, meetings, documents, and payments.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                {[
                  { key: "inAppNotifications", label: "In-App Alerts", desc: "Notification drawer and banner badges" },
                  { key: "emailNotifications", label: "Email Notifications", desc: "Dispatched to registered mailbox" },
                  { key: "leadAlerts", label: "New Lead & Enquiry Alerts", desc: "Inbounds assigned to your desk" },
                  { key: "dealAlerts", label: "Deal Pipeline Changes", desc: "Stage advancements and conversions" },
                  { key: "commissionAlerts", label: "Commission & Payment Alerts", desc: "Due milestones and received bank remittances" },
                  { key: "meetingReminders", label: "Meeting Reminders", desc: "Calendar invites & conference links" },
                  { key: "documentAlerts", label: "Document Uploads", desc: "Deal room document submissions" },
                  { key: "diligenceAlerts", label: "Due Diligence Updates", desc: "Review approvals and clarification tickets" },
                ].map((item) => {
                  const isChecked = notifPreferences ? !!notifPreferences[item.key] : true;
                  return (
                    <label
                      key={item.key}
                      className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => handleTogglePreference(item.key, e.target.checked)}
                        className="mt-0.5 rounded text-blue-600 focus:ring-blue-500"
                      />
                      <div>
                        <div className="font-bold text-navy-900">{item.label}</div>
                        <div className="text-[11px] text-slate-500">{item.desc}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* MODAL 1: QUALIFY INVESTOR LEAD */}
      {qualifyModalLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-lg shadow-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 block">
                  Investor Qualification Desk
                </span>
                <h3 className="text-lg font-extrabold text-navy-900 mt-1">{qualifyModalLead.fullName}</h3>
                <p className="text-xs text-slate-500">{qualifyModalLead.company || "Independent Investor"}</p>
              </div>
              <button onClick={() => setQualifyModalLead(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Budget Min (INR)</label>
                  <input
                    type="number"
                    value={qualBudgetMin}
                    onChange={(e) => setQualBudgetMin(Number(e.target.value))}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Budget Max (INR)</label>
                  <input
                    type="number"
                    value={qualBudgetMax}
                    onChange={(e) => setQualBudgetMax(Number(e.target.value))}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Readiness Level</label>
                  <select
                    value={qualReadiness}
                    onChange={(e) => setQualReadiness(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  >
                    <option value="ready_to_invest">Ready to Invest</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                    <option value="exploring">Exploring</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Qualification Status</label>
                  <select
                    value={qualStatus}
                    onChange={(e) => setQualStatus(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500 font-bold"
                  >
                    <option value="QUALIFIED">QUALIFIED</option>
                    <option value="CONTACTED">CONTACTED</option>
                    <option value="NEW">NEW</option>
                    <option value="NOT_QUALIFIED">NOT_QUALIFIED</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Business & Franchise Experience</label>
                <input
                  type="text"
                  value={qualExperience}
                  onChange={(e) => setQualExperience(e.target.value)}
                  placeholder="e.g., 8 years QSR multi-unit operator"
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Confidential Qualification Notes</label>
                <textarea
                  rows={3}
                  value={qualNotes}
                  onChange={(e) => setQualNotes(e.target.value)}
                  placeholder="Record verified liquid proof, net worth, territory fit..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500 font-mono text-slate-800"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                onClick={() => setQualifyModalLead(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveQualification}
                disabled={isUpdating}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold px-5 py-2 rounded-xl text-xs shadow-sm transition-all disabled:opacity-50"
              >
                {isUpdating ? "Saving..." : "Save Qualification"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: CONVERT LEAD TO ACTIVE DEAL */}
      {convertModalLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-lg shadow-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 block">
                  Lead Conversion Pipeline
                </span>
                <h3 className="text-lg font-extrabold text-navy-900 mt-1">Convert Lead to Live Deal</h3>
                <p className="text-xs text-slate-500">Candidate: {convertModalLead.fullName}</p>
              </div>
              <button onClick={() => setConvertModalLead(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Deal Title</label>
                <input
                  type="text"
                  value={convDealTitle}
                  onChange={(e) => setConvDealTitle(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Total Deal Value (INR)</label>
                  <input
                    type="number"
                    value={convDealValue}
                    onChange={(e) => setConvDealValue(Number(e.target.value))}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Franchise Fee (INR)</label>
                  <input
                    type="number"
                    value={convFranchiseFee}
                    onChange={(e) => setConvFranchiseFee(Number(e.target.value))}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Broker Notes</label>
                <textarea
                  rows={2}
                  value={convNotes}
                  onChange={(e) => setConvNotes(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                onClick={() => setConvertModalLead(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                onClick={handleExecuteConversion}
                disabled={isUpdating}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-5 py-2 rounded-xl text-xs shadow-sm transition-all disabled:opacity-50"
              >
                {isUpdating ? "Converting..." : "Convert to Deal"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: STAGE PROGRESSION CONFIRMATION */}
      {stageModalDeal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-md shadow-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 block">
                  Stage Transition Audit
                </span>
                <h3 className="text-base font-extrabold text-navy-900 mt-1">{stageModalDeal.dealTitle}</h3>
              </div>
              <button onClick={() => setStageModalDeal(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-slate-500 font-medium">Previous: {stageModalDeal.stage}</span>
                <ArrowRight className="w-4 h-4 text-blue-600" />
                <span className="font-extrabold text-navy-900">New: {targetStage}</span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Reason / Diligence Note for Stage Change
                </label>
                <textarea
                  rows={3}
                  value={stageChangeNote}
                  onChange={(e) => setStageChangeNote(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                onClick={() => setStageModalDeal(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmStageChange}
                disabled={isUpdating}
                className="bg-blue-600 hover:bg-blue-500 text-white font-bold px-5 py-2 rounded-xl text-xs shadow-sm transition-all disabled:opacity-50"
              >
                {isUpdating ? "Updating..." : "Confirm Stage Move"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: SCHEDULE MEETING */}
      {meetingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-md shadow-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-purple-600 block">
                  Calendar Scheduler
                </span>
                <h3 className="text-lg font-extrabold text-navy-900 mt-1">Schedule Diligence Meeting</h3>
              </div>
              <button onClick={() => setMeetingModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleScheduleMeeting} className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Meeting Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Discovery Conference: RoastCraft & Sunil Mehra"
                  value={newMeetingTitle}
                  onChange={(e) => setNewMeetingTitle(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Start Date & Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={newMeetingStartTime}
                    onChange={(e) => setNewMeetingStartTime(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">End Date & Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={newMeetingEndTime}
                    onChange={(e) => setNewMeetingEndTime(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Agenda & Meeting Goal</label>
                <textarea
                  rows={2}
                  required
                  placeholder="Review unit economics, territory availability, opening timeline..."
                  value={newMeetingAgenda}
                  onChange={(e) => setNewMeetingAgenda(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setMeetingModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating}
                  className="bg-purple-600 hover:bg-purple-500 text-white font-bold px-5 py-2 rounded-xl text-xs shadow-sm transition-all disabled:opacity-50"
                >
                  {isUpdating ? "Scheduling..." : "Schedule Conference"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: RECORD COMMISSION PAYMENT */}
      {paymentModalAgreement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-lg shadow-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 block">
                  Commission Revenue Settlement
                </span>
                <h3 className="text-lg font-extrabold text-navy-900 mt-1">
                  Record Verified Payment
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  Agreement #{paymentModalAgreement.agreementNumber} • Pending: {formatCurrency(paymentModalAgreement.pendingCommission)}
                </p>
              </div>
              <button
                onClick={() => setPaymentModalAgreement(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleRecordPayment} className="space-y-4 text-xs">
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-[11px] text-amber-800">
                <span className="font-bold">Duplicate Guard:</span> Each transaction requires a unique UTR or bank reference number. Duplicate references are automatically rejected with HTTP 409.
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Amount (INR) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={paymentForm.amount}
                    onChange={(e) => setPaymentForm({ ...paymentForm, amount: Number(e.target.value) })}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Payment Method *
                  </label>
                  <select
                    value={paymentForm.paymentMethod}
                    onChange={(e) => setPaymentForm({ ...paymentForm, paymentMethod: e.target.value })}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500 bg-white"
                  >
                    <option value="RTGS">RTGS</option>
                    <option value="NEFT">NEFT</option>
                    <option value="IMPS">IMPS</option>
                    <option value="UPI">UPI</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Unique Transaction Reference / UTR *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. UTR-HDFC-2026-998811"
                  value={paymentForm.paymentReference}
                  onChange={(e) => setPaymentForm({ ...paymentForm, paymentReference: e.target.value })}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs font-mono focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Payer Name
                  </label>
                  <input
                    type="text"
                    value={paymentForm.payerName}
                    onChange={(e) => setPaymentForm({ ...paymentForm, payerName: e.target.value })}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Payer Role
                  </label>
                  <select
                    value={paymentForm.payerRole}
                    onChange={(e) => setPaymentForm({ ...paymentForm, payerRole: e.target.value })}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500 bg-white"
                  >
                    <option value="brand">Brand</option>
                    <option value="investor">Investor</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Internal Notes
                </label>
                <textarea
                  rows={2}
                  value={paymentForm.notes}
                  onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })}
                  placeholder="Verified against company bank account statement..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setPaymentModalAgreement(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                  <button
                  type="submit"
                  disabled={isUpdating}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-5 py-2 rounded-xl text-xs shadow-sm transition-all disabled:opacity-50"
                >
                  {isUpdating ? "Submitting..." : "Submit UTR for Verification"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 6: COMMISSION DETAILS, STATEMENT, VERIFICATION & AUDIT TIMELINE */}
      {statementModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 block">
                  Official Financial Statement & Ledger Audit
                </span>
                <h3 className="text-lg font-extrabold text-navy-900 mt-1">
                  {statementModal.statementNumber}
                </h3>
                <p className="text-xs text-slate-500">
                  Deal: {statementModal.dealTitle} • Agreement #{statementModal.agreementNumber} • Status:{" "}
                  <span className="font-bold text-slate-700">{statementModal.financialSummary?.paymentStatus}</span>
                </p>
              </div>
              <button
                onClick={() => {
                  setStatementModal(null);
                  setAgreementDetailModal(null);
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Segregated Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200">
                <span className="text-[10px] font-bold text-slate-400 uppercase block">Expected</span>
                <div className="text-sm font-extrabold text-navy-900 mt-0.5">
                  {formatCurrency(statementModal.financialSummary?.expectedCommission || 0)}
                </div>
              </div>
              <div className="bg-indigo-50 p-3 rounded-2xl border border-indigo-200">
                <span className="text-[10px] font-bold text-indigo-600 uppercase block">Earned</span>
                <div className="text-sm font-extrabold text-indigo-800 mt-0.5">
                  {formatCurrency(statementModal.financialSummary?.earnedCommission || 0)}
                </div>
              </div>
              <div className="bg-emerald-50 p-3 rounded-2xl border border-emerald-200">
                <span className="text-[10px] font-bold text-emerald-600 uppercase block">Net Received</span>
                <div className="text-sm font-extrabold text-emerald-800 mt-0.5">
                  {formatCurrency(statementModal.financialSummary?.receivedRevenue || 0)}
                </div>
              </div>
              <div className="bg-amber-50 p-3 rounded-2xl border border-amber-200">
                <span className="text-[10px] font-bold text-amber-600 uppercase block">Outstanding</span>
                <div className="text-sm font-extrabold text-amber-800 mt-0.5">
                  {formatCurrency(statementModal.financialSummary?.pendingCommission || 0)}
                </div>
              </div>
              <div className="bg-rose-50 p-3 rounded-2xl border border-rose-200">
                <span className="text-[10px] font-bold text-rose-600 uppercase block">Refunded</span>
                <div className="text-sm font-extrabold text-rose-700 mt-0.5">
                  {formatCurrency(statementModal.financialSummary?.refundedAmount || 0)}
                </div>
              </div>
            </div>

            {/* Payments Ledger with Admin Verification / Refund Controls */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-navy-900 uppercase tracking-wider">Payment Submissions & Remittances Ledger</h4>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-400 uppercase font-bold text-[10px]">
                    <tr>
                      <th className="p-2.5">Reference / UTR</th>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5">Method</th>
                      <th className="p-2.5">Amount (INR)</th>
                      <th className="p-2.5">Status</th>
                      <th className="p-2.5 text-right">Admin Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(statementModal.payments || []).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-4 text-center text-slate-400">
                          No payment transactions submitted yet.
                        </td>
                      </tr>
                    ) : (
                      (statementModal.payments || []).map((p: any, idx: number) => {
                        const isAdmin = user?.role === "admin" || user?.role === "super_admin";
                        const canVerify =
                          isAdmin &&
                          p._id &&
                          ["INITIATED", "PENDING", "SUBMITTED_FOR_VERIFICATION"].includes(p.status);
                        const remainingRefundable = Math.max(0, (p.amount || 0) - (p.refundedAmount || 0));
                        const canRefund =
                          isAdmin &&
                          p._id &&
                          ["VERIFIED", "PARTIALLY_REFUNDED"].includes(p.status) &&
                          remainingRefundable > 0;
                        return (
                          <tr key={p._id || idx} className="hover:bg-slate-50">
                            <td className="p-2.5 font-mono text-[11px] font-bold text-slate-800">{p.paymentReference}</td>
                            <td className="p-2.5 text-slate-600">{new Date(p.paymentDate).toLocaleDateString()}</td>
                            <td className="p-2.5 text-slate-600 uppercase">{p.paymentMethod}</td>
                            <td className="p-2.5 font-bold text-emerald-700">
                              {formatCurrency(p.amount)}
                              {p.refundedAmount > 0 && (
                                <span className="block text-[10px] text-rose-600">
                                  Refunded: {formatCurrency(p.refundedAmount)}
                                </span>
                              )}
                            </td>
                            <td className="p-2.5">
                              <StatusBadge status={p.status} />
                            </td>
                            <td className="p-2.5 text-right space-x-1 whitespace-nowrap">
                              {canVerify && agreementDetailModal?._id && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() => handleVerifyPayment(p._id, "VERIFY", agreementDetailModal._id)}
                                    className="px-2 py-1 text-[10px] font-bold rounded bg-emerald-600 text-white hover:bg-emerald-500"
                                  >
                                    Verify
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isUpdating}
                                    onClick={() => handleVerifyPayment(p._id, "REJECT", agreementDetailModal._id)}
                                    className="px-2 py-1 text-[10px] font-bold rounded bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                              {canRefund && (
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() => {
                                    setRefundModalPayment({
                                      ...p,
                                      agreement: agreementDetailModal?._id,
                                      remainingRefundable,
                                    });
                                    setRefundForm({
                                      amount: remainingRefundable,
                                      type: "refund",
                                      reason: "",
                                    });
                                  }}
                                  className="px-2 py-1 text-[10px] font-bold rounded bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
                                >
                                  Refund / Reverse
                                </button>
                              )}
                              {["VERIFIED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status) && p._id && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadAuthorizedPdf(
                                      `/payments/commissions/payments/${p._id}/receipt/pdf`,
                                      `${p.paymentReference || p._id}-receipt.pdf`
                                    ).catch((err) => showFeedback("error", err.message))
                                  }
                                  className="px-2 py-1 text-[10px] font-bold rounded bg-slate-100 text-slate-800 border border-slate-200 hover:bg-slate-200"
                                >
                                  Receipt PDF
                                </button>
                              )}
                              {!canVerify && !canRefund && !["VERIFIED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status) && (
                                <span className="text-[10px] text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Issued Invoices & Credit Notes for Agreement */}
            {agreementInvoices.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-navy-900 uppercase tracking-wider">Issued Invoices &amp; Credit Notes</h4>
                <div className="space-y-2">
                  {agreementInvoices.map((inv: any) => (
                    <div
                      key={inv._id}
                      className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                    >
                      <div>
                        <span className="font-mono font-bold text-navy-900">{inv.invoiceNumber}</span>
                        <span className="text-slate-500 ml-2">{inv.billingMilestoneTitle || "Commission Invoice"}</span>
                        <span className="ml-2 text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-700">
                          {inv.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold">{formatCurrency(inv.totalAmount || 0)}</span>
                        <button
                          type="button"
                          onClick={() =>
                            downloadAuthorizedPdf(
                              `/payments/invoices/${inv._id}/pdf`,
                              `${inv.invoiceNumber}.pdf`
                            ).catch((err) => showFeedback("error", err.message))
                          }
                          className="px-2.5 py-1 rounded bg-white border border-slate-200 text-[11px] font-bold hover:bg-slate-100"
                        >
                          Download PDF
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Financial Approval & Audit Timeline */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-navy-900 uppercase tracking-wider">Financial Activity & Approval Timeline</h4>
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 max-h-48 overflow-y-auto space-y-2 text-xs">
                {(agreementDetailModal?.auditHistory || []).length === 0 &&
                (statementModal.approvalHistory || []).length === 0 ? (
                  <p className="text-slate-400 text-center py-2">No audit activity recorded yet.</p>
                ) : (
                  <>
                    {(agreementDetailModal?.auditHistory || []).map((log: any, idx: number) => (
                      <div key={`audit-${idx}`} className="flex items-start justify-between gap-2 bg-white p-2 rounded-lg border border-slate-100">
                        <div>
                          <span className="font-bold text-navy-900 block">{log.action?.replace(/_/g, " ")}</span>
                          <span className="text-[11px] text-slate-500">
                            By {log.actor?.fullName || log.actorEmail} ({log.actorRole})
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                    {(statementModal.approvalHistory || []).map((ah: any, idx: number) => (
                      <div key={`hist-${idx}`} className="flex items-start justify-between gap-2 bg-white p-2 rounded-lg border border-slate-100">
                        <div>
                          <span className="font-bold text-indigo-800 block">Status: {ah.status}</span>
                          <span className="text-[11px] text-slate-500">{ah.notes}</span>
                        </div>
                        <span className="text-[10px] text-slate-400 whitespace-nowrap">
                          {new Date(ah.actionAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100">
              {(user?.role === "admin" || user?.role === "super_admin") &&
              agreementDetailModal &&
              !["CANCELLED", "TERMINATED", "COMPLETED"].includes(agreementDetailModal.status) &&
              (agreementDetailModal.receivedRevenue || 0) === 0 ? (
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => handleUpdateAgreementStatus(agreementDetailModal._id, "CANCELLED", "Cancelled by Financial Admin")}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200"
                >
                  Cancel Agreement
                </button>
              ) : (
                <div />
              )}
              <button
                type="button"
                onClick={() => {
                  setStatementModal(null);
                  setAgreementDetailModal(null);
                }}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white transition-colors"
              >
                Close Statement
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Issue Commercial Commission Invoice */}
      {issueInvoiceModalAgreement && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleIssueAgreementInvoice}
            className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-7 max-w-md w-full space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-navy-900">Issue Commission Invoice</h3>
                <p className="text-xs text-slate-500 font-mono">{issueInvoiceModalAgreement.agreementNumber}</p>
              </div>
              <button
                type="button"
                onClick={() => setIssueInvoiceModalAgreement(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Milestone Title</label>
                <input
                  type="text"
                  required
                  value={issueInvoiceForm.milestoneTitle}
                  onChange={(e) => setIssueInvoiceForm({ ...issueInvoiceForm, milestoneTitle: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Total Amount (INR)</label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={issueInvoiceModalAgreement.pendingCommission || 100000000}
                    value={issueInvoiceForm.amountINR}
                    onChange={(e) =>
                      setIssueInvoiceForm({ ...issueInvoiceForm, amountINR: Number(e.target.value) })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Due Date</label>
                  <input
                    type="date"
                    value={issueInvoiceForm.dueDate}
                    onChange={(e) => setIssueInvoiceForm({ ...issueInvoiceForm, dueDate: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Invoice Status</label>
                <select
                  value={issueInvoiceForm.status}
                  onChange={(e) =>
                    setIssueInvoiceForm({ ...issueInvoiceForm, status: e.target.value as "draft" | "issued" })
                  }
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                >
                  <option value="issued">Issued (Payable)</option>
                  <option value="draft">Draft</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIssueInvoiceModalAgreement(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isUpdating}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white"
              >
                {isUpdating ? "Generating PDF..." : "Generate Invoice"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Pay Commission Online (Razorpay TEST Mode) */}
      {onlinePayModalAgreement && (() => {
        const ps = onlinePayModalAgreement.paymentSummary;
        const gstRate = Number(ps?.applicableGstRatePercent ?? commissionConfig?.defaultGstRatePercent ?? 0);
        const principalRemaining = Number(ps?.outstandingPrincipalINR ?? onlinePayModalAgreement.pendingCommission ?? 0);
        const gstAmount = onlinePayLinkedInvoice
          ? Number(onlinePayLinkedInvoice.gstAmount || 0)
          : Number(ps?.gstAmountINR ?? Math.round((principalRemaining * gstRate) / 100));
        const invoiceTotal = onlinePayLinkedInvoice
          ? Number(onlinePayLinkedInvoice.totalAmount || principalRemaining + gstAmount)
          : Number(ps?.grossTotalINR ?? principalRemaining + gstAmount);
        const previouslyReceived = Number(ps?.previouslyPaidINR ?? onlinePayModalAgreement.receivedRevenue ?? 0);
        const remainingPayable = onlinePayLinkedInvoice
          ? Number(onlinePayLinkedInvoice.outstandingBalance ?? invoiceTotal)
          : Number(ps?.outstandingGrossINR ?? principalRemaining + gstAmount);
        const checkoutAmt = Number(onlinePayAmount || remainingPayable || 0);
        return (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleOnlineCommissionCheckout}
            className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-7 max-w-md w-full space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-navy-900">Pay Commission via Razorpay</h3>
                <p className="text-xs text-slate-500 font-mono">
                  {onlinePayModalAgreement.agreementNumber}
                  {onlinePayLinkedInvoice ? ` • ${onlinePayLinkedInvoice.invoiceNumber}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOnlinePayModalAgreement(null);
                  setOnlinePayLinkedInvoice(null);
                  setOnlinePayError("");
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Commission Principal:</span>
                <strong className="text-slate-900">{formatCurrency(principalRemaining)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">GST ({gstRate}%):</span>
                <strong className="text-slate-900">{formatCurrency(gstAmount)}</strong>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1">
                <span className="text-slate-600 font-semibold">Invoice Total (GST-Inclusive):</span>
                <strong className="text-navy-900">{formatCurrency(invoiceTotal)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Previously Received:</span>
                <strong className="text-emerald-700">{formatCurrency(previouslyReceived)}</strong>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1">
                <span className="text-slate-700 font-bold">Remaining Payable:</span>
                <strong className="text-indigo-700">{formatCurrency(remainingPayable)}</strong>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Actual Razorpay Checkout Amount (INR, GST-Inclusive)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={remainingPayable || 100000000}
                  value={onlinePayAmount}
                  onChange={(e) => setOnlinePayAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-bold"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Razorpay will charge <strong>{formatCurrency(checkoutAmt)}</strong> (includes {gstRate}% GST; no double GST).
                </p>
              </div>
              {onlinePayError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-medium">
                  {onlinePayError}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setOnlinePayModalAgreement(null);
                  setOnlinePayLinkedInvoice(null);
                  setOnlinePayError("");
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isUpdating}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
              >
                {isUpdating ? "Opening Razorpay..." : `Proceed to Pay ${formatCurrency(checkoutAmt)}`}
              </button>
            </div>
          </form>
        </div>
        );
      })()}

      {/* MODAL 7: CREATE COMMISSION AGREEMENT */}
      {createAgreementOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-navy-900">Create Commission Agreement</h3>
                <p className="text-xs text-slate-500">
                  Configure percentage or fixed brokerage fees using platform default ({commissionConfig?.defaultCommissionRatePercent || 5}%).
                </p>
              </div>
              <button onClick={() => setCreateAgreementOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateAgreement} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Select Brokerage Deal *</label>
                <select
                  required
                  value={agreementForm.dealId}
                  onChange={(e) => setAgreementForm({ ...agreementForm, dealId: e.target.value })}
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-blue-500"
                >
                  <option value="">-- Choose a Deal --</option>
                  {pipelineDeals
                    .filter((d) => !["CLOSED_LOST", "lost_cancelled"].includes(d.stage))
                    .map((d) => (
                      <option key={d._id} value={d._id}>
                        {d.dealTitle} ({formatCurrency(d.dealValue || 0)} • {d.stage})
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Paying Party *</label>
                  <select
                    value={agreementForm.payer}
                    onChange={(e) => setAgreementForm({ ...agreementForm, payer: e.target.value as any })}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-blue-500"
                  >
                    <option value="brand">Brand / Franchisor</option>
                    <option value="investor">Investor</option>
                    <option value="split">Split Mandate</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Commission Type *</label>
                  <select
                    value={agreementForm.commissionType}
                    onChange={(e) =>
                      setAgreementForm({
                        ...agreementForm,
                        commissionType: e.target.value as "percentage" | "fixed",
                      })
                    }
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-blue-500"
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed INR Fee</option>
                  </select>
                </div>
              </div>

              {agreementForm.commissionType === "percentage" ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Rate (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max="100"
                      required
                      value={agreementForm.commissionRate}
                      onChange={(e) =>
                        setAgreementForm({ ...agreementForm, commissionRate: Number(e.target.value) })
                      }
                      className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Calculation Basis</label>
                    <select
                      value={agreementForm.calculationBasis}
                      onChange={(e) =>
                        setAgreementForm({ ...agreementForm, calculationBasis: e.target.value as any })
                      }
                      className="w-full p-2.5 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:border-blue-500"
                    >
                      <option value="deal_value">Total Deal Investment</option>
                      <option value="franchise_fee">Initial Franchise Fee</option>
                    </select>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Fixed Commission Fee (INR) *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={agreementForm.fixedAmount}
                    onChange={(e) =>
                      setAgreementForm({ ...agreementForm, fixedAmount: Number(e.target.value) })
                    }
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              {agreementForm.payer === "split" && (
                <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Brand Share (%) *</label>
                    <input
                      type="number"
                      min="1"
                      max="99"
                      value={agreementForm.splitBrandPercent}
                      onChange={(e) => {
                        const brandPct = Math.max(1, Math.min(99, Number(e.target.value) || 0));
                        setAgreementForm({
                          ...agreementForm,
                          splitBrandPercent: brandPct,
                          splitInvestorPercent: 100 - brandPct,
                        });
                      }}
                      className="w-full p-2 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">Investor Share (%) *</label>
                    <input
                      type="number"
                      min="1"
                      max="99"
                      value={agreementForm.splitInvestorPercent}
                      onChange={(e) => {
                        const invPct = Math.max(1, Math.min(99, Number(e.target.value) || 0));
                        setAgreementForm({
                          ...agreementForm,
                          splitInvestorPercent: invPct,
                          splitBrandPercent: 100 - invPct,
                        });
                      }}
                      className="w-full p-2 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Live Calculation Preview */}
              {(() => {
                const selectedDeal = pipelineDeals.find((d) => d._id === agreementForm.dealId);
                const rawBase =
                  agreementForm.calculationBasis === "franchise_fee"
                    ? selectedDeal?.franchiseFee
                    : selectedDeal?.dealValue;
                const hasRecordedBase = rawBase !== null && rawBase !== undefined;
                const base = hasRecordedBase ? Number(rawBase) : 0;
                const principalFee =
                  agreementForm.commissionType === "fixed"
                    ? agreementForm.fixedAmount || 0
                    : Math.round((base * (agreementForm.commissionRate || 0)) / 100);
                const gstRate = Number(commissionConfig?.defaultGstRatePercent ?? 18);
                const gstAmount = Math.round((principalFee * gstRate) / 100);
                const totalPayable = principalFee + gstAmount;
                return (
                  <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3.5 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-bold text-blue-900 block">Estimated Contract Commission</span>
                        <span className="text-[11px] text-blue-700">
                          Base Value: {hasRecordedBase ? formatCurrency(base) : "Not Recorded"}
                        </span>
                      </div>
                      <div className="text-lg font-extrabold text-blue-900">{formatCurrency(principalFee)}</div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-blue-200/70 text-[11px] text-blue-800">
                      <div>Principal: <strong>{formatCurrency(principalFee)}</strong></div>
                      <div>GST ({gstRate}%): <strong>{formatCurrency(gstAmount)}</strong></div>
                      <div>Total Payable: <strong>{formatCurrency(totalPayable)}</strong></div>
                    </div>
                    {agreementForm.payer === "split" && (
                      <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] text-blue-800">
                        <div>
                          Brand ({agreementForm.splitBrandPercent}%):{' '}
                          <strong>{formatCurrency(Math.round((totalPayable * agreementForm.splitBrandPercent) / 100))}</strong>
                        </div>
                        <div>
                          Investor ({agreementForm.splitInvestorPercent}%):{' '}
                          <strong>{formatCurrency(totalPayable - Math.round((totalPayable * agreementForm.splitBrandPercent) / 100))}</strong>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Target Due Date</label>
                  <input
                    type="date"
                    value={agreementForm.dueDate}
                    onChange={(e) => setAgreementForm({ ...agreementForm, dueDate: e.target.value })}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={agreementForm.submitForApproval}
                      onChange={(e) =>
                        setAgreementForm({ ...agreementForm, submitForApproval: e.target.checked })
                      }
                      className="rounded border-slate-300"
                    />
                    Submit for Admin Approval
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Terms & Conditions</label>
                <textarea
                  rows={2}
                  value={agreementForm.termsAndConditions}
                  onChange={(e) =>
                    setAgreementForm({ ...agreementForm, termsAndConditions: e.target.value })
                  }
                  placeholder="Standard franchise brokerage mandate payment terms..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCreateAgreementOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating || !agreementForm.dealId}
                  className="bg-blue-600 hover:bg-blue-500 text-white font-bold px-5 py-2 rounded-xl text-xs shadow-sm disabled:opacity-50"
                >
                  {isUpdating
                    ? "Creating..."
                    : agreementForm.submitForApproval
                    ? "Create & Submit for Approval"
                    : "Save Draft Agreement"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 8: REFUND OR REVERSE VERIFIED PAYMENT (ADMIN ONLY) */}
      {refundModalPayment && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-navy-900">Process Refund / Reversal</h3>
                <p className="text-xs text-slate-500">
                  Ref: {refundModalPayment.paymentReference} • Max: {formatCurrency(refundModalPayment.remainingRefundable)}
                </p>
              </div>
              <button onClick={() => setRefundModalPayment(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRefundPayment} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Action Type</label>
                  <select
                    value={refundForm.type}
                    onChange={(e) => setRefundForm({ ...refundForm, type: e.target.value as "refund" | "reversal" })}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs bg-white"
                  >
                    <option value="refund">Refund</option>
                    <option value="reversal">Bank Reversal</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Amount (INR) *</label>
                  <input
                    type="number"
                    min="1"
                    max={refundModalPayment.remainingRefundable}
                    required
                    value={refundForm.amount}
                    onChange={(e) => setRefundForm({ ...refundForm, amount: Number(e.target.value) })}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">Reason *</label>
                <textarea
                  rows={2}
                  required
                  value={refundForm.reason}
                  onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })}
                  placeholder="Provide official audit reason for refund/reversal..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRefundModalPayment(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating}
                  className="bg-rose-600 hover:bg-rose-500 text-white font-bold px-4 py-2 rounded-xl text-xs"
                >
                  {isUpdating ? "Processing..." : "Confirm Refund / Reversal"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
