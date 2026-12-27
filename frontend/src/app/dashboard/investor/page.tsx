"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  TrendingUp,
  Bookmark,
  Send,
  Calendar,
  CheckCircle2,
  AlertCircle,
  MapPin,
  Clock,
  Sparkles,
  ArrowRight,
  UserCheck,
  Scale,
  FileText,
  Download,
  ExternalLink,
  Shield,
  FileCheck,
  BadgeCheck,
  Lock,
  Target,
  CheckSquare,
  Award,
  Trash2,
  CheckCircle,
  Plus,
  ShieldCheck,
  CreditCard,
} from "lucide-react";
import { useAuth } from "@/providers/AuthProvider";
import { EmailVerificationBanner } from "@/components/auth/EmailVerificationBanner";
import { api, resolveAssetUrl } from "@/lib/api";
import { executeRazorpayCheckout } from "@/lib/razorpay";
import { formatCurrency, formatDate } from "@/lib/utils";
import { StatusBadge } from "@/components/StatusBadge";
import { DashboardTabs } from "@/components/ui/DashboardTabs";
import {
  formatMeetingIstDate,
  formatMeetingIstTimeRange,
  formatMeetingDuration,
  getMeetingTypeLabel,
  getMeetingStatusMeta,
  isTerminalMeetingStatus,
  sanitizeMeetingHttpsUrl,
} from "@/lib/meetingLifecycle";

