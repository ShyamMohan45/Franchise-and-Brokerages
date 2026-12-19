"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CreditCard,
  ShieldCheck,
  Check,
  Sparkles,
  ArrowRight,
  Lock,
  Receipt,
  Zap,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { executeRazorpayCheckout } from "@/lib/razorpay";
import { useAuth } from "@/providers/AuthProvider";

interface PlanItem {
  id: string;
  name: string;
  role: string;
  monthlyPrice: number;
  yearlyPrice: number;
  maxBrands: number;
  maxListings: number;
  monthlyLeadsLimit: number;
  featuredListingSlots: number;
  analyticsTier: string;
  features: string[];
}

interface FeaturedPackageItem {
  id: string;
  name: string;
  durationDays: number;
  priceINR: number;
}

export default function PaymentGatewayPage() {
  const { user } = useAuth();
  const router = useRouter();

  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [featuredPackages, setFeaturedPackages] = useState<FeaturedPackageItem[]>([]);
  const [currentSubscription, setCurrentSubscription] = useState<any | null>(null);
  const [billingInterval, setBillingInterval] = useState<"monthly" | "yearly">("monthly");
  const [loading, setLoading] = useState(true);
  const [checkoutPlanId, setCheckoutPlanId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  useEffect(() => {
    async function loadPaymentCatalog() {
      try {
        setLoading(true);
        const plansRes = await api.get<{
          plans: PlanItem[];
          featuredPackages: FeaturedPackageItem[];
        }>("/payments/plans");

        if (plansRes.success && plansRes.data) {
          setPlans(plansRes.data.plans || []);
          setFeaturedPackages(plansRes.data.featuredPackages || []);
        }

        if (user) {
          const subRes = await api
            .get<any>("/subscriptions/current")
            .catch(() => ({ success: false, data: null }));
          if (subRes?.success && subRes.data) {
            setCurrentSubscription(subRes.data);
          }
        }
      } catch (err: any) {
        console.error("Failed to fetch payment gateway plans:", err);
      } finally {
        setLoading(false);
      }
    }

    loadPaymentCatalog();
  }, [user]);

  const formatINR = (amount: number) => {
    if (!amount) return "₹0";
    return `₹${amount.toLocaleString("en-IN")}`;
  };

  const handlePlanCheckout = async (plan: PlanItem) => {
    if (!user) {
      const targetRole = plan.role === "investor" ? "investor" : "business_owner";
      router.push(`/register?role=${targetRole}`);
      return;
    }

    try {
      setFeedback(null);
      setCheckoutPlanId(plan.id);

      const purpose =
        plan.role === "investor" || plan.id === "investor_premium"
          ? "investor_premium"
          : "subscription";

      const result = await executeRazorpayCheckout({
        purpose,
        planId: plan.id,
        billingInterval,
        title: `FranchiseBridge ${plan.name}`,
        description: `${plan.name} (${billingInterval === "yearly" ? "Annual" : "Monthly"})`,
        prefill: {
          name: user.fullName || "",
          email: user.email || "",
          contact: user.phone || "",
        },
      });

      if (result.success) {
        setFeedback({
          type: "success",
          text: `Payment verified! Your ${plan.name} plan is now active${
            result.isSandbox ? " (Sandbox Mode)" : " via Razorpay"
          }.`,
        });
        const subRes = await api
          .get<any>("/subscriptions/current")
          .catch(() => ({ success: false, data: null }));
        if (subRes?.success && subRes.data) {
          setCurrentSubscription(subRes.data);
        }
      }
    } catch (err: any) {
      if (!err?.isCancelled) {
        setFeedback({
          type: "error",
          text: err?.message || "Unable to complete Razorpay checkout.",
        });
      }
    } finally {
      setCheckoutPlanId(null);
    }
  };

  const franchisorPlans = plans.filter((p) => p.role !== "investor");
  const investorPlans = plans.filter((p) => p.role === "investor");

  return (
    <div className="bg-[#F8FAFC] dark:bg-[#000000] min-h-screen py-14 transition-colors duration-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        {/* Hero Header */}
        <div className="text-center max-w-3xl mx-auto space-y-4">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#EFF4FF] dark:bg-[#171717] border border-[#BFD3FE] dark:border-[#262626] text-[#3563FF] text-xs font-semibold">
            <CreditCard className="w-3.5 h-3.5" />
            Razorpay Payment Gateway &amp; Subscription Plans
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-[#14243A] dark:text-[#FFFFFF] tracking-tight">
            Transparent Monetization &amp; Secure INR Checkout
          </h1>
          <p className="text-sm sm:text-base text-[#64748B] dark:text-[#A3A3A3] leading-relaxed">
            Upgrade brand expansion quotas, unlock Investor Pro analytics, or boost directory
            placements via Razorpay (UPI, Credit/Debit Cards, NetBanking, and Wallets).
          </p>

          {/* Monthly vs Yearly Toggle */}
          <div className="inline-flex items-center gap-1 p-1.5 rounded-xl bg-white dark:bg-[#101010] border border-[#E7ECF2] dark:border-[#262626] shadow-xs mt-2">
            <button
              type="button"
              onClick={() => setBillingInterval("monthly")}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
                billingInterval === "monthly"
                  ? "bg-[#14243A] dark:bg-[#3563FF] text-white shadow-xs"
                  : "text-[#64748B] dark:text-[#A3A3A3] hover:text-[#14243A] dark:hover:text-white"
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBillingInterval("yearly")}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                billingInterval === "yearly"
                  ? "bg-[#14243A] dark:bg-[#3563FF] text-white shadow-xs"
                  : "text-[#64748B] dark:text-[#A3A3A3] hover:text-[#14243A] dark:hover:text-white"
              }`}
            >
              Annual Billing
              <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-bold">
                Save 2 Months
              </span>
            </button>
          </div>
        </div>

        {/* Gateway Security Overview Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="surface-card p-6 flex items-start gap-3.5">
            <div className="p-2.5 rounded-xl bg-[#EFF4FF] dark:bg-[#171717] text-[#3563FF] shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#14243A] dark:text-white">
                HMAC-SHA256 Verified Orders
              </h3>
              <p className="text-xs text-[#64748B] dark:text-[#A3A3A3] mt-1 leading-relaxed">
                Every order and webhook event is cryptographically signed and verified on the server
                before entitlements activate.
              </p>
            </div>
          </div>

          <div className="surface-card p-6 flex items-start gap-3.5">
            <div className="p-2.5 rounded-xl bg-[#E6F7F5] dark:bg-[#0A2520] text-[#159D8B] dark:text-[#2DD4BF] shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#14243A] dark:text-white">
                UPI, Cards, NetBanking &amp; Wallets
              </h3>
              <p className="text-xs text-[#64748B] dark:text-[#A3A3A3] mt-1 leading-relaxed">
                Powered by Razorpay Checkout across web and Android with integer-paise INR
                precision and idempotent order protection.
              </p>
            </div>
          </div>

          <div className="surface-card p-6 flex items-start gap-3.5">
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 shrink-0">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#14243A] dark:text-white">
                GST Invoices &amp; Refund Ledger
              </h3>
              <p className="text-xs text-[#64748B] dark:text-[#A3A3A3] mt-1 leading-relaxed">
                Automatic tax invoice generation, payment history tracking, and Super Admin refund
                audit logs.
              </p>
            </div>
          </div>
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`p-4 rounded-2xl flex items-center gap-3 text-xs font-semibold border ${
              feedback.type === "success"
                ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                : "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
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

        {/* Franchisor Plans */}
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h2 className="text-2xl font-bold text-[#14243A] dark:text-white">
                Franchisor Expansion Plans
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
                Built for scaling regional and national brands recruiting qualified franchise
                operators.
              </p>
            </div>
            {user && currentSubscription?.planName && (
              <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-[#EFF4FF] dark:bg-[#171717] text-[#3563FF] border border-[#BFD3FE] dark:border-[#262626] w-fit">
                Active Plan: {currentSubscription.planName}
              </span>
            )}
          </div>

          {loading ? (
            <div className="surface-card p-10 text-center text-xs text-[#64748B] dark:text-[#A3A3A3]">
              Loading live plans from FranchiseBridge Payment Gateway...
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {franchisorPlans.map((plan) => {
                const price =
                  billingInterval === "yearly" ? plan.yearlyPrice : plan.monthlyPrice;
                const isPopular = plan.id === "professional";
                const isCurrent = currentSubscription?.planId === plan.id;
                const isBusy = checkoutPlanId === plan.id;

                return (
                  <div
                    key={plan.id}
                    className={`surface-card p-6 flex flex-col justify-between space-y-6 ${
                      isPopular
                        ? "ring-2 ring-[#3563FF] border-[#3563FF]"
                        : ""
                    }`}
                  >
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-lg font-bold text-[#14243A] dark:text-white">
                          {plan.name}
                        </h3>
                        {isPopular && (
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-[#3563FF] text-white">
                            Popular
                          </span>
                        )}
                      </div>

                      <div>
                        <span className="text-3xl font-extrabold text-[#14243A] dark:text-white">
                          {formatINR(price)}
                        </span>
                        <span className="text-xs text-[#64748B] dark:text-[#A3A3A3] ml-1">
                          {price === 0
                            ? "/ forever"
                            : billingInterval === "yearly"
                            ? "/ year"
                            : "/ month"}
                        </span>
                      </div>

                      <ul className="space-y-2.5 text-xs text-[#64748B] dark:text-[#D4D4D4]">
                        {(plan.features || []).map((feat, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      onClick={() => handlePlanCheckout(plan)}
                      disabled={isCurrent || Boolean(checkoutPlanId)}
                      className={`w-full py-3 px-4 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                        isCurrent
                          ? "bg-slate-100 dark:bg-[#171717] text-slate-400 cursor-not-allowed"
                          : isPopular
                          ? "btn-primary"
                          : "bg-[#14243A] hover:bg-[#1C2A3E] dark:bg-[#202020] dark:hover:bg-[#2A2A2A] text-white"
                      }`}
                    >
                      {isCurrent ? (
                        "Current Plan"
                      ) : isBusy ? (
                        "Opening Razorpay..."
                      ) : !user ? (
                        <>
                          Get Started
                          <ArrowRight className="w-3.5 h-3.5" />
                        </>
                      ) : price === 0 ? (
                        "Activate Free Plan"
                      ) : (
                        <>
                          Pay {formatINR(price)} via Razorpay
                          <ArrowRight className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Investor Pro & Featured Packages */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Investor Pro Card */}
          <div className="surface-card p-8 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[11px] font-bold">
                <Sparkles className="w-3.5 h-3.5" />
                FOR MULTI-UNIT INVESTORS
              </div>
              {(investorPlans.length > 0
                ? investorPlans
                : [
                    {
                      id: "investor_premium",
                      name: "Investor Pro & Intelligence",
                      role: "investor",
                      monthlyPrice: 4999,
                      yearlyPrice: 49990,
                      maxBrands: 0,
                      maxListings: 0,
                      monthlyLeadsLimit: 999,
                      featuredListingSlots: 0,
                      analyticsTier: "advanced",
                      features: [
                        "Advanced Proprietary Filters (ROI, CapEx, Density)",
                        "Unlimited Saved Searches & Alerts",
                        "Deep FDD Due Diligence Analytics",
                        "Priority Matchmaking Invitations",
                      ],
                    },
                  ]
              ).map((invPlan) => {
                const invPrice =
                  billingInterval === "yearly" ? invPlan.yearlyPrice : invPlan.monthlyPrice;
                const isInvCurrent = currentSubscription?.planId === invPlan.id;
                return (
                  <div key={invPlan.id} className="space-y-4">
                    <h3 className="text-xl font-bold text-[#14243A] dark:text-white">
                      {invPlan.name}
                    </h3>
                    <div>
                      <span className="text-3xl font-extrabold text-[#14243A] dark:text-white">
                        {formatINR(invPrice)}
                      </span>
                      <span className="text-xs text-[#64748B] dark:text-[#A3A3A3] ml-1">
                        {billingInterval === "yearly" ? "/ year" : "/ month"}
                      </span>
                    </div>
                    <ul className="space-y-2 text-xs text-[#64748B] dark:text-[#D4D4D4]">
                      {invPlan.features.map((f, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      onClick={() => handlePlanCheckout(invPlan)}
                      disabled={isInvCurrent || Boolean(checkoutPlanId)}
                      className="btn-primary py-3 px-6 text-xs font-bold"
                    >
                      {isInvCurrent
                        ? "Current Investor Membership"
                        : checkoutPlanId === invPlan.id
                        ? "Opening Razorpay..."
                        : !user
                        ? "Register as Investor"
                        : `Pay ${formatINR(invPrice)} via Razorpay`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Featured Showcase Packages */}
          <div className="surface-card p-8 space-y-5">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#3563FF]">
                DIRECTORY VISIBILITY ADD-ONS
              </span>
              <h3 className="text-xl font-bold text-[#14243A] dark:text-white mt-1">
                Featured Listing Boost Packages
              </h3>
              <p className="text-xs text-[#64748B] dark:text-[#A3A3A3] mt-1">
                Pin approved franchise opportunities on homepage discovery and top search results via
                your Franchisor Dashboard.
              </p>
            </div>

            <div className="space-y-3">
              {featuredPackages.map((pkg) => (
                <div
                  key={pkg.id}
                  className="flex items-center justify-between gap-4 p-4 rounded-xl border border-[#E7ECF2] dark:border-[#262626] bg-[#F8FAFC] dark:bg-[#111111]"
                >
                  <div>
                    <div className="text-sm font-bold text-[#14243A] dark:text-white">
                      {pkg.name}
                    </div>
                    <div className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
                      {pkg.durationDays} days priority directory &amp; homepage placement
                    </div>
                  </div>
                  <div className="text-sm font-extrabold text-[#3563FF] whitespace-nowrap">
                    {formatINR(pkg.priceINR)}
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Link
                href={user ? "/dashboard/business" : "/login"}
                className="btn-secondary py-2.5 px-5 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4 text-[#3563FF]" />
                {user ? "Manage Billing in Dashboard" : "Sign In for Dashboard Billing"}
              </Link>
              <Link
                href="/contact"
                className="text-xs font-semibold text-[#3563FF] hover:underline"
              >
                Questions? Contact Owner &rarr;
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
