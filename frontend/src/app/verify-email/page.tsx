"use client";

import React, { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { api } from "@/lib/api";

function VerifyEmailInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying your email address...");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Verification token is missing or invalid.");
      return;
    }
    api
      .get(`/auth/verify-email?token=${encodeURIComponent(token)}`)
      .then((res) => {
        if (res.success) {
          setStatus("success");
          setMessage(res.message || "Email verified successfully. You can now sign in.");
        } else {
          setStatus("error");
          setMessage(res.message || "Email verification failed or link expired.");
        }
      })
      .catch((err: any) => {
        setStatus("error");
        setMessage(err?.message || "Email verification failed or link expired.");
      });
  }, [token]);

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
        <Link href="/login" className="btn-primary inline-flex px-6 py-2.5 text-xs font-semibold">
          Continue to Login
        </Link>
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
