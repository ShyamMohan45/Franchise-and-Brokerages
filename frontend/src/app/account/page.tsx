"use client";

import React, { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  User as UserIcon,
  Settings,
  Mail,
  Lock,
  LogOut,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ArrowLeft,
  ShieldCheck,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/AuthProvider";

function getDashboardRouteForRole(role?: string): { href: string; label: string } {
  switch (role) {
    case "business_owner":
    case "brand_owner":
      return { href: "/dashboard/business", label: "Franchisor Dashboard" };
    case "broker":
      return { href: "/dashboard/brokerage", label: "Brokerage Dashboard" };
    case "admin":
    case "super_admin":
      return { href: "/dashboard/admin", label: "Admin Dashboard" };
    case "investor":
    default:
      return { href: "/dashboard/investor", label: "Investor Dashboard" };
  }
}

function getRoleDisplayLabel(role?: string): string {
  switch (role) {
    case "business_owner":
    case "brand_owner":
      return "Franchisor / Business Owner";
    case "broker":
      return "Broker";
    case "admin":
      return "Admin";
    case "super_admin":
      return "Super Admin";
    case "investor":
      return "Investor";
    default:
      return role || "User";
  }
}

function AccountPageInner() {
  const { user, isLoading, refreshUser, logout } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") === "password" ? "password" : searchParams.get("tab") === "settings" ? "settings" : "profile";

  const [activeTab, setActiveTab] = useState<"profile" | "settings" | "password">(initialTab);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  const [resending, setResending] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [verifyErr, setVerifyErr] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<string | null>(null);
  const [passwordErr, setPasswordErr] = useState<string | null>(null);

  useEffect(() => {
    const t = searchParams.get("tab");
    if (t === "password" || t === "settings" || t === "profile") {
      setActiveTab(t);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace("/login");
    }
  }, [isLoading, user, router]);

  useEffect(() => {
    if (user) {
      setFullName(user.fullName || user.name || "");
      setPhone(user.phone || "");
    }
  }, [user]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  if (isLoading || !user) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center text-sm text-[#64748B]">
        Loading account settings...
      </div>
    );
  }

  const dash = getDashboardRouteForRole(user.role);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    setProfileErr(null);
    try {
      const res = await api.patch("/auth/profile", {
        fullName: fullName.trim(),
        phone: phone.trim(),
      });
      if (res.success) {
        await refreshUser();
        setProfileMsg("Personal details updated successfully.");
      } else {
        setProfileErr(res.message || "Unable to update profile.");
      }
    } catch (err: any) {
      setProfileErr(err?.message || "Unable to update profile.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleResendVerification = async () => {
    if (resending || resendCooldown > 0) return;
    setResending(true);
    setVerifyMsg(null);
    setVerifyErr(null);
    try {
      const res = await api.post<{ cooldownSeconds?: number; alreadyVerified?: boolean }>(
        "/auth/resend-verification",
        { returnTo: "/account?tab=settings" }
      );
      if (res.data?.alreadyVerified) {
        await refreshUser();
        setVerifyMsg("Your email address is already verified.");
      } else {
        setVerifyMsg(`Verification email sent to ${user.email}. Please check your inbox.`);
        setResendCooldown(res.data?.cooldownSeconds || 60);
      }
    } catch (err: any) {
      setVerifyErr(err?.message || "Failed to send verification email.");
    } finally {
      setResending(false);
    }
  };

  const handleRefreshVerification = async () => {
    setRefreshingStatus(true);
    setVerifyErr(null);
    try {
      await refreshUser();
    } finally {
      setRefreshingStatus(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMsg(null);
    setPasswordErr(null);
    if (newPassword.length < 16) {
      setPasswordErr("New password must be at least 16 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordErr("New password and confirmation do not match.");
      return;
    }
    setChangingPassword(true);
    try {
      const res = await api.post("/auth/change-password", {
        currentPassword,
        newPassword,
      });
      if (res.success) {
        setPasswordMsg("Password changed successfully. Please log in again with your new password.");
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
        setTimeout(() => {
          void logout();
        }, 1200);
      } else {
        setPasswordErr(res.message || "Unable to change password.");
      }
    } catch (err: any) {
      setPasswordErr(err?.message || "Unable to change password.");
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="min-h-[85vh] bg-[#F8FAFC] dark:bg-[#050505] py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              href={dash.href}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3563FF] hover:underline mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to {dash.label}
            </Link>
            <h1 className="text-2xl font-bold text-[#14243A] dark:text-white">
              Profile &amp; Account Settings
            </h1>
            <p className="text-xs text-[#64748B] dark:text-[#A3A3A3] mt-1">
              Manage your personal details, email verification status, and account security.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#EFF4FF] dark:bg-[#171717] text-[#3563FF]">
              <ShieldCheck className="w-3.5 h-3.5" />
              {getRoleDisplayLabel(user.role)}
            </span>
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#101010] text-xs font-semibold text-[#14243A] dark:text-white hover:bg-[#F8FAFC]"
            >
              <LogOut className="w-3.5 h-3.5" />
              Logout
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-[#E7ECF2] dark:border-[#262626] pb-3">
          <button
            type="button"
            onClick={() => setActiveTab("profile")}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === "profile"
                ? "bg-[#14243A] text-white"
                : "bg-white dark:bg-[#101010] text-[#64748B] dark:text-[#A3A3A3] border border-[#E7ECF2] dark:border-[#262626]"
            }`}
          >
            <UserIcon className="w-3.5 h-3.5" />
            My Profile
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === "settings"
                ? "bg-[#14243A] text-white"
                : "bg-white dark:bg-[#101010] text-[#64748B] dark:text-[#A3A3A3] border border-[#E7ECF2] dark:border-[#262626]"
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            Account &amp; Email Verification
            {user.emailVerified === false && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px]">
                Action Needed
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("password")}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === "password"
                ? "bg-[#14243A] text-white"
                : "bg-white dark:bg-[#101010] text-[#64748B] dark:text-[#A3A3A3] border border-[#E7ECF2] dark:border-[#262626]"
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            Change Password
          </button>
        </div>

        {/* Profile Tab */}
        {activeTab === "profile" && (
          <form onSubmit={handleSaveProfile} className="surface-card p-6 space-y-5">
            <div>
              <h2 className="text-base font-bold text-[#14243A] dark:text-white">Personal Details</h2>
              <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
                Role, account status, and verified email address are protected by security policy.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#14243A] dark:text-white mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#101010] text-sm text-[#14243A] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#14243A] dark:text-white mb-1.5">
                  Phone Number
                </label>
                <input
                  type="tel"
                  maxLength={25}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 9876543210"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#101010] text-sm text-[#14243A] dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#64748B] dark:text-[#A3A3A3] mb-1.5">
                  Registered Email (Read-only)
                </label>
                <input
                  type="email"
                  disabled
                  value={user.email}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7ECF2] dark:border-[#262626] bg-[#F8FAFC] dark:bg-[#171717] text-sm text-[#64748B]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#64748B] dark:text-[#A3A3A3] mb-1.5">
                  Account Role &amp; Status
                </label>
                <input
                  type="text"
                  disabled
                  value={`${getRoleDisplayLabel(user.role)} (${user.status || "active"})`}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7ECF2] dark:border-[#262626] bg-[#F8FAFC] dark:bg-[#171717] text-sm text-[#64748B]"
                />
              </div>
            </div>

            {profileMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
                {profileMsg}
              </div>
            )}
            {profileErr && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {profileErr}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="btn-primary px-5 py-2.5 text-xs font-semibold disabled:opacity-50"
              >
                {savingProfile ? "Saving..." : "Save Personal Details"}
              </button>
            </div>
          </form>
        )}

        {/* Account & Email Verification Tab */}
        {activeTab === "settings" && (
          <div className="surface-card p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#14243A] dark:text-white">
                  Registered Email Verification Status
                </h2>
                <p className="text-xs text-[#64748B] dark:text-[#A3A3A3] mt-0.5">
                  Registered Email: <span className="font-semibold text-[#14243A] dark:text-white">{user.email}</span>
                </p>
              </div>
              {user.emailVerified === false ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-bold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Unverified
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Verified
                </span>
              )}
            </div>

            {user.emailVerified === false ? (
              <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/70 space-y-3">
                <p className="text-xs text-amber-900">
                  Verify your registered email address to unlock Deal Room Agreement OTP confirmation and critical account alerts. Verification links expire after 24 hours and are single-use.
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleResendVerification}
                    disabled={resending || resendCooldown > 0}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#14243A] text-white text-xs font-semibold hover:bg-[#1E3352] disabled:opacity-50"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    {resending
                      ? "Sending..."
                      : resendCooldown > 0
                      ? `Resend in ${resendCooldown}s`
                      : "Send / Resend Verification Email"}
                  </button>
                  <button
                    type="button"
                    onClick={handleRefreshVerification}
                    disabled={refreshingStatus}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E7ECF2] bg-white text-[#14243A] text-xs font-semibold hover:bg-[#F8FAFC]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshingStatus ? "animate-spin" : ""}`} />
                    Refresh Verification Status
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/70 text-xs text-emerald-800">
                Your registered email address is verified and eligible for Deal Room OTP confirmation and security notifications.
              </div>
            )}

            {verifyMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
                {verifyMsg}
              </div>
            )}
            {verifyErr && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {verifyErr}
              </div>
            )}
          </div>
        )}

        {/* Change Password Tab */}
        {activeTab === "password" && (
          <form onSubmit={handleChangePassword} className="surface-card p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#14243A] dark:text-white">Change Password</h2>
              <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
                Minimum 16 characters required. Changing your password revokes existing sessions.
              </p>
            </div>
            <div className="space-y-3 max-w-md">
              <div>
                <label className="block text-xs font-semibold text-[#14243A] dark:text-white mb-1">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#101010] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#14243A] dark:text-white mb-1">
                  New Password (16+ characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={16}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#101010] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#14243A] dark:text-white mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={16}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#101010] text-sm"
                />
              </div>
            </div>
            {passwordMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
                {passwordMsg}
              </div>
            )}
            {passwordErr && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {passwordErr}
              </div>
            )}
            <button
              type="submit"
              disabled={changingPassword}
              className="btn-primary px-5 py-2.5 text-xs font-semibold disabled:opacity-50"
            >
              {changingPassword ? "Updating..." : "Update Password"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function AccountPage() {
  return (
    <Suspense fallback={<div className="min-h-[70vh] flex items-center justify-center text-sm text-[#64748B]">Loading...</div>}>
      <AccountPageInner />
    </Suspense>
  );
}
