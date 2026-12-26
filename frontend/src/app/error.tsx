"use client";

import React from "react";
import Link from "next/link";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-[75vh] flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#000000]">
      <div className="max-w-md w-full surface-card p-8 text-center space-y-4">
        <h2 className="text-xl font-bold text-[#14243A] dark:text-white">Something went wrong</h2>
        <p className="text-xs text-[#64748B] dark:text-[#A3A3A3]">
          {error?.message || "An unexpected error occurred while rendering this page."}
        </p>
        <div className="flex justify-center gap-3">
          <button type="button" onClick={reset} className="btn-primary px-5 py-2 text-xs font-semibold">
            Try Again
          </button>
          <Link href="/" className="px-5 py-2 rounded-xl border border-[#E7ECF2] text-xs font-semibold text-[#14243A] dark:text-white">
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
