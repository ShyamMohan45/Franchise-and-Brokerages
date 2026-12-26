"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Mail, AlertTriangle, RefreshCw, CheckCircle2, Settings } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/AuthProvider";

interface EmailVerificationBannerProps {
  returnTo?: string;
}

export function EmailVerificationBanner({ returnTo }: EmailVerificationBannerProps) {
  const { user, refreshUser } = useAuth();
  const pathname = usePathname();
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (!user || user.emailVerified !== false) {
    return null;
  }

  const handleResend = async () => {
    if (sending || cooldown > 0) return;
    setSending(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await api.post<{ cooldownSeconds?: number; alreadyVerified?: boolean }>(
        "/auth/resend-verification",
        { returnTo: returnTo || pathname || undefined }
      );
      if (res.data?.alreadyVerified) {
        await refreshUser();
        setFeedback("Your email address is already verified.");
      } else {
        setFeedback(`Verification link sent to ${user.email}. Check your inbox.`);
        setCooldown(res.data?.cooldownSeconds || 60);
      }
    } catch (err: any) {
      setError(err?.message || "Unable to send verification email. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const handleRefreshStatus = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await refreshUser();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="mb-6 rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/30 p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5">
          <AlertTriangle className="w-4 h-4" />
        </div>
        <div>
          <div className="text-sm font-bold text-amber-950 dark:text-amber-100">
            Verify Your Registered Email Address
          </div>
          <p className="text-xs text-amber-900/80 dark:text-amber-200/80 mt-0.5">
            Your email (<span className="font-semibold">{user.email}</span>) is currently unverified. Verify your email to enable Agreement OTP confirmation and security notifications.
          </p>
          {feedback && (
            <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {feedback}
            </div>
          )}
          {error && (
            <div className="mt-2 text-xs font-medium text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={handleResend}
          disabled={sending || cooldown > 0}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#14243A] text-white text-xs font-semibold hover:bg-[#1E3352] disabled:opacity-50"
        >
          <Mail className="w-3.5 h-3.5" />
          {sending
            ? "Sending..."
            : cooldown > 0
            ? `Resend in ${cooldown}s`
            : "Resend Verification Email"}
        </button>
        <button
          type="button"
          onClick={handleRefreshStatus}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#111] text-amber-900 dark:text-amber-100 text-xs font-semibold hover:bg-amber-100/60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
          Refresh Status
        </button>
        <Link
          href="/account"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#111] text-[#14243A] dark:text-white text-xs font-semibold hover:bg-[#F8FAFC]"
        >
          <Settings className="w-3.5 h-3.5" />
          Account Settings
        </Link>
      </div>
    </div>
  );
}
