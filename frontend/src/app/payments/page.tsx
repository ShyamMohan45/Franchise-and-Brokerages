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
  Download,
  RefreshCw,
  FileText,
  Clock,
  XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  executeRazorpayCheckout,
  formatRazorpayModeLabel,
  retryRazorpayTransaction,
  downloadAuthorizedPdf,
} from "@/lib/razorpay";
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
  const [razorpayMode, setRazorpayMode] = useState<string>("test");

  // Phase C: Commission Payables, Invoices, Receipts & Payment History
  const [commissionPayables, setCommissionPayables] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [paymentHistory, setPaymentHistory] = useState<any[]>([]);
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [lastPaymentOutcome, setLastPaymentOutcome] = useState<{
    state: "success" | "pending" | "failed" | "cancelled";
    title: string;
    detail: string;
    transaction?: any;
    invoice?: any;
  } | null>(null);

  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  const refreshBillingData = async (activeUser: any) => {
    if (!activeUser) return;
    const [subRes, payRes, invRes, histRes] = await Promise.all([
      api.get<any>("/subscriptions/current").catch(() => ({ success: false, data: null })),
      api.get<any>("/payments/commission-payables").catch(() => ({ success: false, data: null })),
      api.get<any>("/payments/invoices").catch(() => ({ success: false, data: [] })),
      api.get<any>("/payments/history").catch(() => ({ success: false, data: [] })),
    ]);
    if (subRes?.success && subRes.data) setCurrentSubscription(subRes.data);
    if (payRes?.success && payRes.data) {
      setCommissionPayables(payRes.data.agreements || []);
    }
    if (invRes?.success) {
      setInvoices(invRes.data || []);
    }
    if (histRes?.success) {
      setPaymentHistory(histRes.data || []);
    }
  };

  useEffect(() => {
    async function loadPaymentCatalog() {
      try {
        setLoading(true);
        const plansRes = await api.get<{
          plans: PlanItem[];
          featuredPackages: FeaturedPackageItem[];
          razorpayMode?: string;
        }>("/payments/plans");

        if (plansRes.success && plansRes.data) {
          setPlans(plansRes.data.plans || []);
          setFeaturedPackages(plansRes.data.featuredPackages || []);
          if (plansRes.data.razorpayMode) setRazorpayMode(plansRes.data.razorpayMode);
        }

        if (user) {
          await refreshBillingData(user);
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
        setLastPaymentOutcome({
          state: "success",
          title: `${plan.name} Activated`,
          detail: `Transaction ${result.transaction?.transactionReference || ""} verified.`,
          transaction: result.transaction,
          invoice: result.invoice,
        });
        await refreshBillingData(user);
      } else if (result.cancelled) {
        setLastPaymentOutcome({
          state: "cancelled",
          title: "Checkout Cancelled",
          detail: "No amount was captured. You can resume or retry this transaction anytime below.",
          transaction: result.transaction,
        });
        await refreshBillingData(user);
      }
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "Unable to complete Razorpay checkout.",
      });
      setLastPaymentOutcome({
        state: "failed",
        title: "Payment Failed",
        detail: err?.message || "Unable to complete Razorpay checkout.",
      });
      await refreshBillingData(user);
    } finally {
      setCheckoutPlanId(null);
    }
  };

  const handlePayCommission = async (agreement: any, opts?: { invoice?: any }) => {
    if (!user) return;
    const ps = agreement.paymentSummary;
    const rawCustom = customAmounts[agreement._id];
    const maxPayable = opts?.invoice
      ? Number(opts.invoice.outstandingBalance || opts.invoice.totalAmount || 0)
      : Number(ps?.outstandingGrossINR ?? agreement.pendingCommission ?? 0);
    const defaultCheckout = opts?.invoice
      ? maxPayable
      : Number(ps?.actualCheckoutINR ?? maxPayable);
    const targetAmount = opts?.invoice
      ? maxPayable
      : rawCustom && Number(rawCustom) > 0
      ? Number(rawCustom)
      : defaultCheckout;

    if (!targetAmount || targetAmount <= 0) {
      setFeedback({ type: "error", text: "Enter a valid positive INR commission payment amount." });
      return;
    }
    if (targetAmount > maxPayable) {
      setFeedback({
        type: "error",
        text: `Amount cannot exceed outstanding GST-inclusive balance (${formatINR(maxPayable)}).`,
      });
      return;
    }

    try {
      setFeedback(null);
      setBusyActionId(opts?.invoice?._id || agreement._id);
      const result = await executeRazorpayCheckout({
        purpose: "commission",
        entityType: "CommissionAgreement",
        entityId: agreement._id,
        invoiceId: opts?.invoice?._id || ps?.linkedInvoiceId,
        customAmountINR: targetAmount,
        title: `FranchiseBridge Commission (${agreement.agreementNumber})`,
        description: `Brokerage settlement for ${agreement.deal?.dealTitle || agreement.agreementNumber}`,
        prefill: {
          name: user.fullName || "",
          email: user.email || "",
          contact: user.phone || "",
        },
      });

      if (result.success) {
        setFeedback({
          type: "success",
          text: `Commission payment of ${formatINR(targetAmount)} verified for ${agreement.agreementNumber}.`,
        });
        setLastPaymentOutcome({
          state: "success",
          title: "Commission Payment Verified",
          detail: `${formatINR(targetAmount)} applied to ${agreement.agreementNumber}.`,
          transaction: result.transaction,
          invoice: result.invoice,
        });
        setCustomAmounts((prev) => ({ ...prev, [agreement._id]: "" }));
      } else if (result.cancelled) {
        setLastPaymentOutcome({
          state: "cancelled",
          title: "Commission Checkout Cancelled",
          detail: "Checkout was dismissed before payment confirmation.",
          transaction: result.transaction,
        });
      }
      await refreshBillingData(user);
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Commission payment failed." });
      setLastPaymentOutcome({
        state: "failed",
        title: "Commission Payment Failed",
        detail: err?.message || "Transaction failed at payment gateway.",
      });
      await refreshBillingData(user);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRetryTransaction = async (tx: any) => {
    if (!user) return;
    try {
      setFeedback(null);
      setBusyActionId(tx._id);
      const result = await retryRazorpayTransaction(tx.transactionReference, {
        title: "FranchiseBridge Payment Retry",
        description: tx.metadata?.description || `Retry ${tx.transactionReference}`,
        prefill: {
          name: user.fullName || "",
          email: user.email || "",
          contact: user.phone || "",
        },
      });
      if (result.success) {
        setFeedback({
          type: "success",
          text: `Retry succeeded! Payment ${result.transaction?.transactionReference} is captured.`,
        });
        setLastPaymentOutcome({
          state: "success",
          title: "Retry Payment Verified",
          detail: `Captured ${formatINR(tx.amount)} (${result.transaction?.transactionReference}).`,
          transaction: result.transaction,
          invoice: result.invoice,
        });
      }
      await refreshBillingData(user);
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Payment retry failed." });
      await refreshBillingData(user);
    } finally {
      setBusyActionId(null);
    }
  };

  const handlePdfDownload = async (path: string, filename: string, id: string) => {
    try {
      setBusyActionId(`pdf-${id}`);
      await downloadAuthorizedPdf(path, filename);
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Unable to download PDF." });
    } finally {
      setBusyActionId(null);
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

        {lastPaymentOutcome && (
          <div
            className={`p-5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              lastPaymentOutcome.state === "success"
                ? "bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800"
                : lastPaymentOutcome.state === "cancelled" || lastPaymentOutcome.state === "pending"
                ? "bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800"
                : "bg-rose-50/90 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800"
            }`}
          >
            <div className="flex items-start gap-3">
              {lastPaymentOutcome.state === "success" ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : lastPaymentOutcome.state === "cancelled" || lastPaymentOutcome.state === "pending" ? (
                <Clock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-sm font-bold text-[#14243A] dark:text-white">
                  {lastPaymentOutcome.title}
                </div>
                <div className="text-xs text-[#64748B] dark:text-[#D4D4D4] mt-0.5">
                  {lastPaymentOutcome.detail}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {lastPaymentOutcome.transaction?._id && lastPaymentOutcome.state === "success" && (
                <button
                  type="button"
                  onClick={() =>
                    handlePdfDownload(
                      `/payments/transactions/${lastPaymentOutcome.transaction._id}/receipt/pdf`,
                      `${lastPaymentOutcome.transaction.receiptNumber || "receipt"}.pdf`,
                      lastPaymentOutcome.transaction._id
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#14243A] text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[#1C2A3E]"
                >
                  <Download className="w-3.5 h-3.5" /> Receipt PDF
                </button>
              )}
              {lastPaymentOutcome.invoice?._id && lastPaymentOutcome.state === "success" && (
                <button
                  type="button"
                  onClick={() =>
                    handlePdfDownload(
                      `/payments/invoices/${lastPaymentOutcome.invoice._id}/pdf`,
                      `${lastPaymentOutcome.invoice.invoiceNumber || "invoice"}.pdf`,
                      lastPaymentOutcome.invoice._id
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#3563FF] text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[#2952E3]"
                >
                  <FileText className="w-3.5 h-3.5" /> Invoice PDF
                </button>
              )}
              {lastPaymentOutcome.transaction?.transactionReference &&
                (lastPaymentOutcome.state === "cancelled" || lastPaymentOutcome.state === "failed") && (
                  <button
                    type="button"
                    onClick={() => handleRetryTransaction(lastPaymentOutcome.transaction)}
                    className="px-3 py-1.5 rounded-lg bg-[#3563FF] text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Retry Checkout
                  </button>
                )}
              <button
                type="button"
                onClick={() => setLastPaymentOutcome(null)}
                className="text-xs text-[#64748B] hover:text-[#14243A] px-2 py-1"
              >
                Dismiss
              </button>
            </div>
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
                      onClick={async () => {
                        if (price === 0 && user) {
                          setCheckoutPlanId(plan.id);
                          try {
                            await api.post("/payments/subscription/activate-free", {});
                            await refreshBillingData(user);
                          } finally {
                            setCheckoutPlanId(null);
                          }
                        } else {
                          handlePlanCheckout(plan);
                        }
                      }}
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

        {/* Phase C: Authenticated Billing Center — Commission Payables, Invoices & Payment History */}
        {user && (
          <div className="space-y-8 pt-4 border-t border-[#E7ECF2] dark:border-[#262626]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#3563FF]">
                  RAZORPAY {razorpayMode.toUpperCase()} MODE BILLING DESK
                </span>
                <h2 className="text-2xl font-bold text-[#14243A] dark:text-white mt-0.5">
                  Commission Payables, Invoices &amp; Receipts
                </h2>
              </div>
              <span className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
                {invoices.length} Invoices &bull; {paymentHistory.length} Transactions
              </span>
            </div>

            {/* Commission Payables */}
            {commissionPayables.length > 0 && (
              <div className="surface-card p-6 sm:p-8 space-y-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold text-[#14243A] dark:text-white">
                      Payable Brokerage Commissions
                    </h3>
                    <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
                      Pay full outstanding commission or submit an approved partial milestone installment securely via Razorpay.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {commissionPayables.map((ag: any) => {
                    const ps = ag.paymentSummary;
                    const remainingGross = Number(ps?.outstandingGrossINR ?? ag.pendingCommission ?? 0);
                    const defaultCheckout = Number(ps?.actualCheckoutINR ?? remainingGross);
                    const isPaid = remainingGross <= 0;
                    const busy = busyActionId === ag._id;
                    return (
                      <div
                        key={ag._id}
                        className="p-5 rounded-2xl border border-[#E7ECF2] dark:border-[#262626] bg-[#F8FAFC] dark:bg-[#111111] space-y-4"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-mono font-bold text-[#3563FF]">
                                {ag.agreementNumber}
                              </span>
                              {ps?.linkedInvoiceNumber && (
                                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">
                                  {ps.linkedInvoiceNumber}
                                </span>
                              )}
                            </div>
                            <h4 className="text-sm font-bold text-[#14243A] dark:text-white mt-0.5">
                              {ag.deal?.dealTitle || "Franchise Brokerage Deal"}
                            </h4>
                            <p className="text-[11px] text-[#64748B] dark:text-[#A3A3A3]">
                              Payer: {ag.payer?.toUpperCase()} &bull; Status: {ag.status}
                            </p>
                          </div>
                          <span
                            className={`text-[10px] font-bold uppercase px-2.5 py-1 rounded-full ${
                              isPaid
                                ? "bg-emerald-100 text-emerald-700"
                                : "bg-amber-100 text-amber-700"
                            }`}
                          >
                            {isPaid ? "Settled" : "Balance Due"}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div className="p-2.5 rounded-xl bg-white dark:bg-[#171717] border border-[#E7ECF2] dark:border-[#262626]">
                            <span className="text-[10px] text-[#64748B] block">Principal</span>
                            <span className="font-bold text-[#14243A] dark:text-white">
                              {formatINR(ps?.principalTotalINR ?? ag.expectedCommission ?? 0)}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-xl bg-white dark:bg-[#171717] border border-[#E7ECF2] dark:border-[#262626]">
                            <span className="text-[10px] text-[#64748B] block">GST ({ps?.applicableGstRatePercent ?? 0}%)</span>
                            <span className="font-bold text-[#14243A] dark:text-white">
                              {formatINR(ps?.gstAmountINR ?? 0)}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-xl bg-white dark:bg-[#171717] border border-[#E7ECF2] dark:border-[#262626]">
                            <span className="text-[10px] text-[#64748B] block">Received</span>
                            <span className="font-bold text-emerald-600">
                              {formatINR(ps?.previouslyPaidINR ?? ag.receivedRevenue ?? 0)}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-xl bg-white dark:bg-[#171717] border border-[#E7ECF2] dark:border-[#262626]">
                            <span className="text-[10px] text-[#64748B] block">Outstanding (Incl. GST)</span>
                            <span className="font-bold text-amber-600">
                              {formatINR(remainingGross)}
                            </span>
                          </div>
                        </div>

                        {!isPaid && (
                          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                            <input
                              type="number"
                              min={1}
                              max={remainingGross}
                              placeholder={`Gross INR (default ₹${defaultCheckout.toLocaleString("en-IN")})`}
                              value={customAmounts[ag._id] ?? ""}
                              onChange={(e) =>
                                setCustomAmounts((prev) => ({ ...prev, [ag._id]: e.target.value }))
                              }
                              className="flex-1 rounded-xl border border-[#DCE4EE] dark:border-[#2D2D2D] bg-white dark:bg-[#0D0D0D] px-3 py-2 text-xs text-[#14243A] dark:text-white outline-none focus:border-[#3563FF]"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handlePayCommission(ag)}
                              className="btn-primary py-2.5 px-4 text-xs font-bold whitespace-nowrap"
                            >
                              {busy ? "Processing..." : `Pay ${formatINR(Number(customAmounts[ag._id] || defaultCheckout))}`}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Invoices & Credit Notes Table */}
            <div className="surface-card p-6 sm:p-8 space-y-4">
              <div>
                <h3 className="text-lg font-bold text-[#14243A] dark:text-white">
                  Invoices &amp; Credit Notes
                </h3>
                <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
                  Download authorized commercial PDF invoices or settle open invoices directly online.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E7ECF2] dark:border-[#262626] text-[10px] uppercase text-[#64748B]">
                      <th className="pb-3 pr-3">Invoice #</th>
                      <th className="pb-3 pr-3">Purpose / Milestone</th>
                      <th className="pb-3 pr-3">Total</th>
                      <th className="pb-3 pr-3">Received</th>
                      <th className="pb-3 pr-3">Outstanding</th>
                      <th className="pb-3 pr-3">Status</th>
                      <th className="pb-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1F1F1F]">
                    {invoices.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-[#64748B]">
                          No invoices issued for your account yet.
                        </td>
                      </tr>
                    ) : (
                      invoices.map((inv: any) => {
                        const matchedAgreement = commissionPayables.find(
                          (a) => a._id === (inv.commissionAgreement?._id || inv.commissionAgreement)
                        );
                        const canPayInv =
                          matchedAgreement &&
                          ["issued", "partially_paid", "overdue"].includes(inv.status) &&
                          (inv.outstandingBalance || 0) > 0;
                        return (
                          <tr key={inv._id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#111111]">
                            <td className="py-3 pr-3 font-mono font-bold text-[#14243A] dark:text-white">
                              {inv.invoiceNumber}
                              <span className="block text-[10px] text-[#64748B] font-normal">
                                {new Date(inv.issuedDate || inv.issuedAt || inv.createdAt).toLocaleDateString()}
                              </span>
                            </td>
                            <td className="py-3 pr-3">
                              <div className="font-semibold text-[#14243A] dark:text-white">
                                {inv.billingMilestoneTitle || inv.items?.[0]?.description || inv.lineItems?.[0]?.description || "Platform Invoice"}
                              </div>
                              <div className="text-[10px] text-[#64748B] uppercase">
                                {inv.invoiceType || "tax_invoice"}
                                {inv.dueDate ? ` • Due ${new Date(inv.dueDate).toLocaleDateString()}` : ""}
                              </div>
                            </td>
                            <td className="py-3 pr-3 font-bold">{formatINR(inv.totalAmount || 0)}</td>
                            <td className="py-3 pr-3 text-emerald-600 font-semibold">
                              {formatINR(inv.amountReceived ?? (inv.status === "paid" ? inv.totalAmount : 0))}
                            </td>
                            <td className="py-3 pr-3 text-amber-600 font-semibold">
                              {formatINR(inv.outstandingBalance ?? 0)}
                            </td>
                            <td className="py-3 pr-3">
                              <span
                                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                                  inv.status === "paid"
                                    ? "bg-emerald-100 text-emerald-700"
                                    : inv.status === "overdue"
                                    ? "bg-rose-100 text-rose-700"
                                    : inv.status === "credit_note" || inv.status === "refunded"
                                    ? "bg-purple-100 text-purple-700"
                                    : "bg-blue-100 text-blue-700"
                                }`}
                              >
                                {inv.status}
                              </span>
                            </td>
                            <td className="py-3 text-right space-x-2 whitespace-nowrap">
                              {canPayInv && (
                                <button
                                  type="button"
                                  disabled={busyActionId === inv._id}
                                  onClick={() => handlePayCommission(matchedAgreement, { invoice: inv })}
                                  className="px-2.5 py-1 rounded-lg bg-[#3563FF] text-white text-[11px] font-bold hover:bg-[#2952E3]"
                                >
                                  Pay Invoice
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyActionId === `pdf-${inv._id}`}
                                onClick={() =>
                                  handlePdfDownload(
                                    `/payments/invoices/${inv._id}/pdf`,
                                    `${inv.invoiceNumber}.pdf`,
                                    inv._id
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg border border-[#DCE4EE] dark:border-[#2D2D2D] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-[#1D1D1D]"
                              >
                                <Download className="w-3 h-3" /> PDF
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

            {/* Payment History & Receipts */}
            <div className="surface-card p-6 sm:p-8 space-y-4">
              <div>
                <h3 className="text-lg font-bold text-[#14243A] dark:text-white">
                  Payment History, Receipts &amp; Refunds
                </h3>
                <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
                  Track gateway verification status, download official PDF payment receipts, or retry incomplete checkouts.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E7ECF2] dark:border-[#262626] text-[10px] uppercase text-[#64748B]">
                      <th className="pb-3 pr-3">Reference</th>
                      <th className="pb-3 pr-3">Purpose</th>
                      <th className="pb-3 pr-3">Amount</th>
                      <th className="pb-3 pr-3">Refunded</th>
                      <th className="pb-3 pr-3">Status</th>
                      <th className="pb-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] dark:divide-[#1F1F1F]">
                    {paymentHistory.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-[#64748B]">
                          No online payment transactions recorded yet.
                        </td>
                      </tr>
                    ) : (
                      paymentHistory.map((tx: any) => {
                        const isSuccess = ["captured", "partially_refunded", "refunded"].includes(tx.status);
                        const canRetry = ["failed", "cancelled"].includes(tx.status);
                        return (
                          <tr key={tx._id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#111111]">
                            <td className="py-3 pr-3 font-mono font-bold text-[#14243A] dark:text-white">
                              {tx.transactionReference}
                              <span className="block text-[10px] text-[#64748B] font-normal">
                                {new Date(tx.createdAt).toLocaleString()} &bull; {formatRazorpayModeLabel(tx)}
                              </span>
                            </td>
                            <td className="py-3 pr-3">
                              <div className="font-semibold capitalize">
                                {String(tx.purpose || "").replace(/_/g, " ")}
                              </div>
                              {tx.failureReason && (
                                <div className="text-[10px] text-rose-600">{tx.failureReason}</div>
                              )}
                            </td>
                            <td className="py-3 pr-3 font-bold">{formatINR(tx.amount || 0)}</td>
                            <td className="py-3 pr-3 text-rose-600">
                              {tx.refundedAmount > 0 ? formatINR(tx.refundedAmount) : "—"}
                            </td>
                            <td className="py-3 pr-3">
                              <span
                                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                                  tx.status === "captured"
                                    ? "bg-emerald-100 text-emerald-700"
                                    : tx.status === "failed" || tx.status === "cancelled"
                                    ? "bg-rose-100 text-rose-700"
                                    : tx.status === "refunded" || tx.status === "partially_refunded"
                                    ? "bg-purple-100 text-purple-700"
                                    : "bg-amber-100 text-amber-700"
                                }`}
                              >
                                {tx.status}
                              </span>
                            </td>
                            <td className="py-3 text-right space-x-2 whitespace-nowrap">
                              {isSuccess && (
                                <button
                                  type="button"
                                  disabled={busyActionId === `pdf-${tx._id}`}
                                  onClick={() =>
                                    handlePdfDownload(
                                      `/payments/transactions/${tx._id}/receipt/pdf`,
                                      `${tx.receiptNumber || tx.transactionReference}-receipt.pdf`,
                                      tx._id
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-[#DCE4EE] dark:border-[#2D2D2D] text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-[#1D1D1D]"
                                >
                                  <Receipt className="w-3 h-3" /> Receipt PDF
                                </button>
                              )}
                              {canRetry && (
                                <button
                                  type="button"
                                  disabled={busyActionId === tx._id}
                                  onClick={() => handleRetryTransaction(tx)}
                                  className="px-2.5 py-1 rounded-lg bg-[#3563FF] text-white text-[11px] font-bold inline-flex items-center gap-1"
                                >
                                  <RefreshCw className="w-3 h-3" /> Retry
                                </button>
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
          </div>
        )}
      </div>
    </div>
  );
}
