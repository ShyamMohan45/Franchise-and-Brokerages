"use client";

import React, { useState, useEffect } from "react";
import { AdminBrokerPayoutsSection } from "@/components/AdminBrokerPayoutsSection";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  TrendingUp,
  Users,
  Building2,
  DollarSign,
  Briefcase,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Plus,
  AlertCircle,
  FileCheck2,
  Clock,
  Layers,
  Settings,
  ListOrdered,
  RefreshCw,
  ExternalLink,
  Mail,
  MessageSquare,
  Search,
  Send,
  Star,
  Eye,
} from "lucide-react";
import { usePipeline } from "@/providers/LiveProvider";
import { useAuth } from "@/providers/AuthProvider";
import { EmailVerificationBanner } from "@/components/auth/EmailVerificationBanner";
import { api, API_V1_URL } from "@/lib/api";
import { downloadAuthorizedPdf, formatRazorpayModeLabel } from "@/lib/razorpay";
import { formatCurrency, formatDate } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";
import { DashboardTabs } from "@/components/ui/DashboardTabs";

export default function AdminDashboardPage() {
  const { user, isLoading } = useAuth();

  const router = useRouter();

  const [activeTab, setActiveTab] = useState<
    "metrics" | "revenue" | "payouts" | "pipeline" | "applications" | "introductions" | "leads" | "businesses" | "franchises" | "enquiries" | "users" | "audit" | "settings"
  >("metrics");
  const [adminApplications, setAdminApplications] = useState<any[]>([]);
  const [applicationsMeta, setApplicationsMeta] = useState<{
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }>({ page: 1, limit: 15, total: 0, totalPages: 1 });
  const [appStatusFilter, setAppStatusFilter] = useState<string>("All");
  const [appAssignedFilter, setAppAssignedFilter] = useState<string>("all");
  const [appSearch, setAppSearch] = useState<string>("");
  const [appSearchApplied, setAppSearchApplied] = useState<string>("");
  const [appPage, setAppPage] = useState<number>(1);
  const [applicationsLoading, setApplicationsLoading] = useState<boolean>(false);
  const [activeBrokers, setActiveBrokers] = useState<any[]>([]);
  const [selectedAppBroker, setSelectedAppBroker] = useState<Record<string, string>>({});
  const [brokerAssignNote, setBrokerAssignNote] = useState<Record<string, string>>({});
  const [selectedIntroBroker, setSelectedIntroBroker] = useState<Record<string, string>>({});
  const [adminAppActionLoadingId, setAdminAppActionLoadingId] = useState<string | null>(null);
  const [franchisesList, setFranchisesList] = useState<any[]>([]);
  const [franchisesMeta, setFranchisesMeta] = useState<{
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    pendingCount: number;
  }>({ page: 1, limit: 10, total: 0, totalPages: 1, pendingCount: 0 });
  const [franchiseStatusFilter, setFranchiseStatusFilter] = useState<string>("All");
  const [franchiseSearch, setFranchiseSearch] = useState<string>("");
  const [franchiseSearchApplied, setFranchiseSearchApplied] = useState<string>("");
  const [franchisePage, setFranchisePage] = useState<number>(1);
  const [franchisesLoading, setFranchisesLoading] = useState<boolean>(false);
  const [franchiseReviewModal, setFranchiseReviewModal] = useState<{
    listing: any;
    mode: "APPROVE_ONLY" | "APPROVE_PUBLISH" | "PUBLISH_NOW" | "REQUEST_CORRECTIONS" | "REJECT";
  } | null>(null);
  const [franchiseReviewReason, setFranchiseReviewReason] = useState<string>("");
  const [franchiseReviewError, setFranchiseReviewError] = useState<string | null>(null);
  const [franchiseReviewSubmitting, setFranchiseReviewSubmitting] = useState<boolean>(false);
  const [metrics, setMetrics] = useState<any | null>(null);
  const [revenueMetrics, setRevenueMetrics] = useState<any | null>(null);
  const [deals, setDeals] = useState<any[]>([]);
  const [adminIntroductions, setAdminIntroductions] = useState<any[]>([]);
  const [mediationNotes, setMediationNotes] = useState<{ [id: string]: string }>({});
  const [leads, setLeads] = useState<any[]>([]);
  const [businesses, setBusinesses] = useState<any[]>([]);
  const [contactEnquiries, setContactEnquiries] = useState<any[]>([]);
  const [enquiryNotes, setEnquiryNotes] = useState<{ [id: string]: string }>({});
  const [enquiryFilter, setEnquiryFilter] = useState<string>("All");
  const [usersList, setUsersList] = useState<any[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState("All");
  const [userStatusFilter, setUserStatusFilter] = useState("All");
  const [isBrokerModalOpen, setIsBrokerModalOpen] = useState(false);
  const [brokerForm, setBrokerForm] = useState({
    fullName: "",
    email: "",
    phone: "",
    status: "active",
    setupMode: "invite" as "invite" | "password",
    password: "",
  });
  const [brokerFormError, setBrokerFormError] = useState<string | null>(null);
  const [brokerActionLoading, setBrokerActionLoading] = useState(false);
  const [brokerStatusTarget, setBrokerStatusTarget] = useState<{
    user: any;
    nextStatus: "active" | "suspended";
  } | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [settings, setSettings] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [revenueActionBusy, setRevenueActionBusy] = useState<
    "overdue" | "reconcile" | "commissions_csv" | "revenue_csv" | null
  >(null);

  // New Lead Modal state
  const [isLeadModalOpen, setIsLeadModalOpen] = useState(false);
  const [leadForm, setLeadForm] = useState({
    fullName: "",
    email: "",
    phone: "",
    company: "",
    leadType: "multi_unit_operator",
    priority: "high",
    budgetMin: 5000000,
    budgetMax: 15000000,
    internalNotes: "",
  });

  usePipeline(async () => {
    if (!user || !['admin','super_admin'].includes(user.role)) return;
    const [items, summary, revenue] = await Promise.all([
      api.get<any>('/admin/deals'), api.get<any>('/admin/dashboard'),
      activeTab === 'revenue' ? api.get<any>('/admin/revenue/dashboard') : null
    ]);
    if (revenue?.success && revenue.data) setRevenueMetrics(revenue.data);
    if (items.success && items.data) setDeals(Array.isArray(items.data) ? items.data : items.data.deals || []);
    if (summary.success && summary.data) setMetrics(summary.data);
  });


  useEffect(() => {
    if (!isLoading) {
      if (!user || (user.role !== "admin" && user.role !== "super_admin")) {
        router.push("/login");
        return;
      }
    }

    async function loadAdminData() {
      try {
        setLoading(true);
        const [metRes, dealRes, leadRes, bizRes, userRes, auditRes, setRes, introRes, revRes, enqRes, brokerRes] = await Promise.all([
          api.get<any>("/admin/dashboard"),
          api.get<any[]>("/admin/deals"),
          api.get<any[]>("/admin/leads"),
          api.get<any[]>("/admin/businesses"),
          api.get<any[]>("/admin/users", { limit: 100 }),
          api.get<any[]>("/admin/audit-logs"),
          api.get<any>("/admin/settings"),
          api.get<any[]>("/introductions/admin/all"),
          api.get<any>("/admin/revenue/dashboard"),
          api.get<any[]>("/admin/enquiries", { limit: 100 }),
          api.get<any[]>("/admin/brokers").catch(() => ({ success: false, data: [] })),
        ]);

        if (metRes.success && metRes.data) setMetrics(metRes.data);
        if (dealRes.success && dealRes.data) setDeals(dealRes.data);
        if (leadRes.success && leadRes.data) setLeads(leadRes.data);
        if (bizRes.success && bizRes.data) setBusinesses(bizRes.data);
        if (userRes.success && userRes.data) setUsersList(userRes.data);
        if (auditRes.success && auditRes.data) setAuditLogs(auditRes.data);
        if (setRes.success && setRes.data) setSettings(setRes.data);
        if (introRes.success && introRes.data) setAdminIntroductions(introRes.data);
        if (revRes.success && revRes.data) setRevenueMetrics(revRes.data);
        if (enqRes.success && enqRes.data) setContactEnquiries(enqRes.data);
        if (brokerRes?.success && Array.isArray(brokerRes.data)) setActiveBrokers(brokerRes.data);
      } catch (err) {
        console.error("Admin data load error:", err);
      } finally {
        setLoading(false);
      }
    }

    if (typeof window !== "undefined") {
      const urlTab = new URLSearchParams(window.location.search).get("tab");
      if (urlTab === "enquiries") setActiveTab("enquiries");
      if (urlTab === "franchises") setActiveTab("franchises");
    }

    if (user && (user.role === "admin" || user.role === "super_admin")) {
      loadAdminData();
    }
  }, [user, isLoading, router]);

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post("/admin/leads", leadForm);
      if (res.success && res.data) {
        setLeads([res.data, ...leads]);
        setIsLeadModalOpen(false);
        setLeadForm({
          fullName: "",
          email: "",
          phone: "",
          company: "",
          leadType: "multi_unit_operator",
          priority: "high",
          budgetMin: 5000000,
          budgetMax: 15000000,
          internalNotes: "",
        });
      }
    } catch (err: any) {
      alert(err.message || "Failed to create lead");
    }
  };

  const handleUpdateDealStage = async (dealId: string, newStage: string) => {
    try {
      const res = await api.patch(`/admin/deals/${dealId}`, {
        stage: newStage,
        stageChangeNote: `Admin moved deal to ${newStage.replace(/_/g, " ")}`,
      });
      if (res.success && res.data) {
        setDeals(deals.map((d) => (d._id === dealId ? res.data : d)));
      }
    } catch (err: any) {
      alert(err.message || "Failed to update deal stage");
    }
  };

  const handleUpdateBusinessStatus = async (bizId: string, status: string) => {
    try {
      const res = await api.patch(`/admin/businesses/${bizId}/status`, {
        status,
        adminReviewNotes: `Approved by ${user?.fullName}`,
      });
      if (res.success && res.data) {
        setBusinesses(businesses.map((b) => (b._id === bizId ? res.data : b)));
      }
    } catch (err: any) {
      alert(err.message || "Failed to update business status");
    }
  };

  const fetchAdminIntroductions = async () => {
    try {
      const res = await api.get<any[]>("/introductions/admin/all");
      if (res.success && res.data) {
        setAdminIntroductions(res.data);
      }
    } catch (err) {
      console.error("Failed to fetch admin intros", err);
    }
  };

  const handleMediateIntro = async (introId: string, notes?: string, isRec?: boolean) => {
    try {
      const res = await api.patch<any>(`/introductions/admin/${introId}/mediate`, {
        adminMediationNotes: notes || mediationNotes[introId],
        isRecommendedByAdmin: isRec,
      });
      if (res.success) {
        setFeedback({ type: "success", text: "Mediation notes recorded successfully." });
        fetchAdminIntroductions();
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to record mediation." });
    }
  };

  const handleAdminCreateDealRoom = async (introId: string) => {
    try {
      const res = await api.post<any>(`/introductions/${introId}/deal-room`, {});
      if (res.success && res.data?.dealRoom) {
        setFeedback({ type: "success", text: "Deal Room initialized by brokerage desk." });
        router.push(`/deal-room/${res.data.dealRoom._id}`);
      } else {
        setFeedback({ type: "error", text: res.message || "Failed to initialize Deal Room." });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to initialize Deal Room." });
    }
  };

  const fetchAdminApplications = async (
    page = appPage,
    status = appStatusFilter,
    assigned = appAssignedFilter,
    search = appSearchApplied
  ) => {
    try {
      setApplicationsLoading(true);
      const params = new URLSearchParams({
        page: String(page),
        limit: "15",
      });
      if (status && status !== "All") params.set("status", status);
      if (assigned && assigned !== "all") params.set("assigned", assigned);
      if (search.trim()) params.set("search", search.trim());

      const res = await api.get<any>(`/applications/admin/all?${params.toString()}`);
      if (res.success) {
        setAdminApplications(Array.isArray(res.data) ? res.data : []);
        if (res.meta) {
          setApplicationsMeta({
            page: res.meta.page ?? page,
            limit: res.meta.limit ?? 15,
            total: res.meta.total ?? 0,
            totalPages: Math.max(1, res.meta.totalPages ?? 1),
          });
        }
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to load applications pipeline." });
    } finally {
      setApplicationsLoading(false);
    }
  };

  useEffect(() => {
    if (user && (user.role === "admin" || user.role === "super_admin")) {
      fetchAdminApplications(appPage, appStatusFilter, appAssignedFilter, appSearchApplied);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, appPage, appStatusFilter, appAssignedFilter, appSearchApplied]);

  const handleAdminAssignBroker = async (
    entityType: "application" | "introduction",
    entityId: string,
    brokerId: string,
    note?: string
  ) => {
    if (!brokerId) {
      setFeedback({ type: "error", text: "Please select an active licensed broker first." });
      return;
    }
    try {
      setAdminAppActionLoadingId(entityId);
      const res = await api.post<any>("/admin/assign-broker", {
        entityType,
        entityId,
        brokerId,
        note: note?.trim() || undefined,
      });
      if (res.success) {
        setFeedback({ type: "success", text: res.message || "Broker assigned across linked workflow records." });
        await Promise.all([
          fetchAdminApplications(appPage, appStatusFilter, appAssignedFilter, appSearchApplied),
          fetchAdminIntroductions(),
          refreshAdminSummaryMetrics(),
        ]);
      } else {
        setFeedback({ type: "error", text: res.message || "Failed to assign broker." });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to assign broker." });
    } finally {
      setAdminAppActionLoadingId(null);
    }
  };

  const handleAdminRefund = async (txId: string) => {
    const reason = prompt("Enter reason for processing this customer refund:");
    if (!reason) return;
    try {
      const res = await api.post("/admin/revenue/refund", { transactionId: txId, reason });
      if (res.success) {
        setFeedback({ type: "success", text: "Refund recorded and processed successfully." });
        const revRes = await api.get<any>("/admin/revenue/dashboard");
        if (revRes.success && revRes.data) setRevenueMetrics(revRes.data);
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to process refund." });
    }
  };

  const handleRunOverdueCheck = async () => {
    setRevenueActionBusy("overdue");
    try {
      const res = await api.post<any>("/payments/admin/invoices/check-overdue", {});
      if (res.success) {
        setFeedback({
          type: "success",
          text: `Invoice lifecycle audit complete: ${res.data?.overdueMarked ?? res.data?.overdueFlagged ?? 0} flagged overdue, ${res.data?.upcomingRemindersSent ?? res.data?.dueRemindersSent ?? 0} due reminders, ${res.data?.overdueRemindersSent ?? 0} overdue reminders dispatched.`,
        });
        const revRes = await api.get<any>("/admin/revenue/dashboard");
        if (revRes.success && revRes.data) setRevenueMetrics(revRes.data);
      } else {
        setFeedback({ type: "error", text: res.message || "Failed to run overdue check." });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Failed to run overdue check." });
    } finally {
      setRevenueActionBusy(null);
    }
  };

  const handleReconcileStaleOrders = async () => {
    setRevenueActionBusy("reconcile");
    try {
      const res = await api.post<any>("/payments/admin/reconcile-stale", { maxAgeMinutes: 15 });
      if (res.success) {
        setFeedback({
          type: "success",
          text: `Stale order reconciliation: ${res.data?.scanned || 0} scanned, ${res.data?.reconciledPaid || 0} settled, ${res.data?.expiredReleased || 0} released, ${res.data?.skippedProviderError || 0} skipped (provider unavailable).`,
        });
        const revRes = await api.get<any>("/admin/revenue/dashboard");
        if (revRes.success && revRes.data) setRevenueMetrics(revRes.data);
      } else {
        setFeedback({ type: "error", text: res.message || "Failed to reconcile stale pending orders." });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Failed to reconcile stale pending orders." });
    } finally {
      setRevenueActionBusy(null);
    }
  };

  const handleAdminVerifyOfflinePayment = async (paymentId: string, action: "VERIFY" | "REJECT") => {
    try {
      const res = await api.patch<any>(`/commissions/payments/${paymentId}/verify`, {
        action,
        notes: action === "VERIFY" ? "Verified by Admin Revenue Desk" : "Rejected by Admin Revenue Desk",
      });
      if (res.success) {
        setFeedback({
          type: "success",
          text: action === "VERIFY" ? "Offline UTR payment verified." : "Offline UTR submission rejected.",
        });
        const revRes = await api.get<any>("/admin/revenue/dashboard");
        if (revRes.success && revRes.data) setRevenueMetrics(revRes.data);
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to verify offline payment." });
    }
  };

  const handleAdminInvoiceStatus = async (invoiceId: string, status: string) => {
    try {
      const res = await api.patch<any>(`/payments/admin/invoices/${invoiceId}/status`, { status });
      if (res.success) {
        setFeedback({ type: "success", text: `Invoice status updated to ${status}.` });
        const revRes = await api.get<any>("/admin/revenue/dashboard");
        if (revRes.success && revRes.data) setRevenueMetrics(revRes.data);
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to update invoice status." });
    }
  };

  const handleDownloadCsvReport = async (
    endpoint: string,
    filename: string,
    busyKey: "commissions_csv" | "revenue_csv"
  ) => {
    setRevenueActionBusy(busyKey);
    try {
      const blob = await api.fetchBlob(endpoint);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setFeedback({ type: "success", text: `Downloaded ${filename}.` });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "CSV export failed." });
    } finally {
      setRevenueActionBusy(null);
    }
  };

  const fetchAdminFranchises = async (
    page = franchisePage,
    status = franchiseStatusFilter,
    search = franchiseSearchApplied
  ) => {
    try {
      setFranchisesLoading(true);
      const params = new URLSearchParams({
        page: String(page),
        limit: "10",
      });
      if (status && status !== "All") params.set("status", status);
      if (search.trim()) params.set("search", search.trim());

      const res = await api.get<any>(`/admin/franchises?${params.toString()}`);
      if (res.success) {
        setFranchisesList(Array.isArray(res.data) ? res.data : []);
        if (res.meta) {
          setFranchisesMeta({
            page: res.meta.page ?? page,
            limit: res.meta.limit ?? 10,
            total: res.meta.total ?? 0,
            totalPages: Math.max(1, res.meta.totalPages ?? 1),
            pendingCount: res.meta.pendingCount ?? 0,
          });
        }
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to load franchise listings review queue." });
    } finally {
      setFranchisesLoading(false);
    }
  };

  useEffect(() => {
    if (user && (user.role === "admin" || user.role === "super_admin")) {
      fetchAdminFranchises(franchisePage, franchiseStatusFilter, franchiseSearchApplied);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, franchisePage, franchiseStatusFilter, franchiseSearchApplied]);

  const refreshAdminSummaryMetrics = async () => {
    try {
      const metRes = await api.get<any>("/admin/dashboard");
      if (metRes.success) setMetrics(metRes.data);
    } catch {
      // Non-blocking refresh
    }
  };

  const openFranchiseReviewModal = (
    listing: any,
    mode: "APPROVE_ONLY" | "APPROVE_PUBLISH" | "PUBLISH_NOW" | "REQUEST_CORRECTIONS" | "REJECT"
  ) => {
    setFranchiseReviewModal({ listing, mode });
    setFranchiseReviewReason("");
    setFranchiseReviewError(null);
  };

  const handleConfirmFranchiseAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!franchiseReviewModal) return;

    const { listing, mode } = franchiseReviewModal;
    const trimmedReason = franchiseReviewReason.trim();

    if ((mode === "REJECT" || mode === "REQUEST_CORRECTIONS") && !trimmedReason) {
      setFranchiseReviewError(
        mode === "REJECT"
          ? "Please enter a rejection reason before submitting."
          : "Please provide correction notes for the franchisor."
      );
      return;
    }

    setFranchiseReviewSubmitting(true);
    setFranchiseReviewError(null);
    try {
      let res: any;
      if (mode === "APPROVE_ONLY") {
        res = await api.post(`/franchises/${listing._id}/review`, {
          action: "APPROVE",
          publishImmediately: false,
        });
      } else if (mode === "APPROVE_PUBLISH") {
        res = await api.post(`/franchises/${listing._id}/review`, {
          action: "APPROVE",
          publishImmediately: true,
        });
      } else if (mode === "PUBLISH_NOW") {
        res = await api.post(`/franchises/${listing._id}/publish`, {});
      } else if (mode === "REQUEST_CORRECTIONS") {
        res = await api.post(`/franchises/${listing._id}/review`, {
          action: "REQUEST_CORRECTIONS",
          correctionNotes: trimmedReason,
        });
      } else {
        res = await api.post(`/franchises/${listing._id}/review`, {
          action: "REJECT",
          rejectionReason: trimmedReason,
        });
      }

      if (res?.success) {
        const successText =
          mode === "APPROVE_ONLY"
            ? `"${listing.opportunityTitle || listing.brandName}" approved (ready for franchisor or admin publish).`
            : mode === "APPROVE_PUBLISH" || mode === "PUBLISH_NOW"
            ? `"${listing.opportunityTitle || listing.brandName}" is now published on the live marketplace.`
            : mode === "REQUEST_CORRECTIONS"
            ? `Correction notes sent to "${listing.brandName}".`
            : `"${listing.opportunityTitle || listing.brandName}" has been rejected.`;
        setFeedback({ type: "success", text: successText });
        setFranchiseReviewModal(null);
        await Promise.all([
          fetchAdminFranchises(franchisePage, franchiseStatusFilter, franchiseSearchApplied),
          refreshAdminSummaryMetrics(),
        ]);
      }
    } catch (err: any) {
      setFranchiseReviewError(err.message || "Failed to process franchise listing review action.");
    } finally {
      setFranchiseReviewSubmitting(false);
    }
  };

  const handleQuickFranchisePatch = async (listing: any, payload: { status?: string; isFeatured?: boolean }) => {
    try {
      const res = await api.patch(`/admin/franchises/${listing._id}/status`, payload);
      if (res.success) {
        setFeedback({
          type: "success",
          text:
            typeof payload.isFeatured === "boolean"
              ? `"${listing.brandName}" ${payload.isFeatured ? "marked as featured" : "removed from featured"}.`
              : `Franchise listing status updated.`,
        });
        await Promise.all([
          fetchAdminFranchises(franchisePage, franchiseStatusFilter, franchiseSearchApplied),
          refreshAdminSummaryMetrics(),
        ]);
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to update listing." });
    }
  };

  const handleUpdateEnquiry = async (enquiryId: string, status: string) => {
    try {
      const res = await api.patch<any>(`/admin/enquiries/${enquiryId}`, {
        status,
        internalNotes: enquiryNotes[enquiryId],
      });
      if (res.success && res.data) {
        setContactEnquiries((prev) => prev.map((q) => (q._id === enquiryId ? res.data : q)));
        setFeedback({ type: "success", text: `Contact query updated to ${status}.` });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to update contact query." });
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16 text-center space-y-3">
        <div className="inline-block w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-slate-500 font-medium">Accessing Brokerage Management Engine...</p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <EmailVerificationBanner />
      {/* Top Banner */}
      <div className="bg-[#0B1220] text-white rounded-3xl p-8 sm:p-10 border border-slate-800 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-900/60 border border-blue-700/50 text-blue-200 text-xs font-semibold">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
            Executive Brokerage CRM &amp; Operations Control Hub
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            Brokerage Central: {user?.fullName}
          </h1>
          <p className="text-slate-200 text-xs sm:text-sm max-w-xl">
            Real-time pipeline analytics, franchisee matching, FDD compliance reviews, and deal commission management.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {franchisesMeta.pendingCount > 0 && (
            <button
              onClick={() => {
                setFranchiseStatusFilter("PENDING");
                setFranchisePage(1);
                setActiveTab("franchises");
              }}
              className="bg-blue-600 hover:bg-blue-500 text-white font-bold px-4 py-2.5 rounded-xl text-xs shadow transition-all flex items-center gap-1.5"
            >
              <Clock className="w-4 h-4 text-amber-300" />
              Review Pending Listings ({franchisesMeta.pendingCount})
            </button>
          )}
          <button
            onClick={() => setIsLeadModalOpen(true)}
            className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-5 py-2.5 rounded-xl text-xs shadow transition-all flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Create CRM Lead
          </button>
        </div>
      </div>

      {/* Tabs */}
      <DashboardTabs
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as any)}
        tabs={[
          { id: "metrics", label: "Executive Analytics", icon: TrendingUp },
          { id: "revenue", label: "Monetization & Revenue", icon: DollarSign },
          { id: "payouts", label: "Broker Payouts", icon: ShieldCheck },
          { id: "pipeline", label: `Deal Pipeline (${deals.length})`, icon: DollarSign },
          {
            id: "applications",
            label: "Applications Pipeline",
            icon: Briefcase,
            badge: applicationsMeta.total,
            badgeTone: "amber",
          },
          { id: "introductions", label: `Introduction Desk (${adminIntroductions.length})`, icon: ShieldCheck },
          { id: "leads", label: `CRM Leads (${leads.length})`, icon: Briefcase },
          { id: "enquiries", label: `Contact Queries (${contactEnquiries.length})`, icon: MessageSquare },
          { id: "businesses", label: `Brands Review (${businesses.length})`, icon: Building2 },
          {
            id: "franchises",
            label: "Franchise Listings Review",
            icon: FileCheck2,
            badge: franchisesMeta.pendingCount,
            badgeTone: "amber",
          },
          { id: "users", label: `Users & Roles (${usersList.length})`, icon: Users },
          { id: "audit", label: `Audit Trail (${auditLogs.length})`, icon: ListOrdered },
          { id: "settings", label: "Brokerage Policies", icon: Settings },
        ]}
      />

      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-semibold ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-red-50 border-red-200 text-red-800"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-bold opacity-70 hover:opacity-100 px-2 py-0.5"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB: BROKER PAYOUTS & COMPENSATION */}
      {activeTab === "payouts" && (
        <AdminBrokerPayoutsSection
          isSuperAdmin={user?.role === "super_admin"}
          brokers={usersList.filter((u: any) => u.role === "broker")}
          deals={deals}
          onFeedback={setFeedback}
        />
      )}

      {/* TAB 1: EXECUTIVE ANALYTICS */}
      {activeTab === "metrics" && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-2">
              <span className="text-xs font-medium text-slate-400 uppercase">Active Deal Pipeline</span>
              <div className="text-3xl font-extrabold text-navy-900">
                {formatCurrency(metrics?.crmPipeline?.pipelineValue ?? metrics?.pipelineValue ?? 0)}
              </div>
              <p className="text-[11px] text-slate-500">
                {metrics?.crmPipeline?.activeDealsCount ?? 0} active • {metrics?.crmPipeline?.completedDealsCount ?? 0} closed won
              </p>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-2">
              <span className="text-xs font-medium text-slate-400 uppercase">Expected vs Earned Commission</span>
              <div className="text-3xl font-extrabold text-emerald-600">
                {formatCurrency(metrics?.crmPipeline?.earnedCommission ?? 0)}
              </div>
              <p className="text-[11px] text-slate-500">
                Expected: {formatCurrency(metrics?.crmPipeline?.expectedCommission ?? metrics?.crmPipeline?.projectedCommission ?? 0)} (Default {((settings?.defaultCommissionRate || 0.05) * 100).toFixed(1)}%)
              </p>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-2">
              <span className="text-xs font-medium text-slate-400 uppercase">Received vs Outstanding</span>
              <div className="text-2xl font-extrabold text-blue-700">
                {formatCurrency(metrics?.crmPipeline?.receivedCommission ?? 0)}
              </div>
              <p className="text-[11px] text-slate-500">
                Outstanding: {formatCurrency(metrics?.crmPipeline?.outstandingCommission ?? 0)} • Refunded: {formatCurrency(metrics?.crmPipeline?.refundedAmount ?? 0)}
              </p>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-2">
              <span className="text-xs font-medium text-slate-400 uppercase">Platform Network</span>
              <div className="text-3xl font-extrabold text-navy-900">{metrics?.users?.total ?? 0}</div>
              <p className="text-[11px] text-slate-500">
                {metrics?.users?.businessOwners ?? 0} Brands • {metrics?.users?.investors ?? 0} Investors • {metrics?.verificationQueues?.publishedFranchises ?? 0} Listings
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB: MONETIZATION & REVENUE DESK (MILESTONE 5) */}
      {activeTab === "revenue" && (
        <div className="space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-navy-900">
                  Monetization &amp; Revenue Desk (Razorpay Gateway &amp; Ledger)
                </h3>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Mode: {(revenueMetrics?.razorpayMode || "test").toUpperCase()}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Segregated online Razorpay &amp; offline UTR collections, commissions, invoices, credit notes, and webhook audit events.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={revenueActionBusy !== null}
                onClick={handleRunOverdueCheck}
                className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 disabled:opacity-60 text-amber-800 border border-amber-200 text-xs font-bold"
              >
                {revenueActionBusy === "overdue" ? "Checking..." : "Check Overdue & Send Reminders"}
              </button>
              <button
                type="button"
                disabled={revenueActionBusy !== null}
                onClick={handleReconcileStaleOrders}
                className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 disabled:opacity-60 text-indigo-800 border border-indigo-200 text-xs font-bold"
              >
                {revenueActionBusy === "reconcile" ? "Reconciling..." : "Reconcile Stale Orders"}
              </button>
              <button
                type="button"
                disabled={revenueActionBusy !== null}
                onClick={() =>
                  handleDownloadCsvReport("/reports/commissions/csv", "dealbranzo-commissions.csv", "commissions_csv")
                }
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 border border-slate-200 text-xs font-bold"
              >
                {revenueActionBusy === "commissions_csv" ? "Exporting..." : "Commissions CSV"}
              </button>
              <button
                type="button"
                disabled={revenueActionBusy !== null}
                onClick={() =>
                  handleDownloadCsvReport("/reports/revenue/csv", "dealbranzo-revenue.csv", "revenue_csv")
                }
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 border border-slate-200 text-xs font-bold"
              >
                {revenueActionBusy === "revenue_csv" ? "Exporting..." : "Revenue CSV"}
              </button>
            </div>
          </div>

          {/* Revenue Breakdown Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-1.5">
              <span className="text-xs font-bold text-slate-400 uppercase">Online Gateway Collections</span>
              <div className="text-2xl font-black text-emerald-600">
                {formatCurrency(revenueMetrics?.onlineCollectionINR ?? revenueMetrics?.capturedRevenueINR ?? 0)}
              </div>
              <p className="text-[11px] text-slate-500">
                Offline UTR Verified: {formatCurrency(revenueMetrics?.offlineCollectionINR || 0)}
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-1.5">
              <span className="text-xs font-bold text-slate-400 uppercase">Subscription &amp; Featured</span>
              <div className="text-2xl font-black text-blue-600">
                {formatCurrency((revenueMetrics?.subscriptionRevenueINR || 0) + (revenueMetrics?.featuredListingRevenueINR || 0))}
              </div>
              <p className="text-[11px] text-slate-500">
                {revenueMetrics?.activeSubscriptionsCount || 0} active subs &bull; {revenueMetrics?.activeFeaturedListingsCount || 0} boosted
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-1.5">
              <span className="text-xs font-bold text-slate-400 uppercase">Earned vs Outstanding Fee</span>
              <div className="text-2xl font-black text-indigo-600">
                {formatCurrency(revenueMetrics?.earnedCommissionINR ?? revenueMetrics?.brokerageRevenueINR ?? 0)}
              </div>
              <p className="text-[11px] text-slate-500">
                Outstanding: <strong className="text-amber-600">{formatCurrency(revenueMetrics?.outstandingCommissionINR || 0)}</strong>
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-1.5">
              <span className="text-xs font-bold text-slate-400 uppercase">Risk &amp; Verification Queue</span>
              <div className="text-lg font-black text-slate-800">
                <span className="text-amber-600">{revenueMetrics?.pendingVerificationCount || 0} UTR</span>
                <span className="text-slate-300 mx-1">/</span>
                <span className="text-rose-600">{revenueMetrics?.overdueInvoicesCount || 0} Overdue</span>
              </div>
              <p className="text-[11px] text-slate-500">
                Failed Tx: {revenueMetrics?.failedPaymentsCount || 0} &bull; Refunded: {formatCurrency(revenueMetrics?.refundedRevenueINR || 0)}
              </p>
            </div>
          </div>

          {/* Pending Offline UTR Verification Desk */}
          {Array.isArray(revenueMetrics?.pendingOfflinePayments) && revenueMetrics.pendingOfflinePayments.length > 0 && (
            <div className="bg-amber-50/40 rounded-2xl border border-amber-200 p-5 space-y-3">
              <h4 className="text-sm font-bold text-amber-900">Pending Offline / UTR Commission Verifications</h4>
              <div className="divide-y divide-amber-200/60 bg-white rounded-xl border border-amber-200 overflow-hidden">
                {revenueMetrics.pendingOfflinePayments.map((cp: any) => (
                  <div key={cp._id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                    <div>
                      <span className="font-mono font-bold text-slate-900">{cp.paymentReference}</span>
                      <span className="text-slate-500 ml-2">
                        {cp.agreement?.agreementNumber || "Commission"} &bull; {cp.paymentMethod}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{formatCurrency(cp.amount || 0)}</span>
                      <button
                        type="button"
                        onClick={() => handleAdminVerifyOfflinePayment(cp._id, "VERIFY")}
                        className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-500"
                      >
                        Verify Receipt
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdminVerifyOfflinePayment(cp._id, "REJECT")}
                        className="px-2.5 py-1 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Payment Transactions Registry */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm space-y-4 p-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h4 className="text-base font-bold text-navy-900">Payment Transactions Ledger</h4>
                <p className="text-xs text-slate-500">Immutable ledger of order checkouts, webhook captures, and refunds</p>
              </div>
            </div>

            {(!revenueMetrics?.recentTransactions || revenueMetrics.recentTransactions.length === 0) ? (
              <div className="text-center py-12 text-slate-400 text-xs">
                No payment transactions recorded in the platform database yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase font-semibold">
                    <tr>
                      <th className="px-4 py-3 text-left">Transaction Reference</th>
                      <th className="px-4 py-3 text-left">Purpose</th>
                      <th className="px-4 py-3 text-left">Amount</th>
                      <th className="px-4 py-3 text-left">Gateway Status</th>
                      <th className="px-4 py-3 text-left">Mode</th>
                      <th className="px-4 py-3 text-left">Date</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {revenueMetrics.recentTransactions.map((tx: any) => (
                      <tr key={tx._id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono font-bold text-blue-700">
                          {tx.transactionReference}
                          <span className="block text-[10px] text-slate-400 font-normal">
                            {tx.gatewayOrderId || "N/A"}
                          </span>
                        </td>
                        <td className="px-4 py-3 capitalize font-semibold text-slate-700">
                          {tx.purpose?.replace(/_/g, " ")}
                        </td>
                        <td className="px-4 py-3 font-bold text-slate-900">
                          {formatCurrency(tx.amount)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={tx.status} />
                        </td>
                        <td className="px-4 py-3">
                          {(() => {
                            const modeLabel = formatRazorpayModeLabel(tx);
                            const badgeClass =
                              modeLabel === "Sandbox"
                                ? "bg-amber-50 text-amber-700 border border-amber-200"
                                : modeLabel === "Razorpay Test"
                                  ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                  : modeLabel === "Razorpay Live"
                                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    : "bg-slate-100 text-slate-600 border border-slate-200";
                            return (
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${badgeClass}`}>
                                {modeLabel}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3 text-slate-500">
                          {formatDate(tx.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                          {["captured", "partially_refunded", "refunded"].includes(tx.status) && (
                            <button
                              type="button"
                              onClick={() =>
                                downloadAuthorizedPdf(
                                  `/payments/transactions/${tx._id}/receipt/pdf`,
                                  `${tx.receiptNumber || tx.transactionReference}-receipt.pdf`
                                ).catch((e) => setFeedback({ type: "error", text: e.message }))
                              }
                              className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                            >
                              Receipt PDF
                            </button>
                          )}
                          {tx.status === "captured" && (
                            <button
                              onClick={() => handleAdminRefund(tx._id)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg transition-colors"
                            >
                              Process Refund
                            </button>
                          )}
                          {tx.status === "refunded" && (
                            <span className="text-[11px] text-slate-400 italic">Refunded</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Invoices Management & Webhook Audit Log */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-3">
              <div>
                <h4 className="text-sm font-bold text-navy-900">Recent Platform Invoices &amp; Credit Notes</h4>
                <p className="text-xs text-slate-500">Download official PDFs or update invoice lifecycle statuses</p>
              </div>
              {(!revenueMetrics?.recentInvoices || revenueMetrics.recentInvoices.length === 0) ? (
                <p className="text-xs text-slate-400 py-6 text-center">No invoices recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {revenueMetrics.recentInvoices.map((inv: any) => (
                    <div key={inv._id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-100 bg-slate-50 text-xs">
                      <div>
                        <span className="font-mono font-bold text-navy-900">{inv.invoiceNumber}</span>
                        <span className="ml-2 text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-blue-100 text-blue-700">
                          {inv.status}
                        </span>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Total: {formatCurrency(inv.totalAmount || 0)} &bull; Due: {formatCurrency(inv.outstandingBalance || 0)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {inv.status === "draft" && (
                          <button
                            type="button"
                            onClick={() => handleAdminInvoiceStatus(inv._id, "issued")}
                            className="px-2 py-1 rounded bg-blue-600 text-white text-[10px] font-bold"
                          >
                            Issue
                          </button>
                        )}
                        {!["paid", "cancelled", "void", "credit_note"].includes(inv.status) && (
                          <button
                            type="button"
                            onClick={() => handleAdminInvoiceStatus(inv._id, "cancelled")}
                            className="px-2 py-1 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            downloadAuthorizedPdf(
                              `/payments/invoices/${inv._id}/pdf`,
                              `${inv.invoiceNumber}.pdf`
                            ).catch((e) => setFeedback({ type: "error", text: e.message }))
                          }
                          className="px-2 py-1 rounded bg-white border border-slate-200 text-[10px] font-bold"
                        >
                          PDF
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-navy-900">Razorpay Webhook Event Audit</h4>
                  <p className="text-xs text-slate-500">
                    Processed: {revenueMetrics?.webhooksProcessedCount || 0} &bull; Failed: {revenueMetrics?.webhooksFailedCount || 0}
                  </p>
                </div>
              </div>
              {(!revenueMetrics?.recentWebhooks || revenueMetrics.recentWebhooks.length === 0) ? (
                <p className="text-xs text-slate-400 py-6 text-center">No Razorpay webhook events logged yet.</p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {revenueMetrics.recentWebhooks.map((wh: any) => (
                    <div key={wh._id} className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-100 bg-slate-50 text-xs">
                      <div>
                        <span className="font-mono font-bold text-slate-800">{wh.eventType}</span>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {wh.eventId} {wh.gatewayOrderId ? `• ${wh.gatewayOrderId}` : ""}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          wh.processingStatus === "processed"
                            ? "bg-emerald-100 text-emerald-700"
                            : wh.processingStatus === "failed"
                            ? "bg-rose-100 text-rose-700"
                            : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {wh.processingStatus}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: DEAL PIPELINE BOARD */}
      {activeTab === "pipeline" && (
        <div className="space-y-6">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-lg font-bold text-navy-900">Brokerage Deal Pipeline</h3>
            <p className="text-xs text-slate-500">
              Stages: Lead Received &rarr; Qualification &rarr; Matching &rarr; Discussion &rarr; FDD Review &rarr; Negotiation &rarr; Closed
            </p>
          </div>

          <div className="space-y-4">
            {deals.map((deal) => (
              <div key={deal._id} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h4 className="text-base font-bold text-navy-900">{deal.dealTitle}</h4>
                    <span className="text-xs text-slate-500">
                      Brand: {deal.franchiseListing?.brandName} • Investor: {deal.investor?.fullName}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusBadge status={deal.stage} />
                    <select
                      value={deal.stage}
                      onChange={(e) => handleUpdateDealStage(deal._id, e.target.value)}
                      className="text-xs border rounded-lg px-2 py-1 bg-slate-50 font-semibold text-slate-700"
                    >
                      <option value="lead_received">Lead Received</option>
                      <option value="qualification">Qualification</option>
                      <option value="matching">Matching</option>
                      <option value="initial_discussion">Initial Discussion</option>
                      <option value="documentation_review">Documentation Review</option>
                      <option value="negotiation">Negotiation</option>
                      <option value="agreement_pending">Agreement Pending</option>
                      <option value="deal_closed">Deal Closed</option>
                      <option value="lost_cancelled">Lost / Cancelled</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                  <div>
                    <span className="text-slate-400 block font-medium">Expected Deal Value</span>
                    <span className="font-bold text-navy-900 mt-0.5 block">{formatCurrency(deal.dealValue)}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block font-medium">Initial Franchise Fee</span>
                    <span className="font-bold text-navy-900 mt-0.5 block">{formatCurrency(deal.franchiseFee)}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block font-medium">Commission Rate</span>
                    <span className="font-bold text-navy-900 mt-0.5 block">
                      {(deal.commissionRate * 100).toFixed(1)}% ({formatCurrency(deal.expectedCommission)})
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block font-medium">Assigned Broker</span>
                    <span className="font-bold text-navy-900 mt-0.5 block">
                      {deal.assignedBroker?.fullName || "Broker Admin"}
                    </span>
                  </div>
                </div>

                {deal.notes && (
                  <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-100">
                    Broker Notes: {deal.notes}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: APPLICATIONS PIPELINE & BROKER ASSIGNMENT */}
      {activeTab === "applications" && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-lg font-bold text-navy-900">
                Investor Applications &amp; Broker Assignment Pipeline
              </h3>
              <p className="text-xs text-slate-500">
                Monitor marketplace enquiries, linked CRM leads, mutual consent introductions, and active broker assignments.
              </p>
            </div>
            <button
              type="button"
              onClick={() => fetchAdminApplications(appPage, appStatusFilter, appAssignedFilter, appSearchApplied)}
              className="px-4 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 self-start sm:self-auto"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Queue
            </button>
          </div>

          {/* Search & Filters */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAppPage(1);
                setAppSearchApplied(appSearch);
              }}
              className="flex flex-1 gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={appSearch}
                  onChange={(e) => setAppSearch(e.target.value)}
                  placeholder="Search reference #, city, or brand..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 bg-slate-900 text-white text-xs font-bold rounded-xl"
              >
                Search
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={appStatusFilter}
                onChange={(e) => {
                  setAppPage(1);
                  setAppStatusFilter(e.target.value);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold"
              >
                <option value="All">All Statuses</option>
                <option value="submitted">Submitted</option>
                <option value="NEW">New</option>
                <option value="shortlisted">Shortlisted</option>
                <option value="ASSIGNED">Assigned</option>
                <option value="under_review">Under Review</option>
                <option value="approved_for_deal">Approved for Deal</option>
                <option value="rejected">Rejected</option>
              </select>

              <select
                value={appAssignedFilter}
                onChange={(e) => {
                  setAppPage(1);
                  setAppAssignedFilter(e.target.value);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold"
              >
                <option value="all">All Assignments</option>
                <option value="unassigned">Unassigned Only</option>
                <option value="assigned">Assigned Only</option>
              </select>
            </div>
          </div>

          {applicationsLoading ? (
            <div className="bg-white p-10 rounded-2xl border border-slate-200 text-center text-xs text-slate-500">
              Loading applications workflow...
            </div>
          ) : adminApplications.length === 0 ? (
            <div className="bg-white p-10 rounded-2xl border border-slate-200 text-center text-sm text-slate-500">
              No franchise applications match the current filters.
            </div>
          ) : (
            <div className="space-y-4">
              {adminApplications.map((app) => {
                const currentBrokerId =
                  selectedAppBroker[app._id] ?? app.assignedBroker?._id ?? "";
                const leadSummary = app.leadSummary;
                const introSummary = app.introductionSummary;
                const dealSummary = app.dealSummary;
                const roomSummary = app.dealRoomSummary;
                const isBusy = adminAppActionLoadingId === app._id;

                return (
                  <div
                    key={app._id}
                    className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200">
                            {app.referenceNumber}
                          </span>
                          <h4 className="text-base font-bold text-navy-900">
                            {app.franchise?.brandName || app.brandName || "Franchise Opportunity"}
                          </h4>
                          <span className="text-xs font-semibold text-slate-500">
                            • City: {app.proposedLocationCity}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          Investor: <strong className="text-slate-800">{app.investorUser?.fullName || app.investorProfile?.fullName || "Investor"}</strong>{" "}
                          ({app.investorUser?.email || "N/A"}) • Budget:{" "}
                          <strong className="text-slate-800">{formatCurrency(app.investmentBudget || 0)}</strong>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {app.unifiedStatus && (
                          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                            {app.unifiedStatus}
                          </span>
                        )}
                        <StatusBadge status={app.status} />
                      </div>
                    </div>

                    {/* Linked Lifecycle Entities */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">CRM Lead</span>
                        {leadSummary ? (
                          <span className="font-semibold text-emerald-700">
                            {leadSummary.status ? `${leadSummary.status} • ` : ""}
                            {leadSummary.qualificationStatus || "Linked"}
                          </span>
                        ) : (
                          <span className="text-amber-700 font-semibold">Pending Link</span>
                        )}
                      </div>

                      <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">Introduction</span>
                        {introSummary ? (
                          <span className="font-semibold text-slate-800">
                            {introSummary.referenceNumber} ({introSummary.status})
                          </span>
                        ) : (
                          <span className="text-slate-500">Not Initiated</span>
                        )}
                      </div>

                      <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">Brokerage Deal</span>
                        {dealSummary ? (
                          <div className="space-y-1">
                            <span className="font-semibold text-blue-700 block">
                              {dealSummary.stage} (
                              {dealSummary.dealValue === null || dealSummary.dealValue === undefined
                                ? "Not Recorded"
                                : formatCurrency(dealSummary.dealValue)}
                              )
                            </span>
                            {(dealSummary.stage === "CLOSED_WON" || roomSummary?.stage === "deal_finalized") && (
                              <Link
                                href={`/dashboard/brokerage?createCommissionDealId=${dealSummary._id}`}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 hover:underline"
                              >
                                Create Commission Agreement →
                              </Link>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">Not Converted Yet</span>
                        )}
                      </div>

                      <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">Deal Room</span>
                        {roomSummary ? (
                          <Link
                            href={`/deal-room/${roomSummary._id}`}
                            className="font-bold text-emerald-700 hover:underline inline-flex items-center gap-1"
                          >
                            {roomSummary.stage === "deal_finalized" || roomSummary.finalExecutionStatus === "approved"
                              ? "Finalized"
                              : roomSummary.stage === "commercially_confirmed"
                              ? "Commercially Confirmed"
                              : roomSummary.stage
                              ? roomSummary.stage.replace(/_/g, " ")
                              : "Active"}{" "}
                            ({roomSummary.ndaStatus || "pending"} NDA) <ExternalLink className="w-3 h-3" />
                          </Link>
                        ) : (
                          <span className="text-slate-500">
                            {app.dealRoomEligible ? "Eligible to Open" : "Gated on Consent & Broker"}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Active Broker Assignment Control */}
                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                      <div className="space-y-0.5">
                        <span className="font-bold text-slate-800 block">
                          Assigned Licensed Broker:{" "}
                          <span className={app.assignedBroker ? "text-blue-700" : "text-amber-700"}>
                            {app.assignedBroker?.fullName || "Unassigned"}
                          </span>
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Only active users with role <code>broker</code> appear here. Assigning syncs Lead, Intro, Deal &amp; Deal Room.
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {dealSummary?.stage === "CLOSED_WON" || roomSummary?.stage === "deal_finalized" ? (
                          <span className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                            Broker reassignment locked after deal finalization
                          </span>
                        ) : (
                          <>
                            <select
                              value={currentBrokerId}
                              onChange={(e) =>
                                setSelectedAppBroker((prev) => ({ ...prev, [app._id]: e.target.value }))
                              }
                              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-semibold"
                            >
                              <option value="">-- Select Active Broker --</option>
                              {activeBrokers.map((b) => (
                                <option key={b._id} value={b._id}>
                                  {b.fullName} ({b.email})
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={brokerAssignNote[app._id] || ""}
                              onChange={(e) =>
                                setBrokerAssignNote((prev) => ({ ...prev, [app._id]: e.target.value }))
                              }
                              placeholder="Assignment / reassignment note..."
                              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                            />
                            <button
                              type="button"
                              disabled={isBusy || !currentBrokerId}
                              onClick={() =>
                                handleAdminAssignBroker(
                                  "application",
                                  app._id,
                                  currentBrokerId,
                                  brokerAssignNote[app._id]
                                )
                              }
                              className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl disabled:opacity-50"
                            >
                              {isBusy ? "Saving..." : app.assignedBroker ? "Reassign Broker" : "Assign Broker"}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {app.dealRoomEligible && !roomSummary?._id && introSummary?._id && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleAdminCreateDealRoom(introSummary._id)}
                          className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Initialize Authorized Deal Room
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {applicationsMeta.totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
                  <span>
                    Page {applicationsMeta.page} of {applicationsMeta.totalPages} ({applicationsMeta.total} total)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={appPage <= 1}
                      onClick={() => setAppPage((p) => Math.max(1, p - 1))}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-bold disabled:opacity-50"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={appPage >= applicationsMeta.totalPages}
                      onClick={() => setAppPage((p) => p + 1)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-bold disabled:opacity-50"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB: INTRODUCTION DESK (MILESTONE 2) */}
      {activeTab === "introductions" && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-lg font-bold text-navy-900">
                Brokerage Introduction Desk & Consent Facilitation
              </h3>
              <p className="text-xs text-slate-500">
                Supervise bilateral introductions, enforce mutual privacy consent gates, record brokerage mediation notes, and initialize Deal Rooms.
              </p>
            </div>
            <button
              onClick={() => fetchAdminIntroductions()}
              className="px-4 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 self-start sm:self-auto"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Introductions
            </button>
          </div>

          {/* Metric Highlights */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase">Total Introductions</span>
              <p className="text-2xl font-black text-slate-900">{adminIntroductions.length}</p>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase">Mutually Accepted</span>
              <p className="text-2xl font-black text-emerald-600">
                {adminIntroductions.filter((i) => i.status === "MUTUALLY_ACCEPTED" || i.status === "DEAL_ROOM_CREATED").length}
              </p>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase">Awaiting Consent</span>
              <p className="text-2xl font-black text-amber-600">
                {adminIntroductions.filter((i) => i.status === "PENDING" || i.status === "ACCEPTED_BY_FRANCHISOR" || i.status === "ACCEPTED_BY_INVESTOR").length}
              </p>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase">Active Deal Rooms</span>
              <p className="text-2xl font-black text-blue-600">
                {adminIntroductions.filter((i) => i.status === "DEAL_ROOM_CREATED").length}
              </p>
            </div>
          </div>

          {/* Introductions List */}
          {adminIntroductions.length === 0 ? (
            <div className="bg-white p-12 rounded-3xl border border-slate-200 text-center text-xs text-slate-500 shadow-sm">
              No introduction requests have been logged in the platform database yet.
            </div>
          ) : (
            <div className="space-y-4">
              {adminIntroductions.map((intro) => {
                const isMutual = intro.status === "MUTUALLY_ACCEPTED" || intro.status === "DEAL_ROOM_CREATED";

                return (
                  <div
                    key={intro._id}
                    className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4 hover:border-slate-300 transition-all"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200">
                          {intro.referenceNumber}
                        </span>
                        <h4 className="text-sm font-bold text-slate-900">{intro.brandName}</h4>
                        <span className="text-xs text-slate-500">• Territory: <strong>{intro.targetCity}</strong></span>
                        <span className="text-xs text-slate-500">• Budget: <strong>{formatCurrency(intro.investmentBudget)}</strong></span>
                      </div>
                      <span
                        className={`text-xs font-bold px-3 py-1 rounded-full border ${
                          isMutual
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : intro.status === "REJECTED"
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                        }`}
                      >
                        {intro.status?.replace(/_/g, " ")}
                      </span>
                    </div>

                    {/* Parties Detail Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-1.5">
                        <span className="text-[10px] font-bold text-slate-500 uppercase">Franchisor Entity</span>
                        <p className="font-bold text-slate-900">{intro.businessOwnerUser?.fullName || "Brand Owner"}</p>
                        <p className="text-slate-600">Email: {intro.businessOwnerUser?.email || "N/A"}</p>
                        <p className="text-slate-600">Phone: {intro.businessOwnerUser?.phone || "N/A"}</p>
                        <div className="pt-1">
                          <span className={`inline-flex items-center gap-1 font-bold ${intro.franchisorConsent?.consented ? "text-emerald-700" : "text-amber-700"}`}>
                            {intro.franchisorConsent?.consented ? "✓ Consent Confirmed" : "— Awaiting Consent"}
                          </span>
                        </div>
                      </div>

                      <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-1.5">
                        <span className="text-[10px] font-bold text-slate-500 uppercase">Candidate Investor</span>
                        <p className="font-bold text-slate-900">{intro.investorUser?.fullName || "Registered Investor"}</p>
                        <p className="text-slate-600">Email: {intro.investorUser?.email || "N/A"}</p>
                        <p className="text-slate-600">Phone: {intro.investorUser?.phone || "N/A"}</p>
                        <div className="pt-1">
                          <span className={`inline-flex items-center gap-1 font-bold ${intro.investorConsent?.consented ? "text-emerald-700" : "text-amber-700"}`}>
                            {intro.investorConsent?.consented ? "✓ Consent Confirmed" : "— Awaiting Consent"}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Assigned Broker Control & Admin Mediation Notes Form */}
                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-700">
                          Assigned Broker:{" "}
                          <span className={intro.assignedBroker ? "text-blue-700" : "text-amber-700"}>
                            {intro.assignedBroker?.fullName || "Unassigned"}
                          </span>
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={selectedIntroBroker[intro._id] ?? intro.assignedBroker?._id ?? intro.assignedBroker ?? ""}
                            onChange={(e) =>
                              setSelectedIntroBroker((prev) => ({ ...prev, [intro._id]: e.target.value }))
                            }
                            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                          >
                            <option value="">-- Select Active Broker --</option>
                            {activeBrokers.map((b) => (
                              <option key={b._id} value={b._id}>
                                {b.fullName}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={
                              adminAppActionLoadingId === intro._id ||
                              !(selectedIntroBroker[intro._id] ?? intro.assignedBroker?._id ?? intro.assignedBroker)
                            }
                            onClick={() =>
                              handleAdminAssignBroker(
                                "introduction",
                                intro._id,
                                selectedIntroBroker[intro._id] ?? intro.assignedBroker?._id ?? intro.assignedBroker
                              )
                            }
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-xs disabled:opacity-50"
                          >
                            Assign Broker
                          </button>
                        </div>
                      </div>

                      <label className="block text-[11px] font-bold text-slate-700 uppercase">
                        Brokerage Mediation Notes &amp; Observations
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          defaultValue={intro.adminMediationNotes || ""}
                          placeholder="Record mediation notes, scheduled calls, or deal requirements..."
                          onChange={(e) =>
                            setMediationNotes((prev) => ({ ...prev, [intro._id]: e.target.value }))
                          }
                          className="flex-1 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-800"
                        />
                        <button
                          onClick={() => handleMediateIntro(intro._id)}
                          className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs transition-all"
                        >
                          Save Notes
                        </button>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                      {intro.status === "MUTUALLY_ACCEPTED" && (
                        intro.assignedBroker ? (
                          <button
                            onClick={() => handleAdminCreateDealRoom(intro._id)}
                            className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-sm"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Initialize Authorized Deal Room
                          </button>
                        ) : (
                          <span className="px-3 py-1.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-xl text-xs font-semibold">
                            Assign an active broker above before initializing a Deal Room
                          </span>
                        )
                      )}

                      {intro.status === "DEAL_ROOM_CREATED" && intro.dealRoom && (
                        <Link
                          href={`/deal-room/${intro.dealRoom?._id || intro.dealRoom}`}
                          className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-sm"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          View Active Deal Room
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CRM LEADS */}
      {activeTab === "leads" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-lg font-bold text-navy-900">CRM Lead Registry</h3>
              <p className="text-xs text-slate-500">Inbound and prospective franchisor/franchisee leads</p>
            </div>
            <button
              onClick={() => setIsLeadModalOpen(true)}
              className="bg-blue-600 text-white font-semibold text-xs px-4 py-2 rounded-xl"
            >
              Add Lead
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {leads.map((lead) => (
              <div key={lead._id} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-blue-50 text-blue-700 capitalize">
                    {lead.leadType?.replace(/_/g, " ")}
                  </span>
                  <StatusBadge status={lead.status} />
                </div>
                <div>
                  <h4 className="text-base font-bold text-navy-900">{lead.fullName}</h4>
                  <p className="text-xs text-slate-500">{lead.company} • {lead.email} • {lead.phone}</p>
                </div>
                <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl">
                  {lead.internalNotes || "No notes recorded"}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: BRANDS REVIEW */}
      {activeTab === "businesses" && (
        <div className="space-y-6">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-lg font-bold text-navy-900">Brand Profiles Review</h3>
            <p className="text-xs text-slate-500">Approve or request revisions for businesses seeking franchise readiness</p>
          </div>

          <div className="space-y-4">
            {businesses.map((biz) => (
              <div key={biz._id} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h4 className="text-base font-bold text-navy-900">{biz.businessName}</h4>
                    <span className="text-xs text-slate-500">
                      Founder: {biz.founderName} • {biz.headquarters?.city} • {biz.numberOfOutlets} Existing Outlets
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={biz.approvalStatus} />
                    {!["approved", "APPROVED"].includes(String(biz.approvalStatus || "")) && (
                      <button
                        onClick={() => handleUpdateBusinessStatus(biz._id, "approved")}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg"
                      >
                        Approve Brand
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">{biz.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: FRANCHISE LISTINGS REVIEW */}
      {activeTab === "franchises" && (
        <div className="space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="flex items-center gap-2.5">
                <h3 className="text-lg font-bold text-navy-900">Franchise Listings Compliance Review</h3>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                  {franchisesMeta.pendingCount} Pending Review
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Review submitted franchise opportunities, verify associated brand approval, and control marketplace publication.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setFranchisePage(1);
                  setFranchiseSearchApplied(franchiseSearch);
                }}
                className="flex items-center gap-1.5"
              >
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search brand, title..."
                    value={franchiseSearch}
                    onChange={(e) => setFranchiseSearch(e.target.value)}
                    className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white w-48 sm:w-56"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                >
                  Search
                </button>
              </form>

              <button
                type="button"
                onClick={() => fetchAdminFranchises(franchisePage, franchiseStatusFilter, franchiseSearchApplied)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${franchisesLoading ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>
          </div>

          {/* Status Filter Strip */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "All", label: "All Listings" },
              { id: "PENDING", label: `Pending Review (${franchisesMeta.pendingCount})` },
              { id: "SUBMITTED", label: "Submitted" },
              { id: "UNDER_REVIEW", label: "Under Review / Corrections" },
              { id: "APPROVED", label: "Approved (Unpublished)" },
              { id: "PUBLISHED", label: "Published Live" },
              { id: "REJECTED", label: "Rejected" },
              { id: "DRAFT", label: "Draft" },
            ].map((filterOpt) => (
              <button
                key={filterOpt.id}
                type="button"
                onClick={() => {
                  setFranchiseStatusFilter(filterOpt.id);
                  setFranchisePage(1);
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                  franchiseStatusFilter === filterOpt.id
                    ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {filterOpt.label}
              </button>
            ))}
          </div>

          {franchisesLoading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500 font-medium">
              Loading franchise listings...
            </div>
          ) : franchisesList.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-2">
              <FileCheck2 className="w-8 h-8 text-slate-400 mx-auto" />
              <h4 className="text-sm font-bold text-navy-900">No franchise listings match this filter</h4>
              <p className="text-xs text-slate-500">Try clearing search terms or switching to All Listings.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {franchisesList.map((item) => {
                const statusUpper = String(item.status || "DRAFT").toUpperCase();
                const isPublished = statusUpper === "PUBLISHED";
                const isApproved = statusUpper === "APPROVED";
                const isRejected = statusUpper === "REJECTED";
                const isDraft = statusUpper === "DRAFT";
                const isArchived = statusUpper === "ARCHIVED";
                const brandStatus = String(item.business?.approvalStatus || "unknown");
                const isBrandApproved = ["approved", "APPROVED"].includes(brandStatus);
                const canApproveOrReject = !isDraft && !isArchived && !isPublished;

                return (
                  <div
                    key={item._id}
                    className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-sm"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-slate-100 pb-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600">
                            {item.brandName} • {item.category}
                          </span>
                          {item.isFeatured && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold">
                              <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                              Featured
                            </span>
                          )}
                        </div>
                        <h4 className="text-base font-extrabold text-navy-900">
                          {item.opportunityTitle || item.tagline || `${item.brandName} Franchise Opportunity`}
                        </h4>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                          <span>
                            Brand Entity:{" "}
                            <strong className="text-slate-700">
                              {item.business?.businessName || item.business?.legalBusinessName || item.brandName}
                            </strong>
                          </span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1">
                            Brand KYC:{" "}
                            <StatusBadge status={brandStatus} showDot={false} />
                          </span>
                          <span>•</span>
                          <span>
                            Owner: {item.ownerUser?.fullName || "Franchisor"} ({item.ownerUser?.email || "—"})
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <StatusBadge status={item.status} />
                      </div>
                    </div>

                    {!isBrandApproved && (
                      <div className="bg-amber-50 border border-amber-200 text-amber-900 px-3.5 py-2.5 rounded-xl text-xs flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          Associated Brand Profile is currently <strong>{brandStatus}</strong>. Brand approval is required before this listing can be approved or published.
                        </span>
                      </div>
                    )}

                    {item.summary && (
                      <p className="text-xs text-slate-600 leading-relaxed">{item.summary}</p>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                      <div>
                        <span className="text-[11px] text-slate-400 block">Investment Range</span>
                        <span className="font-bold text-navy-900">
                          {formatCurrency(item.totalInvestmentMin || 0)} – {formatCurrency(item.totalInvestmentMax || 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-400 block">Franchise Fee</span>
                        <span className="font-bold text-navy-900">{formatCurrency(item.initialFranchiseFee || 0)}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-400 block">Model &amp; Royalty</span>
                        <span className="font-bold text-navy-900">
                          {item.businessModel || item.franchiseModelType || "FOFO"} • {item.royaltyPercentage ?? 0}%
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-400 block">Locations / Space</span>
                        <span className="font-bold text-navy-900 truncate block">
                          {(item.availableTerritories?.length ? item.availableTerritories : item.targetLocations)?.join(", ") || "Pan-India"}
                        </span>
                      </div>
                    </div>

                    {item.rejectionReason && (
                      <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl text-xs">
                        <strong>Rejection Reason:</strong> {item.rejectionReason}
                      </div>
                    )}

                    {item.correctionNotes && (
                      <div className="bg-amber-50 border border-amber-200 text-amber-800 p-3 rounded-xl text-xs">
                        <strong>Correction Notes:</strong> {item.correctionNotes}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                      <span className="text-[11px] text-slate-400">
                        Listing ID: <span className="font-mono">{item._id}</span>
                        {item.publishedAt ? ` • Published ${formatDate(item.publishedAt)}` : ""}
                      </span>

                      <div className="flex flex-wrap items-center gap-2">
                        {canApproveOrReject && !isApproved && (
                          <>
                            <button
                              type="button"
                              onClick={() => openFranchiseReviewModal(item, "APPROVE_ONLY")}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve Only
                            </button>
                            <button
                              type="button"
                              onClick={() => openFranchiseReviewModal(item, "APPROVE_PUBLISH")}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                            >
                              <Send className="w-3.5 h-3.5" />
                              Approve &amp; Publish
                            </button>
                          </>
                        )}

                        {isApproved && (
                          <button
                            type="button"
                            onClick={() => openFranchiseReviewModal(item, "PUBLISH_NOW")}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Publish Now
                          </button>
                        )}

                        {canApproveOrReject && (
                          <button
                            type="button"
                            onClick={() => openFranchiseReviewModal(item, "REQUEST_CORRECTIONS")}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-xs font-semibold"
                          >
                            Request Corrections
                          </button>
                        )}

                        {canApproveOrReject && !isRejected && (
                          <button
                            type="button"
                            onClick={() => openFranchiseReviewModal(item, "REJECT")}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        )}

                        {isPublished && (
                          <>
                            <Link
                              href={`/franchises/${item._id}`}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Marketplace
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleQuickFranchisePatch(item, { isFeatured: !item.isFeatured })}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold"
                            >
                              <Star className="w-3.5 h-3.5" />
                              {item.isFeatured ? "Unfeature" : "Feature"}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickFranchisePatch(item, { status: "archived" })}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-xs font-semibold"
                            >
                              Archive
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {franchisesMeta.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
              <span>
                Showing page {franchisesMeta.page} of {franchisesMeta.totalPages} ({franchisesMeta.total} total listings)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={franchisesMeta.page <= 1}
                  onClick={() => setFranchisePage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-50 font-semibold"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={franchisesMeta.page >= franchisesMeta.totalPages}
                  onClick={() => setFranchisePage((p) => Math.min(franchisesMeta.totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-50 font-semibold"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: CONTACT QUERIES */}
      {activeTab === "enquiries" && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-lg font-bold text-navy-900">Contact Us &amp; Website Queries Inbox</h3>
              <p className="text-xs text-slate-500">
                Direct inquiries submitted by investors, franchisors, brokers, and website visitors
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {["All", "new", "reviewed", "responded", "archived"].map((st) => (
                <button
                  key={st}
                  onClick={() => setEnquiryFilter(st)}
                  className={`px-3 py-1.5 rounded-lg font-semibold capitalize border transition-colors ${
                    enquiryFilter === st
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {contactEnquiries.filter((q) => enquiryFilter === "All" || q.status === enquiryFilter).length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-400">
              No contact queries found for this filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {contactEnquiries
                .filter((q) => enquiryFilter === "All" || q.status === enquiryFilter)
                .map((q) => (
                  <div
                    key={q._id}
                    className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4 text-xs"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 pb-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-bold text-navy-900 text-sm">{q.subject}</h4>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-blue-50 text-blue-700 border border-blue-200">
                            {(q.senderRole || "visitor").replace(/_/g, " ")}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize bg-slate-100 text-slate-600">
                            {(q.interestType || "general").replace(/_/g, " ")}
                          </span>
                        </div>
                        <p className="text-slate-500">
                          From <strong className="text-slate-800">{q.fullName}</strong> •{" "}
                          <a href={`mailto:${q.email}`} className="text-blue-600 underline">
                            {q.email}
                          </a>
                          {q.phone ? ` • ${q.phone}` : ""} • {formatDate(q.createdAt)}
                        </p>
                      </div>
                      <StatusBadge status={q.status || "new"} />
                    </div>

                    <p className="text-slate-700 leading-relaxed whitespace-pre-wrap bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                      {q.message}
                    </p>

                    <div className="flex flex-col md:flex-row md:items-center gap-3 pt-1">
                      <input
                        type="text"
                        placeholder="Add internal admin note..."
                        value={enquiryNotes[q._id] ?? q.internalNotes ?? ""}
                        onChange={(e) => setEnquiryNotes({ ...enquiryNotes, [q._id]: e.target.value })}
                        className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-blue-500"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`mailto:${q.email}?subject=${encodeURIComponent(`Re: ${q.subject}`)}`}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          Reply
                        </a>
                        <button
                          onClick={() => handleUpdateEnquiry(q._id, "reviewed")}
                          className="px-3 py-2 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 font-semibold hover:bg-amber-100"
                        >
                          Mark Reviewed
                        </button>
                        <button
                          onClick={() => handleUpdateEnquiry(q._id, "responded")}
                          className="px-3 py-2 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold hover:bg-emerald-100"
                        >
                          Mark Responded
                        </button>
                        <button
                          onClick={() => handleUpdateEnquiry(q._id, "archived")}
                          className="px-3 py-2 rounded-xl bg-slate-100 text-slate-600 font-semibold hover:bg-slate-200"
                        >
                          Archive
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: USERS & ROLES */}
      {activeTab === "users" && (() => {
        const isSuperAdmin = user?.role === "super_admin";
        const activeBrokerCount = usersList.filter((u) => u.role === "broker" && u.status === "active").length;
        const totalBrokerCount = usersList.filter((u) => u.role === "broker").length;
        const filteredUsers = usersList.filter((u) => {
          const matchesRole = userRoleFilter === "All" || u.role === userRoleFilter;
          const matchesStatus = userStatusFilter === "All" || u.status === userStatusFilter;
          const q = userSearch.trim().toLowerCase();
          const matchesSearch =
            !q ||
            (u.fullName || "").toLowerCase().includes(q) ||
            (u.email || "").toLowerCase().includes(q) ||
            (u.phone || "").toLowerCase().includes(q);
          return matchesRole && matchesStatus && matchesSearch;
        });

        const refreshUsersAndBrokers = async () => {
          const [userRes, brokerRes, metRes, auditRes] = await Promise.all([
            api.get<any[]>("/admin/users", { limit: 100 }),
            api.get<any[]>("/admin/brokers").catch(() => ({ success: false, data: [] })),
            api.get<any>("/admin/dashboard").catch(() => ({ success: false, data: null })),
            api.get<any[]>("/admin/audit-logs").catch(() => ({ success: false, data: [] })),
          ]);
          if (userRes.success && userRes.data) setUsersList(userRes.data);
          if (brokerRes?.success && Array.isArray(brokerRes.data)) setActiveBrokers(brokerRes.data);
          if (metRes?.success && metRes.data) setMetrics(metRes.data);
          if (auditRes?.success && Array.isArray(auditRes.data)) setAuditLogs(auditRes.data);
        };

        const handleCreateBroker = async (e: React.FormEvent) => {
          e.preventDefault();
          setBrokerFormError(null);
          if (!isSuperAdmin) {
            setBrokerFormError("Only Super Administrators can provision broker accounts.");
            return;
          }
          setBrokerActionLoading(true);
          try {
            const payload: Record<string, any> = {
              fullName: brokerForm.fullName.trim(),
              email: brokerForm.email.trim().toLowerCase(),
              phone: brokerForm.phone.trim(),
              status: brokerForm.status,
              setupMode: brokerForm.setupMode,
            };
            if (brokerForm.setupMode === "password") {
              payload.password = brokerForm.password;
            }
            const res = await api.post<any>("/admin/brokers", payload);
            if (!res.success) {
              setBrokerFormError(res.message || "Failed to provision broker account.");
              return;
            }
            await refreshUsersAndBrokers();
            setIsBrokerModalOpen(false);
            setBrokerForm({
              fullName: "",
              email: "",
              phone: "",
              status: "active",
              setupMode: "invite",
              password: "",
            });
            setFeedback({
              type: "success",
              text: res.message || "Broker account provisioned successfully.",
            });
          } catch (err: any) {
            setBrokerFormError(err?.message || "Failed to provision broker account.");
          } finally {
            setBrokerActionLoading(false);
          }
        };

        const handleConfirmBrokerStatus = async () => {
          if (!brokerStatusTarget) return;
          setBrokerActionLoading(true);
          try {
            const res = await api.patch<any>(
              `/admin/brokers/${brokerStatusTarget.user._id}/status`,
              { status: brokerStatusTarget.nextStatus }
            );
            if (!res.success) {
              setFeedback({
                type: "error",
                text: res.message || "Failed to update broker status.",
              });
              return;
            }
            await refreshUsersAndBrokers();
            setFeedback({
              type: "success",
              text: res.message || "Broker status updated successfully.",
            });
            setBrokerStatusTarget(null);
          } catch (err: any) {
            setFeedback({
              type: "error",
              text: err?.message || "Failed to update broker status.",
            });
          } finally {
            setBrokerActionLoading(false);
          }
        };

        return (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-lg font-bold text-navy-900">User &amp; Broker Management</h3>
                <p className="text-xs text-slate-500">
                  {usersList.length} total users • {activeBrokerCount} active brokers ({totalBrokerCount} total brokers)
                </p>
              </div>
              {isSuperAdmin ? (
                <button
                  type="button"
                  onClick={() => {
                    setBrokerFormError(null);
                    setIsBrokerModalOpen(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-colors"
                >
                  + Add Broker
                </button>
              ) : (
                <span className="text-[11px] font-medium px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                  Super Admin required to provision or manage brokers
                </span>
              )}
            </div>

            {/* Search & Filters */}
            <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search by name, email, or phone..."
                className="w-full md:w-72 px-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="flex flex-wrap gap-2 items-center">
                {["All", "broker", "investor", "business_owner", "admin", "super_admin"].map((roleOpt) => (
                  <button
                    key={roleOpt}
                    type="button"
                    onClick={() => setUserRoleFilter(roleOpt)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold capitalize transition-colors ${
                      userRoleFilter === roleOpt
                        ? "bg-navy-900 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {roleOpt === "All" ? "All Roles" : roleOpt.replace("_", " ")}
                  </button>
                ))}
                <select
                  value={userStatusFilter}
                  onChange={(e) => setUserStatusFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-semibold border border-slate-200 bg-white text-slate-700"
                >
                  <option value="All">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="pending_verification">Pending Verification</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-sm">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase font-semibold">
                  <tr>
                    <th className="px-6 py-3 text-left">User</th>
                    <th className="px-6 py-3 text-left">Phone</th>
                    <th className="px-6 py-3 text-left">Role</th>
                    <th className="px-6 py-3 text-left">Status</th>
                    <th className="px-6 py-3 text-left">Registered</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-8 text-center text-slate-400">
                        No users match your search or filter criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const isSelf = u._id === user?._id;
                      const isBroker = u.role === "broker";
                      return (
                        <tr key={u._id} className="hover:bg-slate-50">
                          <td className="px-6 py-4 font-semibold text-navy-900">
                            {u.fullName}
                            <span className="block text-slate-400 font-normal">{u.email}</span>
                          </td>
                          <td className="px-6 py-4 text-slate-600">{u.phone || "—"}</td>
                          <td className="px-6 py-4 capitalize font-medium">{u.role.replace("_", " ")}</td>
                          <td className="px-6 py-4">
                            <StatusBadge status={u.status} />
                          </td>
                          <td className="px-6 py-4 text-slate-500">{formatDate(u.createdAt)}</td>
                          <td className="px-6 py-4 text-right">
                            {isSuperAdmin && isBroker && !isSelf ? (
                              u.status === "active" ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBrokerStatusTarget({ user: u, nextStatus: "suspended" })
                                  }
                                  className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold border border-rose-200 transition-colors"
                                >
                                  Deactivate
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBrokerStatusTarget({ user: u, nextStatus: "active" })
                                  }
                                  className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold border border-emerald-200 transition-colors"
                                >
                                  Activate
                                </button>
                              )
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {isSelf ? "Current session" : "Protected"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Provision Broker Modal */}
            {isBrokerModalOpen && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-6 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div>
                      <h4 className="text-base font-bold text-navy-900">Provision New Broker</h4>
                      <p className="text-xs text-slate-500">
                        Creates a dedicated broker account without modifying existing users.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsBrokerModalOpen(false)}
                      className="text-slate-400 hover:text-slate-700 text-sm font-bold"
                    >
                      ✕
                    </button>
                  </div>

                  {brokerFormError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
                      {brokerFormError}
                    </div>
                  )}

                  <form onSubmit={handleCreateBroker} className="space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Full Name *</label>
                      <input
                        type="text"
                        required
                        value={brokerForm.fullName}
                        onChange={(e) => setBrokerForm((p) => ({ ...p, fullName: e.target.value }))}
                        placeholder="e.g. Aarav Mehta"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Email Address *</label>
                      <input
                        type="email"
                        required
                        value={brokerForm.email}
                        onChange={(e) => setBrokerForm((p) => ({ ...p, email: e.target.value }))}
                        placeholder="broker@dealbranzo.cv"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Phone Number *</label>
                      <input
                        type="tel"
                        required
                        value={brokerForm.phone}
                        onChange={(e) => setBrokerForm((p) => ({ ...p, phone: e.target.value }))}
                        placeholder="+91 98765 43210"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-900"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Account Status</label>
                        <select
                          value={brokerForm.status}
                          onChange={(e) => setBrokerForm((p) => ({ ...p, status: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-900 bg-white"
                        >
                          <option value="active">Active</option>
                          <option value="pending_verification">Pending Verification</option>
                          <option value="suspended">Suspended</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Credential Setup</label>
                        <select
                          value={brokerForm.setupMode}
                          onChange={(e) =>
                            setBrokerForm((p) => ({
                              ...p,
                              setupMode: e.target.value as "invite" | "password",
                            }))
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-900 bg-white"
                        >
                          <option value="invite">Send Setup Invite</option>
                          <option value="password">Set Initial Password</option>
                        </select>
                      </div>
                    </div>

                    {brokerForm.setupMode === "password" && (
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Initial Password (min 8 chars) *
                        </label>
                        <input
                          type="password"
                          required
                          minLength={8}
                          value={brokerForm.password}
                          onChange={(e) => setBrokerForm((p) => ({ ...p, password: e.target.value }))}
                          placeholder="Strong temporary password"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-900"
                        />
                      </div>
                    )}

                    <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setIsBrokerModalOpen(false)}
                        className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={brokerActionLoading}
                        className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50"
                      >
                        {brokerActionLoading ? "Provisioning..." : "Create Broker"}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {/* Activate / Deactivate Broker Confirmation Modal */}
            {brokerStatusTarget && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-6 space-y-4">
                  <h4 className="text-base font-bold text-navy-900">
                    {brokerStatusTarget.nextStatus === "suspended"
                      ? "Deactivate Broker Account?"
                      : "Activate Broker Account?"}
                  </h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {brokerStatusTarget.nextStatus === "suspended"
                      ? `Deactivating ${brokerStatusTarget.user.fullName} (${brokerStatusTarget.user.email}) will immediately revoke their protected access and remove them from new assignment dropdowns while preserving historical deal assignments.`
                      : `Activating ${brokerStatusTarget.user.fullName} (${brokerStatusTarget.user.email}) will restore their protected broker access and make them eligible in the Applications Pipeline assignment dropdown.`}
                  </p>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setBrokerStatusTarget(null)}
                      className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={brokerActionLoading}
                      onClick={handleConfirmBrokerStatus}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-50 ${
                        brokerStatusTarget.nextStatus === "suspended"
                          ? "bg-rose-600 hover:bg-rose-700"
                          : "bg-emerald-600 hover:bg-emerald-700"
                      }`}
                    >
                      {brokerActionLoading
                        ? "Updating..."
                        : brokerStatusTarget.nextStatus === "suspended"
                        ? "Confirm Deactivate"
                        : "Confirm Activate"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* TAB 6: AUDIT TRAIL */}
      {activeTab === "audit" && (
        <div className="space-y-6">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-lg font-bold text-navy-900">System Audit Trail</h3>
            <p className="text-xs text-slate-500">Immutable record of critical status changes and approvals</p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="divide-y divide-slate-100 text-xs">
              {auditLogs.map((log) => (
                <div key={log._id} className="p-4 flex items-center justify-between hover:bg-slate-50">
                  <div className="space-y-0.5">
                    <span className="font-bold text-navy-900">{log.action}</span>
                    <span className="text-slate-400 block">
                      Actor: {log.actorEmail} ({log.actorRole}) • Entity: {log.entityType}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400">{formatDate(log.createdAt)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: SETTINGS */}
      {activeTab === "settings" && (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 space-y-6 max-w-xl shadow-sm">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-lg font-bold text-navy-900">Platform & Brokerage Policies</h3>
            <p className="text-xs text-slate-500">Configure default brokerage fee economics and compliance rules</p>
          </div>

          <div className="space-y-4 text-xs">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Default Brokerage Commission</label>
              <input
                type="text"
                disabled
                value={`${(settings?.defaultCommissionRate || 0.05) * 100}% of Franchise Deal Capital`}
                className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-slate-700 font-medium"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">Jurisdiction Governance</label>
              <input
                type="text"
                disabled
                value="Global / Dual Mode (US FTC 23-Item & India FIM/Contract Framework)"
                className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-slate-700 font-medium"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">NDA Requirement</label>
              <input
                type="text"
                disabled
                value="Mandatory before direct investor contact disclosure"
                className="w-full px-3 py-2 bg-slate-50 border rounded-lg text-slate-700 font-medium"
              />
            </div>
          </div>
        </div>
      )}

      {/* Create Lead Modal */}
      {isLeadModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-8 shadow-2xl border border-slate-200 space-y-6">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h3 className="text-lg font-bold text-navy-900">Register CRM Lead</h3>
              <button
                onClick={() => setIsLeadModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 text-lg font-bold"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleCreateLead} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-medium mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={leadForm.fullName}
                  onChange={(e) => setLeadForm({ ...leadForm, fullName: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Email *</label>
                  <input
                    type="email"
                    required
                    value={leadForm.email}
                    onChange={(e) => setLeadForm({ ...leadForm, email: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Phone *</label>
                  <input
                    type="tel"
                    required
                    value={leadForm.phone}
                    onChange={(e) => setLeadForm({ ...leadForm, phone: e.target.value })}
                    className="w-full px-3 py-2 border rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-medium mb-1">Company / Group</label>
                <input
                  type="text"
                  value={leadForm.company}
                  onChange={(e) => setLeadForm({ ...leadForm, company: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-medium mb-1">Internal Broker Notes</label>
                <textarea
                  rows={2}
                  value={leadForm.internalNotes}
                  onChange={(e) => setLeadForm({ ...leadForm, internalNotes: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsLeadModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-100 text-slate-600 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                >
                  Save Lead
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Franchise Listing Review / Confirmation Modal */}
      {franchiseReviewModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-7 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex justify-between items-start border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-bold text-navy-900">
                  {franchiseReviewModal.mode === "APPROVE_ONLY"
                    ? "Confirm Listing Approval"
                    : franchiseReviewModal.mode === "APPROVE_PUBLISH"
                    ? "Confirm Approval & Marketplace Publication"
                    : franchiseReviewModal.mode === "PUBLISH_NOW"
                    ? "Publish Approved Listing"
                    : franchiseReviewModal.mode === "REQUEST_CORRECTIONS"
                    ? "Request Listing Corrections"
                    : "Reject Franchise Listing"}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {franchiseReviewModal.listing.brandName} —{" "}
                  {franchiseReviewModal.listing.opportunityTitle || "Franchise Opportunity"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFranchiseReviewModal(null)}
                className="text-slate-400 hover:text-slate-600 text-lg font-bold"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleConfirmFranchiseAction} className="space-y-4 text-xs">
              {(franchiseReviewModal.mode === "APPROVE_ONLY" ||
                franchiseReviewModal.mode === "APPROVE_PUBLISH" ||
                franchiseReviewModal.mode === "PUBLISH_NOW") && (
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1.5">
                  <p className="font-bold">
                    {franchiseReviewModal.mode === "APPROVE_ONLY"
                      ? "Approve listing without publishing yet?"
                      : "Approve and make this opportunity visible to investors?"}
                  </p>
                  <p className="text-emerald-800">
                    {franchiseReviewModal.mode === "APPROVE_ONLY"
                      ? "The listing will move to APPROVED status. Either the brand owner or an admin can publish it to the marketplace afterward."
                      : "The listing will immediately enter PUBLISHED status, appear in the public Franchise Marketplace, and become eligible for investor matching."}
                  </p>
                </div>
              )}

              {(franchiseReviewModal.mode === "REQUEST_CORRECTIONS" ||
                franchiseReviewModal.mode === "REJECT") && (
                <div>
                  <label className="block text-slate-700 font-semibold mb-1.5">
                    {franchiseReviewModal.mode === "REJECT"
                      ? "Rejection Reason (Required) *"
                      : "Required Correction Notes (Required) *"}
                  </label>
                  <textarea
                    rows={4}
                    required
                    placeholder={
                      franchiseReviewModal.mode === "REJECT"
                        ? "Explain why this franchise listing does not meet compliance or platform requirements..."
                        : "Specify exact updates needed (e.g., franchise fee breakdown, FDD disclosures, territory clarity)..."
                    }
                    value={franchiseReviewReason}
                    onChange={(e) => {
                      setFranchiseReviewReason(e.target.value);
                      if (franchiseReviewError) setFranchiseReviewError(null);
                    }}
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              {franchiseReviewError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {franchiseReviewError}
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={franchiseReviewSubmitting}
                  onClick={() => setFranchiseReviewModal(null)}
                  className="px-4 py-2 rounded-lg bg-slate-100 text-slate-600 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={franchiseReviewSubmitting}
                  className={`px-5 py-2 rounded-lg text-white font-semibold disabled:opacity-60 ${
                    franchiseReviewModal.mode === "REJECT"
                      ? "bg-rose-600 hover:bg-rose-700"
                      : franchiseReviewModal.mode === "REQUEST_CORRECTIONS"
                      ? "bg-amber-600 hover:bg-amber-700"
                      : "bg-emerald-600 hover:bg-emerald-700"
                  }`}
                >
                  {franchiseReviewSubmitting
                    ? "Processing..."
                    : franchiseReviewModal.mode === "APPROVE_ONLY"
                    ? "Confirm Approve Only"
                    : franchiseReviewModal.mode === "APPROVE_PUBLISH"
                    ? "Confirm Approve & Publish"
                    : franchiseReviewModal.mode === "PUBLISH_NOW"
                    ? "Confirm Publish Now"
                    : franchiseReviewModal.mode === "REQUEST_CORRECTIONS"
                    ? "Send Correction Request"
                    : "Confirm Reject"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
