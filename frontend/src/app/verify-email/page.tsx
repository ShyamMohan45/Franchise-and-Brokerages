"use client";

import React, { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, AlertCircle, Loader2, Mail, ArrowRight } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/AuthProvider";

function sanitizeReturnTo(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) return null;
  return trimmed;
}

function getDashboardForRole(role?: string): string {
  switch (role) {
    case "business_owner":
    case "brand_owner":
      return "/dashboard/business";
    case "broker":
      return "/dashboard/brokerage";
    case "admin":
    case "super_admin":
      return "/dashboard/admin";
    case "investor":
      return "/dashboard/investor";
    default:
      return "/login";
  }
}

function VerifyEmailInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const returnTo = sanitizeReturnTo(searchParams.get("returnTo"));
  const { user, refreshUser } = useAuth();

  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying your email address...");
  const [resending, setResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Verification token is missing or invalid.");
      return;
    }
    api
      .get(`/auth/verify-email?token=${encodeURIComponent(token)}`)
      .then(async (res) => {
        if (res.success) {
          setStatus("success");
          setMessage(res.message || "Email verified successfully.");
          await refreshUser().catch(() => {});
        } else {
          setStatus("error");
          setMessage(res.message || "Email verification failed or link expired.");
        }
      })
      .catch((err: any) => {
        setStatus("error");
        setMessage(err?.message || "Email verification failed or link expired.");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleResendFromVerifyPage = async () => {
    if (!user || resending) return;
    setResending(true);
    setResendFeedback(null);
    try {
      const res = await api.post("/auth/resend-verification", {
        returnTo: returnTo || undefined,
      });
      if (res.success) {
        setResendFeedback(`A new verification link has been sent to ${user.email}.`);
      }
    } catch (err: any) {
      setResendFeedback(err?.message || "Unable to resend verification email.");
    } finally {
      setResending(false);
    }
  };

  const primaryHref = returnTo || (user ? getDashboardForRole(user.role) : "/login");
  const primaryLabel = returnTo
    ? returnTo.startsWith("/deal-room")
      ? "Return to Deal Room"
      : "Continue"
    : user
    ? "Go to Dashboard"
    : "Continue to Login";

  return (
    <div className="min-h-[80vh] bg-[#F8FAFC] dark:bg-[#000000] flex items-center justify-center p-6">
      <div className="max-w-md w-full surface-card p-8 text-center space-y-4">
        {status === "loading" && (
          <>
            <Loader2 className="w-10 h-10 text-[#3563FF] animate-spin mx-auto" />
            <h1 className="text-xl font-bold text-[#14243A] dark:text-white">Verifying Email</h1>
          </>
        )}
        {status === "success" && (
          <>
            <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
            <h1 className="text-xl font-bold text-[#14243A] dark:text-white">Email Verified</h1>
          </>
        )}
        {status === "error" && (
          <>
            <AlertCircle className="w-10 h-10 text-rose-600 mx-auto" />
            <h1 className="text-xl font-bold text-[#14243A] dark:text-white">Verification Failed</h1>
          </>
        )}
        <p className="text-sm text-[#64748B] dark:text-[#A3A3A3]">{message}</p>

        {status === "error" && user && user.emailVerified === false && (
          <div className="pt-2 space-y-2">
            <button
              type="button"
              onClick={handleResendFromVerifyPage}
              disabled={resending}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#14243A] text-white text-xs font-semibold hover:bg-[#1E3352] disabled:opacity-50"
            >
              <Mail className="w-3.5 h-3.5" />
              {resending ? "Sending..." : "Resend Verification Email"}
            </button>
            {resendFeedback && (
              <p className="text-xs text-[#3563FF] font-medium">{resendFeedback}</p>
            )}
          </div>
        )}

        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2.5">
          <Link href={primaryHref} className="btn-primary inline-flex items-center gap-1.5 px-6 py-2.5 text-xs font-semibold">
            {primaryLabel}
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
          {user && (
            <Link
              href="/account?tab=settings"
              className="inline-flex items-center px-4 py-2.5 rounded-lg border border-[#E7ECF2] dark:border-[#262626] text-xs font-semibold text-[#14243A] dark:text-white"
            >
              Account Settings
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="min-h-[80vh] flex items-center justify-center text-sm text-[#64748B]">Loading...</div>}>
      <VerifyEmailInner />
    </Suspense>
  );
}