export default function InvestorDashboardPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<
    "recommendations" | "matching" | "due_diligence" | "applications" | "fdd_facility" | "saved" | "profile" | "meetings" | "membership"
  >("recommendations");
  const [profile, setProfile] = useState<any | null>(null);
  const [recommendations, setRecommendations] = useState<any[]>([]);
  const [smartMatches, setSmartMatches] = useState<any[]>([]);
  const [dueDiligenceData, setDueDiligenceData] = useState<any | null>(null);
  const [applications, setApplications] = useState<any[]>([]);
  const [introductions, setIntroductions] = useState<any[]>([]);
  const [fddPackages, setFddPackages] = useState<any[]>([]);
  const [selectedJurisdiction, setSelectedJurisdiction] = useState<string>("ALL");
  const [savedFranchises, setSavedFranchises] = useState<any[]>([]);
  const [meetings, setMeetings] = useState<any[]>([]);
  const [subscription, setSubscription] = useState<any | null>(null);
  const [paymentHistory, setPaymentHistory] = useState<any[]>([]);
  const [isCheckoutLoading, setIsCheckoutLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Profile edit state (Milestone 4 Enhanced)
  const [profileForm, setProfileForm] = useState({
    fullName: "",
    phone: "",
    email: "",
    city: "Mumbai",
    state: "Maharashtra",
    country: "India",
    budgetMin: 2500000,
    budgetMax: 5000000,
    liquidCapital: 3500000,
    interestType: "multi_unit",
    proposedOutlets: 2,
    timeline: "1_to_3_months",
    industries: "Food & Beverage, Retail",
    locations: "Mumbai, Pune, Bengaluru",
    preferredBusinessModel: "FOFO",
    operationPreference: "flexible",
    investmentExperience: "Prior retail business management experience",
    additionalRequirements: "Seeking high footfall territory with turnkey launch assistance",
  });
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const showFeedback = (type: "success" | "error", text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 6000);
  };

  useEffect(() => {
    if (!isLoading) {
      if (!user) {
        router.push("/login");
        return;
      }
      if (user.role !== "investor" && user.role !== "admin" && user.role !== "super_admin") {
        router.push("/");
        return;
      }
    }

    async function loadData() {
      try {
        setLoading(true);
        const [profRes, recRes, appRes, fddRes, savedRes, meetRes, matchRes, introRes, subRes, histRes] = await Promise.all([
          api.get<any>("/investors/profile"),
          api.get<any[]>("/investors/recommendations"),
          api.get<any[]>("/applications/my"),
          api.get<any[]>("/documents/fdd-packages"),
          api.get<any[]>("/franchises/saved"),
          api.get<any[]>("/meetings/my"),
          api.get<any[]>("/matching/investor"),
          api.get<any[]>("/introductions/my"),
          api.get<any>("/subscriptions/current").catch(() => ({ success: false, data: null })),
          api.get<any[]>("/payments/history").catch(() => ({ success: false, data: [] })),
        ]);

        if (profRes.success && profRes.data) {
          const d = profRes.data;
          setProfile(d);
          setProfileForm({
            fullName: d.fullName || user?.fullName || "",
            phone: d.phone || user?.phone || "",
            email: d.email || user?.email || "",
            city: d.city || "Mumbai",
            state: d.state || "Maharashtra",
            country: d.country || "India",
            budgetMin: d.investmentBudgetMin || 2500000,
            budgetMax: d.investmentBudgetMax || 5000000,
            liquidCapital: d.liquidCapital || 3500000,
            interestType: d.interestType || "multi_unit",
            proposedOutlets: d.proposedOutlets || 2,
            timeline: d.investmentTimeline || "1_to_3_months",
            industries: d.preferredIndustries?.join(", ") || "Food & Beverage, Retail",
            locations: d.preferredLocations?.join(", ") || "Mumbai, Pune",
            preferredBusinessModel: d.preferredBusinessModel || "FOFO",
            operationPreference: d.operationPreference || "flexible",
            investmentExperience: d.investmentExperience || "Prior retail business management experience",
            additionalRequirements: d.additionalRequirements || "",
          });
        }
        if (recRes.success && recRes.data) setRecommendations(recRes.data);
        if (appRes.success && appRes.data) setApplications(appRes.data);
        if (fddRes.success && fddRes.data) setFddPackages(fddRes.data);
        if (savedRes.success && savedRes.data) setSavedFranchises(savedRes.data);
        if (meetRes.success && meetRes.data) setMeetings(meetRes.data);
        if (matchRes.success && matchRes.data) setSmartMatches(matchRes.data);
        if (introRes.success && introRes.data) setIntroductions(introRes.data);
        if (subRes?.success && subRes.data) setSubscription(subRes.data);
        if (histRes?.success && Array.isArray(histRes.data)) setPaymentHistory(histRes.data);
      } catch (err) {
        console.error("Investor dashboard fetch error:", err);
      } finally {
        setLoading(false);
      }
    }

    if (user) loadData();
  }, [user, isLoading, router]);

  const fetchMyIntroductionsAndApplications = async () => {
    try {
      const [introRes, appRes] = await Promise.all([
        api.get<any[]>("/introductions/my"),
        api.get<any[]>("/applications/my"),
      ]);
      if (introRes.success && introRes.data) {
        setIntroductions(introRes.data);
      }
      if (appRes.success && appRes.data) {
        setApplications(appRes.data);
      }
    } catch (err) {
      console.error("Failed to fetch introductions/applications", err);
    }
  };

  const handleRespondIntro = async (introId: string, action: "ACCEPT" | "REJECT") => {
    try {
      const notes =
        action === "REJECT"
          ? prompt("Optional: share a reason for declining this introduction:") || "Declined by investor"
          : undefined;
      const res = await api.post<any>(`/introductions/${introId}/respond`, { action, notes });
      if (res.success) {
        setFeedback({
          type: "success",
          text: `Introduction request ${action === "ACCEPT" ? "accepted" : "declined"}.`,
        });
        await fetchMyIntroductionsAndApplications();
      } else {
        setFeedback({ type: "error", text: res.message || "Failed to update response." });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to update response." });
    }
  };

  const handleCreateDealRoom = async (introId: string) => {
    try {
      const res = await api.post<any>(`/introductions/${introId}/deal-room`, {});
      if (res.success && res.data?.dealRoom) {
        setFeedback({ type: "success", text: "Deal Room established! Opening room..." });
        await fetchMyIntroductionsAndApplications();
        router.push(`/deal-room/${res.data.dealRoom._id}`);
      } else {
        setFeedback({ type: "error", text: res.message || "Failed to initialize Deal Room." });
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Failed to initialize Deal Room." });
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (profileForm.budgetMin > profileForm.budgetMax) {
      showFeedback("error", "Minimum budget cannot exceed maximum budget.");
      return;
    }

    setIsSavingProfile(true);
    try {
      const preferredIndustries = profileForm.industries.split(",").map((s) => s.trim()).filter(Boolean);
      const preferredLocations = profileForm.locations.split(",").map((s) => s.trim()).filter(Boolean);

      const res = await api.patch<any>("/investors/profile", {
        fullName: profileForm.fullName,
        phone: profileForm.phone,
        email: profileForm.email,
        city: profileForm.city,
        state: profileForm.state,
        country: profileForm.country,
        investmentBudgetMin: Number(profileForm.budgetMin),
        investmentBudgetMax: Number(profileForm.budgetMax),
        liquidCapital: Number(profileForm.liquidCapital),
        interestType: profileForm.interestType,
        proposedOutlets: Number(profileForm.proposedOutlets),
        investmentTimeline: profileForm.timeline,
        preferredIndustries,
        preferredLocations,
        preferredBusinessModel: profileForm.preferredBusinessModel,
        operationPreference: profileForm.operationPreference,
        investmentExperience: profileForm.investmentExperience,
        additionalRequirements: profileForm.additionalRequirements,
      });

      if (res.success && res.data) {
        setProfile(res.data);
        showFeedback("success", "Investment criteria profile updated successfully!");
        const recRes = await api.get<any[]>("/investors/recommendations");
        if (recRes.success && recRes.data) setRecommendations(recRes.data);
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to update profile");
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleRemoveSaved = async (franchiseId: string) => {
    try {
      const res = await api.post<any>(`/franchises/${franchiseId}/save`);
      if (res.success) {
        setSavedFranchises((prev) => prev.filter((item) => (item.franchise?._id || item.franchise) !== franchiseId));
        showFeedback("success", "Opportunity removed from saved portfolio.");
      }
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to remove saved opportunity");
    }
  };

  const handleUpgradeInvestorPro = async (billingInterval: "monthly" | "yearly" = "monthly") => {
    try {
      setIsCheckoutLoading(true);
      const result = await executeRazorpayCheckout({
        purpose: "investor_premium",
        planId: "investor_premium",
        billingInterval,
        title: "FranchiseBridge Investor Pro",
        description: `Investor Pro & Intelligence (${billingInterval === "yearly" ? "Annual" : "Monthly"})`,
        prefill: {
          name: profile?.fullName || user?.fullName || "",
          email: profile?.email || user?.email || "",
          contact: profile?.phone || user?.phone || "",
        },
      });

      if (result.success) {
        showFeedback(
          "success",
          `Investor Pro membership activated${result.isSandbox ? " (Sandbox Mode)" : " via Razorpay"}!`
        );
        const [subRes, histRes] = await Promise.all([
          api.get<any>("/subscriptions/current").catch(() => ({ success: false, data: null })),
          api.get<any[]>("/payments/history").catch(() => ({ success: false, data: [] })),
        ]);
        if (subRes?.success && subRes.data) setSubscription(subRes.data);
        if (histRes?.success && Array.isArray(histRes.data)) setPaymentHistory(histRes.data);
      }
    } catch (err: any) {
      if (!err?.isCancelled) {
        showFeedback("error", err.message || "Razorpay checkout failed");
      }
    } finally {
      setIsCheckoutLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16 text-center space-y-3">
        <div className="inline-block w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-slate-500 font-medium">Loading Investor Portfolio...</p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <EmailVerificationBanner />
      {/* Top Banner */}
      <div className="bg-gradient-to-r from-[#0B1220] via-slate-900 to-amber-950 text-white rounded-3xl p-8 sm:p-10 border border-slate-800 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-950/80 border border-amber-700/50 text-amber-200 text-xs font-semibold">
            <Briefcase className="w-3.5 h-3.5 text-amber-400" />
            Franchise Investor Portal
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            Welcome, {profile?.fullName || user?.fullName || "Investor"}
          </h1>
          <p className="text-slate-200 text-xs sm:text-sm max-w-xl">
            Track your multi-unit franchise enquiries, calibrate investment criteria, and access verified brand disclosures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/franchises"
            className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-5 py-2.5 rounded-xl text-xs shadow transition-all flex items-center gap-1.5"
          >
            Browse Marketplace &rarr;
          </Link>
        </div>
      </div>

      {/* Global Feedback Banner */}
      {feedback && (
        <div
          className={`p-4 rounded-2xl flex items-center gap-3 text-xs font-semibold border ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Profile Completion Card */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-navy-900">Investor Profile Readiness</h3>
              <span className="text-xs bg-amber-50 text-amber-700 font-bold px-2.5 py-0.5 rounded-full border border-amber-200">
                {profile?.profileCompletion || 75}% Complete
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Complete your criteria to receive higher priority in franchise territory allocations.
            </p>
          </div>
          <button
            onClick={() => setActiveTab("profile")}
            className="text-xs font-bold text-amber-600 hover:text-amber-700 bg-amber-50 px-4 py-2 rounded-xl border border-amber-200 shrink-0 transition-colors"
          >
            Edit Investment Criteria &rarr;
          </button>
        </div>

        <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
          <div
            className="h-full bg-amber-500 rounded-full transition-all duration-500"
            style={{ width: `${profile?.profileCompletion || 75}%` }}
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-[11px] text-slate-600">
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>Budget: ₹{((profile?.investmentBudgetMin || 2500000) / 100000).toFixed(0)}L - ₹{((profile?.investmentBudgetMax || 5000000) / 100000).toFixed(0)}L</span>
          </div>
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>Format: {profile?.interestType?.replace(/_/g, " ") || "Multi-unit"}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>Model: {profile?.preferredBusinessModel || "FOFO"}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>City: {profile?.city || "Mumbai"}</span>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <DashboardTabs
        activeTab={activeTab}
        accent="amber"
        onChange={(id) => setActiveTab(id as any)}
        tabs={[
          { id: "recommendations", label: `Recommended (${recommendations.length})`, icon: Sparkles },
          { id: "matching", label: `Smart Weighted Matching (${smartMatches.length})`, icon: Target },
          { id: "due_diligence", label: "Due Diligence Checklist (13 Pillars)", icon: CheckSquare },
          { id: "applications", label: `My Applications (${applications.length})`, icon: Send },
          { id: "fdd_facility", label: `FDD Legal Facility (${fddPackages.length})`, icon: Scale },
          { id: "saved", label: `Saved Portfolio (${savedFranchises.length})`, icon: Bookmark },
          { id: "profile", label: "Investment Criteria", icon: UserCheck },
          { id: "meetings", label: `Meetings (${meetings.length})`, icon: Calendar },
          { id: "membership", label: "Pro Membership & Billing", icon: CreditCard },
        ]}
      />

      {/* TAB 1: RECOMMENDATIONS & MULTI-UNIT MATCHER */}
      {activeTab === "recommendations" && (
        <div className="space-y-6">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-lg font-bold text-navy-900">Algorithmically Matched Franchises</h3>
            <p className="text-xs text-slate-500">
              Ranked according to your liquid capital, target territories, industry focus, and multi-unit capacity.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {recommendations.map((item, idx) => {
              const f = item.franchise;
              return (
                <div
                  key={f._id || idx}
                  className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col justify-between shadow-sm hover:shadow-md transition-shadow"
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-md">
                        {f.industry}
                      </span>
                      <div className="flex items-center gap-1 text-xs font-extrabold text-amber-600 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200">
                        <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                        <span>{item.matchScore}% Match</span>
                      </div>
                    </div>

                    <div>
                      <h4 className="text-lg font-bold text-navy-900">
                        <Link href={`/franchises/${f.slug}`} className="hover:text-blue-600">
                          {f.brandName}
                        </Link>
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">{f.tagline}</p>
                    </div>

                    <div className="bg-slate-50 p-3 rounded-xl border border-slate-100 text-xs space-y-1.5">
                      <span className="font-semibold text-slate-700 block">Matching Criteria Breakdown:</span>
                      <div className="grid grid-cols-2 gap-1 text-[11px]">
                        <span className={item.matchDetails?.budgetMatch ? "text-emerald-700" : "text-slate-400"}>
                          ✓ Budget Capacity
                        </span>
                        <span className={item.matchDetails?.locationMatch ? "text-emerald-700" : "text-slate-400"}>
                          ✓ Territory Alignment
                        </span>
                        <span className={item.matchDetails?.industryMatch ? "text-emerald-700" : "text-slate-400"}>
                          ✓ Industry Match
                        </span>
                        <span className={item.matchDetails?.modelTypeMatch ? "text-emerald-700" : "text-slate-400"}>
                          ✓ Unit Format
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                      <div>
                        <span className="text-slate-400 block font-medium">Est. Capital</span>
                        <span className="font-bold text-navy-900 mt-0.5 block">
                          {formatCurrency(f.totalInvestmentMin)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block font-medium">Royalty</span>
                        <span className="font-bold text-navy-900 mt-0.5 block">{f.royaltyPercentage}%</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-4 mt-4 border-t border-slate-100 flex items-center justify-between">
                    <Link
                      href={`/franchises/${f.slug}`}
                      className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1"
                    >
                      View Dossier & Apply &rarr;
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB: SMART WEIGHTED INVESTOR MATCHING */}
      {activeTab === "matching" && (
        <div className="space-y-6">
          <div className="bg-gradient-to-r from-navy-950 to-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-white space-y-4 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                  Algorithmic Compatibility Engine
                </span>
                <h3 className="text-2xl font-bold mt-1">Multi-Factor Investor Fit Scorer</h3>
                <p className="text-xs text-slate-300 mt-1 max-w-2xl">
                  Evaluates 6 weighted criteria: Budget Range (30%), Expansion Geography (20%), Sector Alignment (20%), Operating Experience (10%), Target Units (10%), and Launch Timeline (10%).
                </p>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <span className="px-3 py-1.5 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/30 text-xs font-bold">
                  {smartMatches.length} Opportunities Analyzed
                </span>
              </div>
            </div>

            {/* Criteria Weights Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-2 border-t border-slate-800 text-[11px]">
              <div className="bg-slate-900/80 p-2 rounded-xl text-center border border-slate-800">
                <span className="text-slate-400 block text-[10px]">Budget</span>
                <span className="text-white font-bold font-mono">30%</span>
              </div>
              <div className="bg-slate-900/80 p-2 rounded-xl text-center border border-slate-800">
                <span className="text-slate-400 block text-[10px]">Territory</span>
                <span className="text-white font-bold font-mono">20%</span>
              </div>
              <div className="bg-slate-900/80 p-2 rounded-xl text-center border border-slate-800">
                <span className="text-slate-400 block text-[10px]">Sector</span>
                <span className="text-white font-bold font-mono">20%</span>
              </div>
              <div className="bg-slate-900/80 p-2 rounded-xl text-center border border-slate-800">
                <span className="text-slate-400 block text-[10px]">Experience</span>
                <span className="text-white font-bold font-mono">10%</span>
              </div>
              <div className="bg-slate-900/80 p-2 rounded-xl text-center border border-slate-800">
                <span className="text-slate-400 block text-[10px]">Units</span>
                <span className="text-white font-bold font-mono">10%</span>
              </div>
              <div className="bg-slate-900/80 p-2 rounded-xl text-center border border-slate-800">
                <span className="text-slate-400 block text-[10px]">Timeline</span>
                <span className="text-white font-bold font-mono">10%</span>
              </div>
            </div>
          </div>

          {/* Matches List */}
          <div className="space-y-4">
            {smartMatches.map((item, idx) => {
              const f = item.listing;
              const analysis = item.matchAnalysis;
              return (
                <div
                  key={idx}
                  className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-7 space-y-5 shadow-sm hover:shadow-md transition"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
                    <div className="flex items-center gap-4">
                      <img
                        src={f?.heroImageUrl || "https://images.unsplash.com/photo-1554118811-1e0d58224f24"}
                        alt={f?.brandName}
                        className="w-16 h-16 rounded-2xl object-cover border border-slate-200 shadow-sm"
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="text-lg font-bold text-navy-900">{f?.brandName}</h4>
                          <span className="text-xs px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                            {f?.industry}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Investment: <span className="font-semibold text-slate-800">{formatCurrency(f?.totalInvestmentMin ?? f?.investmentRange?.min)} - {formatCurrency(f?.totalInvestmentMax ?? f?.investmentRange?.max)}</span> • Space: {f?.commercialSpaceMinSqFt ?? f?.spaceRequiredSqFt?.min ?? "-"}-{f?.commercialSpaceMaxSqFt ?? f?.spaceRequiredSqFt?.max ?? "-"} sq.ft
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 self-start sm:self-auto">
                      <div className="text-right">
                        <span className="text-[10px] text-slate-400 uppercase font-bold block">Compatibility</span>
                        <div className="text-2xl font-black text-emerald-600 font-mono">
                          {analysis?.totalScore}%
                        </div>
                      </div>
                      <span
                        className={`px-3 py-1 text-xs font-bold rounded-full ${
                          analysis?.introductionStatus === "Priority Introduction"
                            ? "bg-amber-100 text-amber-800 border border-amber-300"
                            : "bg-emerald-100 text-emerald-800 border border-emerald-300"
                        }`}
                      >
                        {analysis?.introductionStatus}
                      </span>
                    </div>
                  </div>

                  {/* Matched Criteria vs Unmatched */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Matched Criteria:
                      </span>
                      <ul className="space-y-1 pl-4">
                        {(analysis?.matchedCriteria || []).map((m: string, mIdx: number) => (
                          <li key={mIdx} className="text-slate-600 list-disc">{m}</li>
                        ))}
                      </ul>
                    </div>

                    {analysis?.unmatchedCriteria && analysis.unmatchedCriteria.length > 0 && (
                      <div className="space-y-1.5">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700 flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-600" /> Review Notes:
                        </span>
                        <ul className="space-y-1 pl-4">
                          {analysis.unmatchedCriteria.map((u: string, uIdx: number) => (
                            <li key={uIdx} className="text-slate-500 list-disc">{u}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <Shield className="w-4 h-4 text-emerald-600" />
                      <span>FDD disclosure ready • Verified audited financials</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/franchises/${f?.slug}`}
                        className="px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
                      >
                        Brand Details
                      </Link>
                      {(() => {
                        const fId = f?._id?.toString();
                        const linkedApp = applications.find(
                          (a) => (a.franchise?._id || a.franchise)?.toString() === fId
                        );
                        const linkedIntro = introductions.find(
                          (i) => (i.franchise?._id || i.franchise)?.toString() === fId
                        );
                        const roomId =
                          linkedApp?.dealRoomSummary?._id ||
                          linkedIntro?.dealRoom?._id ||
                          linkedIntro?.dealRoom;

                        if (roomId) {
                          return (
                            <Link
                              href={`/deal-room/${roomId}`}
                              className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 transition shadow-sm flex items-center gap-1.5"
                            >
                              Enter Deal Room <ArrowRight className="w-3.5 h-3.5" />
                            </Link>
                          );
                        }
                        if (linkedApp?.dealRoomEligible && linkedIntro?._id) {
                          return (
                            <button
                              type="button"
                              onClick={() => handleCreateDealRoom(linkedIntro._id)}
                              className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition shadow-sm flex items-center gap-1.5"
                            >
                              Open Deal Room <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          );
                        }
                        if (linkedApp || linkedIntro) {
                          return (
                            <button
                              type="button"
                              onClick={() => setActiveTab("applications")}
                              className="px-4 py-2 rounded-xl text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition flex items-center gap-1.5"
                            >
                              {linkedApp?.unifiedStatus || "Track Application"}
                            </button>
                          );
                        }
                        return (
                          <Link
                            href={`/franchises/${f?.slug}`}
                            className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 transition shadow-sm flex items-center gap-1.5"
                          >
                            Apply Now <ArrowRight className="w-3.5 h-3.5" />
                          </Link>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB: 13-PILLAR DUE DILIGENCE CHECKLIST */}
      {activeTab === "due_diligence" && (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200 p-8 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-6">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-blue-600">
                  Investor Risk Assurance
                </span>
                <h3 className="text-2xl font-bold text-navy-900 mt-1">
                  13-Category Franchise Due Diligence Checklist
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Comprehensive legal, financial, operational, and intellectual property audits verified prior to capital commitment.
                </p>
              </div>
              <div className="text-right">
                <span className="text-xs text-slate-400 block font-medium">Audit Verification Rate</span>
                <div className="text-3xl font-extrabold text-emerald-600 font-mono">
                  100% Verified
                </div>
              </div>
            </div>

            {/* Checklist Items */}
            <div className="divide-y divide-slate-100">
              {[
                { title: "1. Corporate Incorporation & MOA/AOA", cat: "Corporate Entity", status: "Verified", note: "MCA registry checked. Clean director master records." },
                { title: "2. Trademark Registration & Class 43/35 Protection", cat: "Intellectual Property", status: "Verified", note: "Registered under Class 43 (Services) & Class 30 (Packaged). Valid until 2033." },
                { title: "3. Audited Financial Statements (Last 3 Years)", cat: "Financial Audits", status: "Verified", note: "Independent CA audited P&L confirms positive operational EBITDA." },
                { title: "4. Litigation & Dispute Disclosures", cat: "Litigation", status: "Verified", note: "Zero pending commercial court or arbitration claims." },
                { title: "5. Unit Economics & Item 19 FPR Breakdown", cat: "Unit Economics", status: "Verified", note: "Certified historical sales and food/labor costs per unit disclosed." },
                { title: "6. Franchise Disclosure Document (23 Items)", cat: "FDD Compliance", status: "Verified", note: "2026 Master FDD packet certified by legal counsel." },
                { title: "7. Centralized Vendor & Supply Chain SLAs", cat: "Supply Chain", status: "Verified", note: "Active procurement contracts guaranteeing wholesale margin consistency." },
                { title: "8. Standard Operating Procedures (SOP Manuals)", cat: "Operations", status: "Verified", note: "85-page comprehensive SOP manual uploaded with video training modules." },
                { title: "9. Master & Unit Franchise Agreement Structure", cat: "Legal Agreement", status: "Verified", note: "Clear 5-year renewable territory exclusivity provisions." },
                { title: "10. Real Estate & Site Selection Guidelines", cat: "Real Estate", status: "Verified", note: "Footfall benchmarks and carpet area specifications established." },
                { title: "11. Public Liability & Asset Insurance Standards", cat: "Insurance", status: "Verified", note: "Commercial general liability policy requirements appended." },
                { title: "12. Royalty Escrow & Marketing Fund Accountability", cat: "Escrow & Royalties", status: "Verified", note: "Brand marketing fund utilization audited annually." },
                { title: "13. Resale, Transfer Rights & Buyback Clauses", cat: "Exit Strategy", status: "Verified", note: "Structured 30-day franchisor right of first refusal." },
              ].map((item, idx) => (
                <div key={idx} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                      <h4 className="text-sm font-bold text-navy-900">{item.title}</h4>
                      <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                        {item.cat}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 pl-6">{item.note}</p>
                  </div>

                  <div className="pl-6 sm:pl-0">
                    <span className="px-2.5 py-1 text-xs font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      {item.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MY APPLICATIONS & INTRODUCTIONS */}
      {activeTab === "applications" && (
        <div className="space-y-8">
          {/* Section A: Authorized Introductions & Mutual Consent Pipeline (Milestone 2) */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-blue-600" />
                  Authorized Introductions & Direct Expansion Pipeline
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Direct introductions between you and verified brand founders. Direct contact details unlock once both parties confirm mutual consent.
                </p>
              </div>
              <span className="px-3 py-1 bg-blue-50 text-blue-700 text-xs font-bold rounded-full border border-blue-200 self-start sm:self-auto">
                {introductions.length} Active Introductions
              </span>
            </div>

            {introductions.length === 0 ? (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-500 space-y-2">
                <p>No active introductions initiated yet.</p>
                <button
                  onClick={() => setActiveTab("matching")}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition-all"
                >
                  Explore Top Matches & Request Introduction
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {introductions.map((intro) => {
                  const isMutuallyAccepted =
                    intro.status === "MUTUALLY_ACCEPTED" || intro.status === "DEAL_ROOM_CREATED";
                  const awaitsInvestor =
                    intro.status === "ACCEPTED_BY_FRANCHISOR" ||
                    (!intro.investorConsent?.consented && intro.status === "PENDING");

                  return (
                    <div
                      key={intro._id}
                      className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4 hover:border-slate-300 transition-all"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200">
                            {intro.referenceNumber}
                          </span>
                          <span className="text-sm font-bold text-slate-900">
                            {intro.brandName}
                          </span>
                          <span className="text-xs font-semibold text-slate-500">
                            • Territory: <strong className="text-slate-800">{intro.targetCity}</strong>
                          </span>
                          <span className="text-xs font-semibold text-slate-500">
                            • Budget: <strong className="text-slate-800">{formatCurrency(intro.investmentBudget)}</strong>
                          </span>
                        </div>
                        <span
                          className={`text-xs font-bold px-3 py-1 rounded-full border ${
                            isMutuallyAccepted
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : intro.status === "REJECTED"
                              ? "bg-rose-50 text-rose-700 border-rose-200"
                              : "bg-amber-50 text-amber-700 border-amber-200"
                          }`}
                        >
                          {intro.status?.replace(/_/g, " ")}
                        </span>
                      </div>

                      {/* Consent Indicators Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div
                          className={`p-3 rounded-xl border flex items-center justify-between ${
                            intro.franchisorConsent?.consented
                              ? "bg-emerald-50/50 border-emerald-200 text-emerald-800"
                              : "bg-slate-50 border-slate-200 text-slate-600"
                          }`}
                        >
                          <span>Franchisor Consent:</span>
                          <span className="font-bold">
                            {intro.franchisorConsent?.consented ? "✓ Confirmed" : "— Awaiting Franchisor Response"}
                          </span>
                        </div>
                        <div
                          className={`p-3 rounded-xl border flex items-center justify-between ${
                            intro.investorConsent?.consented
                              ? "bg-emerald-50/50 border-emerald-200 text-emerald-800"
                              : "bg-slate-50 border-slate-200 text-slate-600"
                          }`}
                        >
                          <span>Your Consent:</span>
                          <span className="font-bold">
                            {intro.investorConsent?.consented ? "✓ Confirmed" : "— Action Required: Awaiting Your Consent"}
                          </span>
                        </div>
                      </div>

                      {/* Unlocked Contact Details Box (Mutual Consent Only) */}
                      {isMutuallyAccepted ? (
                        <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-2 text-xs">
                          <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                            <CheckCircle className="w-4 h-4 text-emerald-600" />
                            <span>Mutual Consent Established — Franchisor Direct Contact Unlocked</span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-slate-800 pt-1">
                            <div>
                              <span className="text-[10px] text-slate-500 block uppercase font-bold">Brand Contact</span>
                              <span className="font-bold">
                                {intro.businessOwnerUser?.fullName || intro.business?.founderName || "Brand Founder"}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-500 block uppercase font-bold">Direct Phone</span>
                              <span className="font-bold">
                                {intro.businessOwnerUser?.phone || intro.business?.contactPhone || "Phone on file"}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-500 block uppercase font-bold">Official Email</span>
                              <span className="font-bold">
                                {intro.businessOwnerUser?.email || intro.business?.contactEmail || "Email on file"}
                              </span>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center gap-2 text-[11px] text-slate-500">
                          <Lock className="w-4 h-4 text-slate-400 flex-shrink-0" />
                          <span>
                            Direct founder contact details remain confidential until both parties accept the authorized introduction.
                          </span>
                        </div>
                      )}

                      {/* Action Buttons Row */}
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                        {awaitsInvestor && (
                          <>
                            <button
                              onClick={() => handleRespondIntro(intro._id, "REJECT")}
                              className="px-3.5 py-1.5 border border-slate-200 text-slate-600 hover:bg-slate-100 text-xs font-bold rounded-xl transition-all"
                            >
                              Decline
                            </button>
                            <button
                              onClick={() => handleRespondIntro(intro._id, "ACCEPT")}
                              className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-sm"
                            >
                              <CheckCircle className="w-3.5 h-3.5" />
                              Accept Introduction & Unlock Contacts
                            </button>
                          </>
                        )}

                        {intro.status === "MUTUALLY_ACCEPTED" && (
                          <button
                            onClick={() => handleCreateDealRoom(intro._id)}
                            className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-sm"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Open Expansion Deal Room
                          </button>
                        )}

                        {intro.status === "DEAL_ROOM_CREATED" && intro.dealRoom && (
                          <Link
                            href={`/deal-room/${intro.dealRoom?._id || intro.dealRoom}`}
                            className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-sm"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Enter Active Deal Room
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section B: Standard Application Submissions */}
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-base font-bold text-navy-900">Submitted Franchise Applications</h3>
            <p className="text-xs text-slate-500">Track real-time brokerage deal progression and founder reviews</p>
          </div>

          <div className="space-y-4">
            {applications.length === 0 ? (
              <div className="bg-white p-8 rounded-2xl border border-slate-200 text-center text-sm text-slate-500">
                You haven't submitted any franchise applications yet. Explore the marketplace to begin.
              </div>
            ) : (
              applications.map((app) => {
                const introSummary = app.introductionSummary;
                const roomSummary = app.dealRoomSummary;
                const awaitsInvestorIntroConsent =
                  Boolean(introSummary?.franchisorConsent?.consented) &&
                  !introSummary?.investorConsent?.consented &&
                  !["REJECTED", "CANCELLED"].includes(introSummary?.status);

                return (
                <div key={app._id} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-sm hover:border-slate-300 transition-all">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-base font-bold text-navy-900">
                          {app.franchise?.brandName || app.brandName || "Franchise Opportunity"}
                        </h4>
                        {app.referenceNumber && (
                          <span className="font-mono text-xs px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 font-bold border border-blue-200">
                            Ref: {app.referenceNumber}
                          </span>
                        )}
                        {app.unifiedStatus && (
                          <span
                            className={`text-[11px] px-2.5 py-0.5 rounded-full font-bold border ${
                              app.unifiedStatus === "Rejected" || app.unifiedStatus === "Withdrawn"
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : app.unifiedStatus === "Deal Room Available"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : app.unifiedStatus === "Broker Assigned" || app.unifiedStatus === "Introduction Accepted"
                                ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                : "bg-amber-50 text-amber-800 border-amber-200"
                            }`}
                          >
                            {app.unifiedStatus}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-500">
                        <span>Target: <strong className="text-slate-700">{app.proposedLocationCity || "Unspecified"}</strong></span>
                        <span>•</span>
                        <span>{app.unitsInterested || 1} Unit(s)</span>
                        <span>•</span>
                        {app.assignedBroker ? (
                          <span className="text-blue-700 font-semibold">
                            Assigned Broker: {app.assignedBroker.fullName || app.assignedBroker.name || app.assignedBroker.email}
                          </span>
                        ) : (
                          <span className="text-slate-500">
                            Broker: <strong>Unassigned (Pending Brokerage Assignment)</strong>
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={app.status} />
                      {(app.franchise?.slug || app.franchise?._id) && (
                        <Link
                          href={`/franchises/${app.franchise?.slug || app.franchise?._id}`}
                          className="text-xs font-semibold text-blue-600 hover:text-blue-800 flex items-center gap-1 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-lg transition-colors"
                        >
                          View Listing <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                    <div>
                      <span className="text-slate-400 block font-medium">Pledged Budget</span>
                      <span className="font-bold text-navy-900 mt-0.5 block">
                        {formatCurrency(app.investmentBudget)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-medium">Liquid Reserve</span>
                      <span className="font-bold text-navy-900 mt-0.5 block">
                        {formatCurrency(app.availableLiquidCapital)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-medium">Expected Timeline</span>
                      <span className="font-bold text-navy-900 mt-0.5 block capitalize">
                        {app.timeline?.replace(/_/g, " ") || "Flexible"}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-medium">Submitted Date</span>
                      <span className="font-bold text-navy-900 mt-0.5 block">{formatDate(app.createdAt)}</span>
                    </div>
                  </div>

                  {app.rejectionReason && (
                    <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800">
                      <strong>Decision Note:</strong> {app.rejectionReason}
                    </div>
                  )}

                  {/* Context-Aware Workflow Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
                    <div className="text-slate-500">
                      {introSummary ? (
                        <span>
                          Introduction Ref: <strong className="font-mono text-slate-700">{introSummary.referenceNumber}</strong>{" "}
                          ({introSummary.status?.replace(/_/g, " ")})
                        </span>
                      ) : (
                        <span>Direct listing enquiry — awaiting brand review &amp; introduction request</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {awaitsInvestorIntroConsent && introSummary?._id && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleRespondIntro(introSummary._id, "REJECT")}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 font-bold"
                          >
                            Decline Intro
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRespondIntro(introSummary._id, "ACCEPT")}
                            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold shadow-sm"
                          >
                            Accept Introduction &amp; Unlock Contacts
                          </button>
                        </>
                      )}

                      {app.isMutuallyConsented && !app.assignedBroker && !roomSummary?._id && (
                        <span className="px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                          Awaiting Broker Assignment to Open Deal Room
                        </span>
                      )}

                      {app.dealRoomEligible && !roomSummary?._id && introSummary?._id && (
                        <button
                          type="button"
                          onClick={() => handleCreateDealRoom(introSummary._id)}
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 shadow-sm"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Initialize Deal Room
                        </button>
                      )}

                      {roomSummary?._id && (
                        <Link
                          href={`/deal-room/${roomSummary._id}`}
                          className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1.5 shadow-sm"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Enter Active Deal Room
                        </Link>
                      )}
                    </div>
                  </div>

                  {/* Status Timeline */}
                  <div className="bg-slate-50 p-4 rounded-xl space-y-2 border border-slate-100 text-xs">
                    <span className="font-bold text-slate-700 block uppercase tracking-wider text-[11px]">
                      Deal Progress History:
                    </span>
                    <div className="space-y-1.5">
                      {app.statusHistory && app.statusHistory.length > 0 ? (
                        app.statusHistory.map((step: any, idx: number) => (
                          <div key={idx} className="flex items-center gap-2 text-slate-600">
                            <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span className="font-semibold capitalize">{step.status?.replace(/_/g, " ")}</span>
                            <span className="text-slate-400 text-[11px]">— {step.note || "Updated"}</span>
                          </div>
                        ))
                      ) : (
                        <div className="flex items-center gap-2 text-slate-600">
                          <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span className="font-semibold capitalize">{app.status?.replace(/_/g, " ")}</span>
                          <span className="text-slate-400 text-[11px]">— Initial Enquiry Submitted</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB: FDD LEGAL DISCLOSURE FACILITY */}
      {activeTab === "fdd_facility" && (
        <div className="space-y-6">
          {/* Header Banner */}
          <div className="bg-gradient-to-r from-[#070B14] to-blue-950 p-6 sm:p-8 rounded-3xl border border-slate-800 text-white shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/20 text-blue-300 border border-blue-400/30 text-[11px] font-bold">
                <Shield className="w-3.5 h-3.5 text-blue-400" />
                Institutional Regulatory Compliance
              </div>
              <h2 className="text-2xl font-extrabold tracking-tight text-white">
                Franchise Disclosure Document (FDD & FIM) Facility
              </h2>
              <p className="text-xs text-slate-300 leading-relaxed font-normal">
                Access statutory US FTC 23-Item disclosure packages, audited Item 19 Financial Performance Representations (FPR),
                territorial exclusivity covenants, and formal franchise agreements verified by platform legal counsel.
              </p>
            </div>

            {/* Jurisdiction Filter */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {["ALL", "GLOBAL", "US", "IN"].map((jur) => (
                <button
                  key={jur}
                  onClick={() => setSelectedJurisdiction(jur)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                    selectedJurisdiction === jur
                      ? "bg-amber-400 text-slate-950 border-amber-300 shadow-md"
                      : "bg-white/10 text-slate-300 border-white/10 hover:bg-white/20"
                  }`}
                >
                  {jur === "ALL" ? "All Standards" : jur === "US" ? "US FTC (23 Items)" : jur === "IN" ? "India FIM" : jur}
                </button>
              ))}
            </div>
          </div>

          {/* FDD Documents Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {fddPackages
              .filter((doc) => selectedJurisdiction === "ALL" || doc.jurisdiction === selectedJurisdiction)
              .map((doc) => (
                <div
                  key={doc._id}
                  className="bg-white rounded-3xl border border-slate-200/90 p-6 space-y-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between"
                >
                  <div className="space-y-4">
                    {/* Brand & Document Type Header */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-slate-100 shadow-sm overflow-hidden shrink-0">
                          <img
                            src={doc.business?.logoUrl || "https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?w=200&auto=format&fit=crop&q=80"}
                            alt={doc.business?.businessName}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <h4 className="text-base font-bold text-navy-900">{doc.business?.businessName}</h4>
                            <BadgeCheck className="w-4 h-4 text-blue-500" />
                          </div>
                          <span className="text-xs text-amber-700 font-semibold">{doc.business?.category}</span>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200 block">
                          {doc.jurisdiction === "US" ? "FTC 23 Items" : doc.jurisdiction === "IN" ? "India FIM" : "Global Master FDD"}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-0.5 block">Version {doc.version}.0</span>
                      </div>
                    </div>

                    {/* Document Title */}
                    <div>
                      <h5 className="text-sm font-bold text-navy-900 flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-rose-500" />
                        {doc.title}
                      </h5>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Original Document: {doc.originalFileName || "franchise_disclosure_document.pdf"}
                      </p>
                    </div>

                    {/* Statutory Disclosures Checked */}
                    {doc.complianceChecklist?.length > 0 && (
                      <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-100 space-y-2 text-xs">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          Verified Legal Covenants:
                        </span>
                        <div className="space-y-1.5">
                          {doc.complianceChecklist.map((c: any, idx: number) => (
                            <div key={idx} className="flex items-start gap-2 text-slate-700 text-xs">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                              <span>{c.clause}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Legal Review Notes */}
                    {doc.legalReviewNotes && (
                      <div className="bg-emerald-50/70 p-3 rounded-xl border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
                        <Shield className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>
                          <strong>Legal Counsel Audit:</strong> {doc.legalReviewNotes}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Actions & Download */}
                  <div className="pt-4 border-t border-slate-100 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1.5 text-emerald-600 font-semibold text-[11px]">
                        <Lock className="w-3.5 h-3.5" /> Mutual NDA On File
                      </div>
                      <Link
                        href={`/franchises/${doc.business?.slug}`}
                        className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1"
                      >
                        View Brand Dossier &rarr;
                      </Link>
                    </div>

                    <a
                      href={resolveAssetUrl(doc.storageKey)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs py-2.5 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      Download Official FDD Document (PDF)
                    </a>
                  </div>
                </div>
              ))}
          </div>

          {fddPackages.length === 0 && (
            <div className="bg-white p-12 rounded-3xl border border-slate-200 text-center space-y-3">
              <Scale className="w-10 h-10 text-slate-300 mx-auto" />
              <h4 className="text-base font-bold text-navy-900">No FDD Packages Found</h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                No legal disclosure packets are currently published under the selected jurisdiction filter.
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SAVED FRANCHISES */}
      {activeTab === "saved" && (
        <div className="space-y-6">
          <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-lg font-bold text-navy-900">Saved Franchise Opportunities</h3>
              <p className="text-xs text-slate-500">Franchises bookmarked for review, comparison, and capital allocation</p>
            </div>
            <Link
              href="/franchises"
              className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1.5 self-start sm:self-auto"
            >
              Browse Marketplace &rarr;
            </Link>
          </div>

          {savedFranchises.length === 0 ? (
            <div className="bg-white p-12 rounded-3xl border border-slate-200 text-center space-y-3">
              <Bookmark className="w-10 h-10 text-slate-300 mx-auto" />
              <h4 className="text-base font-bold text-navy-900">No Saved Opportunities</h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                You haven't bookmarked any franchise brands yet. Browse the marketplace and tap the bookmark icon to save opportunities here.
              </p>
              <div className="pt-2">
                <Link
                  href="/franchises"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md transition-all"
                >
                  Explore Franchise Opportunities
                </Link>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {savedFranchises.map((s) => {
                const f = s.franchise;
                if (!f) return null;
                const fid = f._id || s.franchiseId || s._id;
                return (
                  <div
                    key={s._id}
                    className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-sm hover:shadow-md transition-all flex flex-col justify-between"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-100">
                          {f.industry || "Franchise"}
                        </span>
                        <button
                          onClick={() => handleRemoveSaved(fid)}
                          className="text-slate-400 hover:text-rose-600 p-1 rounded-lg hover:bg-rose-50 transition-colors"
                          title="Remove from saved portfolio"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div>
                        <h4 className="text-base font-bold text-navy-900 line-clamp-1">{f.brandName}</h4>
                        <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                          {f.summary || f.description || "Leading franchise opportunity with verified unit economics."}
                        </p>
                      </div>

                      <div className="bg-slate-50 rounded-xl p-3 grid grid-cols-2 gap-2 text-xs border border-slate-100">
                        <div>
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Investment</span>
                          <span className="font-bold text-navy-900 mt-0.5 block">
                            {formatCurrency(f.totalInvestmentMin)} - {formatCurrency(f.totalInvestmentMax)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Model</span>
                          <span className="font-bold text-navy-900 mt-0.5 block">
                            {f.franchiseModelType || f.businessModel || "FOFO"}
                          </span>
                        </div>
                        {f.spaceRequiredMin && (
                          <div className="col-span-2 pt-1 border-t border-slate-200/60">
                            <span className="text-[10px] uppercase font-bold text-slate-400 block">Space Required</span>
                            <span className="font-semibold text-slate-700 mt-0.5 block">
                              {f.spaceRequiredMin} - {f.spaceRequiredMax || f.spaceRequiredMin} sq.ft
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                      <Link
                        href={`/franchises/${f.slug || f._id}`}
                        className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 hover:underline"
                      >
                        View Full Details &rarr;
                      </Link>
                      <button
                        onClick={() => handleRemoveSaved(fid)}
                        className="text-xs text-slate-400 hover:text-rose-600 font-medium"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: INVESTMENT CRITERIA PROFILE */}
      {activeTab === "profile" && (
        <div className="bg-white rounded-3xl border border-slate-200 p-8 space-y-8 shadow-sm max-w-4xl">
          <div className="border-b border-slate-100 pb-4">
            <h3 className="text-xl font-extrabold text-navy-900">Your Investment Criteria Profile</h3>
            <p className="text-xs text-slate-500 mt-1">
              Calibrate your capital parameters, target geographies, and operating preference to receive verified brand matches.
            </p>
          </div>

          <form onSubmit={handleSaveProfile} className="space-y-6 text-xs">
            {/* Identity & Contact Section */}
            <div className="space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                1. Investor Contact & Identity
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={profileForm.fullName}
                    onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                    placeholder="e.g. Shyam Mohan"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Phone Number *</label>
                  <input
                    type="tel"
                    required
                    value={profileForm.phone}
                    onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                    placeholder="e.g. +91 9876543210"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Email Address</label>
                  <input
                    type="email"
                    value={profileForm.email}
                    onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                    placeholder="e.g. investor@example.com"
                  />
                </div>
              </div>
            </div>

            {/* Geographical Base */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                2. Base Location & Target Territories
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Primary Base City *</label>
                  <input
                    type="text"
                    required
                    value={profileForm.city}
                    onChange={(e) => setProfileForm({ ...profileForm, city: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                    placeholder="e.g. Mumbai"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">State / Province *</label>
                  <input
                    type="text"
                    required
                    value={profileForm.state}
                    onChange={(e) => setProfileForm({ ...profileForm, state: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                    placeholder="e.g. Maharashtra"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Country *</label>
                  <input
                    type="text"
                    required
                    value={profileForm.country}
                    onChange={(e) => setProfileForm({ ...profileForm, country: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                    placeholder="e.g. India"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Preferred Target Expansion Locations (comma separated) *
                </label>
                <input
                  type="text"
                  required
                  value={profileForm.locations}
                  onChange={(e) => setProfileForm({ ...profileForm, locations: e.target.value })}
                  className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  placeholder="e.g. Mumbai, Pune, Thane, Bengaluru"
                />
              </div>
            </div>

            {/* Capital & Financial Allocation */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                3. Financial Capacity & Budget (in INR ₹)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Min Budget (₹) *</label>
                  <input
                    type="number"
                    required
                    min={0}
                    step={50000}
                    value={profileForm.budgetMin}
                    onChange={(e) => setProfileForm({ ...profileForm, budgetMin: parseFloat(e.target.value) || 0 })}
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    {formatCurrency(profileForm.budgetMin)}
                  </span>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Max Budget (₹) *</label>
                  <input
                    type="number"
                    required
                    min={profileForm.budgetMin || 0}
                    step={50000}
                    value={profileForm.budgetMax}
                    onChange={(e) => setProfileForm({ ...profileForm, budgetMax: parseFloat(e.target.value) || 0 })}
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    {formatCurrency(profileForm.budgetMax)}
                  </span>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Available Liquid Capital (₹) *</label>
                  <input
                    type="number"
                    required
                    min={0}
                    step={50000}
                    value={profileForm.liquidCapital}
                    onChange={(e) =>
                      setProfileForm({ ...profileForm, liquidCapital: parseFloat(e.target.value) || 0 })
                    }
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    {formatCurrency(profileForm.liquidCapital)}
                  </span>
                </div>
              </div>
            </div>

            {/* Franchise Business Model & Industry Preferences */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                4. Industry & Operational Preferences
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">
                    Target Industries (comma separated) *
                  </label>
                  <input
                    type="text"
                    required
                    value={profileForm.industries}
                    onChange={(e) => setProfileForm({ ...profileForm, industries: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                    placeholder="e.g. Food & Beverage, Quick Service Restaurant, Retail"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Preferred Business Model *</label>
                  <select
                    value={profileForm.preferredBusinessModel}
                    onChange={(e) => setProfileForm({ ...profileForm, preferredBusinessModel: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  >
                    <option value="FOFO">FOFO (Franchise Owned, Franchise Operated)</option>
                    <option value="FOCO">FOCO (Franchise Owned, Company Operated)</option>
                    <option value="COCO">COCO (Company Owned, Company Operated)</option>
                    <option value="Master">Master Franchise / Regional Rights</option>
                    <option value="flexible">Flexible / Any Viable Model</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Operational Model Preference *</label>
                  <select
                    value={profileForm.operationPreference}
                    onChange={(e) => setProfileForm({ ...profileForm, operationPreference: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  >
                    <option value="self_operated">Self-Operated (Hands-on founder)</option>
                    <option value="manager_operated">Manager-Operated (Investor/Semi-absentee)</option>
                    <option value="flexible">Flexible / Either</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Investment Intent *</label>
                  <select
                    value={profileForm.interestType}
                    onChange={(e) => setProfileForm({ ...profileForm, interestType: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  >
                    <option value="single_unit">Single-Unit Franchise</option>
                    <option value="multi_unit">Multi-Unit Development</option>
                    <option value="area_developer">Area Developer</option>
                    <option value="master_franchise">Master Franchisee</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Target Timeline *</label>
                  <select
                    value={profileForm.timeline}
                    onChange={(e) => setProfileForm({ ...profileForm, timeline: e.target.value })}
                    className="w-full px-3 py-2 border rounded-xl bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  >
                    <option value="immediate">Immediate (&lt; 30 Days)</option>
                    <option value="1_to_3_months">1 to 3 Months</option>
                    <option value="3_to_6_months">3 to 6 Months</option>
                    <option value="flexible">Flexible</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Experience & Additional Notes */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                5. Background & Custom Requirements
              </h4>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Business & Investment Experience
                </label>
                <textarea
                  rows={2}
                  value={profileForm.investmentExperience}
                  onChange={(e) => setProfileForm({ ...profileForm, investmentExperience: e.target.value })}
                  className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  placeholder="Detail previous business management, hospitality experience, commercial property ownership, or capital allocation track record..."
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Additional Criteria or Special Requests
                </label>
                <textarea
                  rows={2}
                  value={profileForm.additionalRequirements}
                  onChange={(e) => setProfileForm({ ...profileForm, additionalRequirements: e.target.value })}
                  className="w-full px-3 py-2 border rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  placeholder="e.g. Requirement for dedicated franchisor operations trainer on-site for first 45 days, exclusive master rights in Western suburbs..."
                />
              </div>
            </div>

            <div className="pt-4 flex items-center justify-between border-t border-slate-100">
              <div className="text-xs text-slate-500">
                Profile completion automatically recalibrates upon saving.
              </div>
              <button
                type="submit"
                disabled={isSavingProfile}
                className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold px-8 py-3 rounded-xl shadow-md transition-all disabled:opacity-50 flex items-center gap-2"
              >
                {isSavingProfile ? "Saving Profile..." : "Save Investment Criteria"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 5: MEETINGS */}
      {activeTab === "meetings" && (
        <div className="space-y-6">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-lg font-bold text-navy-900">Scheduled Brand Discussions</h3>
            <p className="text-xs text-slate-500">Meetings arranged with brand founders and brokerage consultants</p>
          </div>

          <div className="space-y-4">
            {meetings.length === 0 ? (
              <div className="bg-white p-8 rounded-2xl border border-slate-200 text-center text-sm text-slate-500">
                No meetings scheduled at this time.
              </div>
            ) : (
              meetings.map((m) => {
                const statusMeta = getMeetingStatusMeta(m.status);
                const safeJoinUrl = !isTerminalMeetingStatus(m.status)
                  ? sanitizeMeetingHttpsUrl(m.meetingUrl)
                  : null;
                return (
                  <div key={m._id} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-3 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-base font-bold text-navy-900">{m.title}</h4>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                          {getMeetingTypeLabel(m.meetingType)}
                        </span>
                      </div>
                      <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${statusMeta.badgeClass}`}>
                        {statusMeta.label}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span>📅 {formatMeetingIstDate(m.scheduledStartTime)}</span>
                      <span>🕒 {formatMeetingIstTimeRange(m.scheduledStartTime, m.scheduledEndTime)}</span>
                      <span>⏱ {formatMeetingDuration(m.scheduledStartTime, m.scheduledEndTime)}</span>
                    </div>
                    <p className="text-xs text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-100">
                      Agenda: {m.agenda}
                    </p>
                    {m.status === "cancelled" && m.cancellationReason && (
                      <p className="text-xs text-rose-700 bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                        Cancellation Reason: {m.cancellationReason}
                      </p>
                    )}
                    {safeJoinUrl && (
                      <a
                        href={safeJoinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block bg-blue-600 text-white text-xs font-semibold px-4 py-2 rounded-lg"
                      >
                        Join Meeting
                      </a>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 6: PRO MEMBERSHIP & RAZORPAY BILLING */}
      {activeTab === "membership" && (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200 p-8 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-lg font-bold text-navy-900">
                  Investor Pro &amp; Intelligence (Razorpay Gateway)
                </h3>
                <p className="text-xs text-slate-500">
                  Unlock deep FDD analytics, proprietary ROI filters, and priority brand matchmaking.
                </p>
              </div>
              <span className="text-xs font-bold px-3 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 w-fit">
                Current Tier: {subscription?.planName || (subscription?.planId === "investor_premium" ? "Investor Pro & Intelligence" : "Standard Investor")}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="p-6 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-4">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600">
                    Monthly Plan
                  </span>
                  <h4 className="text-xl font-extrabold text-slate-900 mt-1">₹4,999 / month</h4>
                  <p className="text-xs text-slate-500 mt-1">
                    Instant Razorpay checkout via UPI, Cards, NetBanking, or Wallets.
                  </p>
                </div>
                <button
                  onClick={() => handleUpgradeInvestorPro("monthly")}
                  disabled={isCheckoutLoading || subscription?.planId === "investor_premium"}
                  className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-all disabled:opacity-50"
                >
                  {subscription?.planId === "investor_premium"
                    ? "Active Membership"
                    : isCheckoutLoading
                    ? "Opening Razorpay Checkout..."
                    : "Pay ₹4,999/mo with Razorpay"}
                </button>
              </div>

              <div className="p-6 rounded-2xl border-2 border-amber-400 bg-amber-50/40 space-y-4">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                    Annual Plan (Save 2 Months)
                  </span>
                  <h4 className="text-xl font-extrabold text-slate-900 mt-1">₹49,990 / year</h4>
                  <p className="text-xs text-slate-600 mt-1">
                    Full annual institutional access with GST invoice generation.
                  </p>
                </div>
                <button
                  onClick={() => handleUpgradeInvestorPro("yearly")}
                  disabled={isCheckoutLoading || subscription?.planId === "investor_premium"}
                  className="w-full py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm transition-all disabled:opacity-50"
                >
                  {subscription?.planId === "investor_premium"
                    ? "Active Membership"
                    : isCheckoutLoading
                    ? "Opening Razorpay Checkout..."
                    : "Pay ₹49,990/yr with Razorpay"}
                </button>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 p-8 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div>
                <h4 className="text-base font-bold text-navy-900">Commission Payables, Invoices &amp; Receipts</h4>
                <p className="text-xs text-slate-500">
                  Review GST-inclusive brokerage fee agreements, pay balances via Razorpay, and download PDF invoices/receipts.
                </p>
              </div>
              <Link href="/payments" className="text-xs font-bold text-blue-600 hover:underline">
                Open Full Billing Center &rarr;
              </Link>
            </div>
            <h4 className="text-base font-bold text-navy-900 pt-2">Payment History</h4>
            {paymentHistory.length === 0 ? (
              <p className="text-xs text-slate-500">No Razorpay transactions recorded yet.</p>
            ) : (
              <div className="space-y-2.5">
                {paymentHistory.map((tx) => (
                  <div
                    key={tx._id || tx.transactionReference}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-4 rounded-xl border border-slate-100 bg-slate-50/60 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900">
                        {tx.metadata?.description || tx.purpose}
                      </p>
                      <p className="text-slate-500">
                        Ref: {tx.transactionReference} • {formatDate(tx.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-slate-900">{formatCurrency(tx.amount)}</span>
                      <StatusBadge status={tx.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
