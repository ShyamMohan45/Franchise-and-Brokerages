"use client";

import { usePipeline } from "@/providers/LiveProvider";
import React, { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
const formatCurrency = (value: number) => "₹" + Number(value ?? 0).toLocaleString("en-IN", {maximumFractionDigits: 2});
import {
  Wallet,
  ArrowDownToLine,
  Download,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  FileText,
} from "lucide-react";

interface BrokerEarningsSectionProps {
  onFeedback?: (fb: { type: "success" | "error"; text: string }) => void;
}

export function BrokerEarningsSection({ onFeedback }: BrokerEarningsSectionProps) {
  const [summary, setSummary] = useState<any>(null);
  const [ledger, setLedger] = useState<any[]>([]);
  const [payouts, setPayouts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [status,setStatus] = useState("ALL");
  const [ledgerPage,setLedgerPage] = useState(1);
  const [ledgerPages,setLedgerPages] = useState(1);
  const [payoutPage,setPayoutPage] = useState(1);
  const [payoutPages,setPayoutPages] = useState(1);
  const sequence = React.useRef(0);
  // Filters
  const [entryTypeFilter, setEntryTypeFilter] = useState<string>("");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");

  // Request Payout Modal
  const requestKey = React.useRef("");
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [amountINR, setAmountINR] = useState("");
  const [accountHolderName, setAccountHolderName] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [ifscCode, setIfscCode] = useState("");
  const [upiId, setUpiId] = useState("");
  const [payoutNotes, setPayoutNotes] = useState("");
  const [submittingPayout, setSubmittingPayout] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true);
    setError(null);
    try {
      const ledgerParams = new URLSearchParams();
      ledgerParams.set("page", String(ledgerPage));
      if (entryTypeFilter) ledgerParams.set("entryType", entryTypeFilter);
      if (startDate) ledgerParams.set("startDate", startDate);
      if (endDate) ledgerParams.set("endDate", endDate);
      const qs = ledgerParams.toString() ? `?${ledgerParams.toString()}` : "";

      const [sumRes, ledRes, payRes] = await Promise.all([
        api.get<any>("/commissions/broker/earnings/summary"),
        api.get<any>(`/commissions/broker/earnings/ledger${qs}`),
        api.get<any>(`/commissions/payouts?status=${status}&page=${payoutPage}`),
      ]);
      if(request !== sequence.current) return;
      setLedgerPages(ledRes.data?.pagination?.totalPages || 1);
      setPayoutPages(payRes.data?.pagination?.totalPages || 1);
      if (sumRes.success) setSummary(sumRes.data);
      if (ledRes.success) setLedger(ledRes.data?.entries || []);
      if (payRes.success) setPayouts(payRes.data?.payouts || []);
    } catch (err: any) {
      if(request !== sequence.current) return;
      setError(err?.message || "Failed to load broker earnings.");
    } finally {
      if(request === sequence.current) setLoading(false);
    }
  }, [entryTypeFilter, startDate, endDate, ledgerPage, payoutPage, status]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);
  usePipeline(loadAll);

  const handleRequestPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmt = Number(amountINR);
    if (!numericAmt || numericAmt <= 0) {
      onFeedback?.({ type: "error", text: "Enter a valid payout amount greater than ₹0." });
      return;
    }
    if (!accountHolderName.trim()) {
      onFeedback?.({ type: "error", text: "Account holder name is required." });
      return;
    }
    if (!accountNumber.trim() && !upiId.trim()) {
      onFeedback?.({ type: "error", text: "Provide either a bank account number or UPI ID." });
      return;
    }

    setSubmittingPayout(true);
    try {
      const res = await api.post<any>("/commissions/payouts/request", {
        amountINR: numericAmt, idempotencyKey: requestKey.current,
        accountHolderName: accountHolderName.trim(),
        bankName: bankName.trim() || undefined,
        accountNumber: accountNumber.trim() || undefined,
        ifscCode: ifscCode.trim() || undefined,
        upiId: upiId.trim() || undefined,
        notes: payoutNotes.trim() || undefined,
      });
      if (res.success) {
        onFeedback?.({ type: "success", text: res.message || "Payout request submitted." });
        setPayoutModalOpen(false);
        setAmountINR("");
        setPayoutNotes("");
        await loadAll();
      } else {
        onFeedback?.({ type: "error", text: res.message || "Failed to submit payout request." });
      }
    } catch (err: any) {
      onFeedback?.({ type: "error", text: err?.message || "Failed to submit payout request." });
    } finally {
      setSubmittingPayout(false);
    }
  };

  const handleCancelPayout = async (payoutId: string, payoutNumber: string) => {
    if (typeof window !== "undefined" && !window.confirm(`Cancel payout request ${payoutNumber}?`)) {
      return;
    }
    setActionBusyId(payoutId);
    try {
      const res = await api.post<any>(`/commissions/payouts/${payoutId}/cancel`, {
        reason: "Cancelled by broker prior to approval",
      });
      if (res.success) {
        onFeedback?.({ type: "success", text: `Payout ${payoutNumber} cancelled and balance restored.` });
        await loadAll();
      } else {
        onFeedback?.({ type: "error", text: res.message || "Could not cancel payout request." });
      }
    } catch (err: any) {
      onFeedback?.({ type: "error", text: err?.message || "Could not cancel payout request." });
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDownloadBlob = async (endpoint: string, filename: string) => {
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
      onFeedback?.({ type: "success", text: `Downloaded ${filename}.` });
    } catch (err: any) {
      onFeedback?.({ type: "error", text: err?.message || "Download failed." });
    }
  };

  const wallet = summary?.wallet || {};
  const availableINR = Number(wallet.availableBalanceINR || 0);
  const minWithdrawalINR = Number(summary?.minWithdrawalINR ?? 500);
  const hasDeficit = Number(wallet.negativeCarryoverINR || 0) > 0;

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h3 className="text-xl font-extrabold text-navy-900 flex items-center gap-2">
              <Wallet className="w-5 h-5 text-emerald-600" />
              My Earnings &amp; Payouts
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Immutable broker compensation ledger calculated strictly from verified collected commission principal (excluding GST).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleDownloadBlob("/commissions/broker/earnings/statement/csv", "broker-earnings-statement.csv")}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Statement CSV
            </button>
            <button
              type="button"
              onClick={loadAll}
              disabled={loading}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={availableINR <= 0 || availableINR < minWithdrawalINR || hasDeficit}
              onClick={() => {
                setAmountINR(String(Math.max(0, availableINR)));
                requestKey.current = crypto.randomUUID();
                setPayoutModalOpen(true);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Request Payout
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
            {error}
          </div>
        )}

        {hasDeficit && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-3 text-xs text-rose-800">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Refund Clawback Balance: {formatCurrency(wallet.negativeCarryoverINR)}</span>
              <p className="mt-0.5">
                A customer commission refund exceeded your un-withdrawn balance. Future verified earnings will automatically offset this negative carryover before new payouts become eligible.
              </p>
            </div>
          </div>
        )}

        {!summary?.effectivePolicy && (
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-medium text-amber-800">
            No active broker compensation policy is currently configured for your account. Contact Super Admin to activate compensation rules.
          </div>
        )}

        {summary?.effectivePolicy && (
          <div className="p-3.5 rounded-2xl bg-emerald-50/60 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Active Policy:</strong>{" "}
              {summary.effectivePolicy.scope.toUpperCase()} v{summary.effectivePolicy.version} —{" "}
              {summary.effectivePolicy.compensationType === "percentage"
                ? `${summary.effectivePolicy.percentageRate}% of collected principal (excl. GST)`
                : `Fixed ${formatCurrency(summary.effectivePolicy.fixedAmountINR || 0)} per deal`}
            </span>
            <span className="font-semibold">Min Withdrawal: {formatCurrency(minWithdrawalINR)}</span>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
          {[
            { label: "Total Earned", value: wallet.totalEarnedINR || 0, tone: "text-navy-900" },
            { label: "Pending Eligibility", value: wallet.pendingEligibilityINR || 0, tone: "text-slate-600" },
            { label: "Available Balance", value: wallet.availableBalanceINR || 0, tone: availableINR >= 0 ? "text-emerald-600" : "text-rose-600" },
            { label: "Pending Payout", value: wallet.pendingPayoutINR || 0, tone: "text-amber-600" },
            { label: "Approved Payout", value: wallet.approvedPayoutINR || 0, tone: "text-blue-600" },
            { label: "Total Settled", value: wallet.settledPayoutINR || 0, tone: "text-indigo-700" },
            { label: "Refund Adjustments", value: wallet.refundAdjustmentINR || 0, tone: "text-rose-600" },
          ].map((card) => (
            <div key={card.label} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
              <div className="text-[11px] font-bold text-slate-500 uppercase">{card.label}</div>
              <div className={`text-lg font-extrabold mt-1 ${card.tone}`}>{formatCurrency(card.value)}</div>
            </div>
          ))}
        </div>

        {/* Deal-wise & Monthly Analytics */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="border border-slate-200 rounded-2xl p-4 space-y-3">
            <h4 className="text-sm font-bold text-navy-900">Deal-wise Earnings Breakdown</h4>
            {(summary?.dealBreakdown || []).length === 0 ? (
              <p className="text-xs text-slate-400 italic py-4 text-center">No verified broker earnings recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {(summary?.dealBreakdown || []).map((d: any) => (
                  <div key={d.dealId} className="py-2.5 flex items-center justify-between text-xs gap-2">
                    <div>
                      <div className="font-bold text-slate-800">{d.dealTitle}</div>
                      <div className="text-[11px] text-slate-500">
                        {d.agreementNumber} · Collected Principal: {formatCurrency(d.collectedPrincipalINR)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-extrabold text-emerald-700">{formatCurrency(d.netINR)}</div>
                      {d.reversedINR > 0 && (
                        <div className="text-[10px] text-rose-600">Reversed: -{formatCurrency(d.reversedINR)}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border border-slate-200 rounded-2xl p-4 space-y-3">
            <h4 className="text-sm font-bold text-navy-900">Monthly Earnings Analytics</h4>
            {(summary?.monthlyAnalytics || []).length === 0 ? (
              <p className="text-xs text-slate-400 italic py-4 text-center">No monthly earnings history yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {(summary?.monthlyAnalytics || []).map((m: any) => (
                  <div key={m.month} className="py-2.5 flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700">{m.month}</span>
                    <div className="flex items-center gap-4">
                      <span className="text-slate-500">Gross: {formatCurrency(m.earnedINR)}</span>
                      {m.reversedINR > 0 && <span className="text-rose-600">-{formatCurrency(m.reversedINR)}</span>}
                      <span className="font-extrabold text-navy-900">Net: {formatCurrency(m.netINR)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Payout Requests & Settlement History */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-4 shadow-sm">
        <h4 className="text-base font-extrabold text-navy-900">Payout Requests &amp; Settlement History</h4>
        <select aria-label="Payout status" className="rounded border p-2 text-xs" value={status} onChange={e=>{setPayoutPage(1); setStatus(e.target.value)}}>
          {["ALL","REQUESTED","APPROVED","REJECTED","SETTLED","CANCELLED"].map(v=><option key={v}>{v}</option>)}
        </select>
        {payoutPages>1 && <nav aria-label="Payout pages" className="flex gap-3 text-sm">
          <button disabled={payoutPage<=1} onClick={()=>setPayoutPage(payoutPage-1)}>Previous</button>
          {payoutPage} / {payoutPages}
          <button disabled={payoutPage>=payoutPages} onClick={()=>setPayoutPage(payoutPage+1)}>Next</button>
        </nav>}
        {payouts.length === 0 ? (
          <p className="text-xs text-slate-400 italic py-6 text-center">No payout requests submitted yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-[11px] uppercase text-slate-400 border-b border-slate-100">
                <tr>
                  <th className="py-2 pr-3">Payout #</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Bank / UPI</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">UTR / Notes</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payouts.map((p) => (
                  <tr key={p._id}>
                    <td className="py-3 pr-3 font-bold text-navy-900">{p.payoutNumber}</td>
                    <td className="py-3 pr-3 font-extrabold">{formatCurrency(p.requestedAmountINR)}</td>
                    <td className="py-3 pr-3 text-slate-600">
                      {p.bankDetailsSnapshot?.accountHolderName}{" "}
                      <span className="text-slate-400">
                        {p.bankDetailsSnapshot?.accountNumberMasked || p.bankDetailsSnapshot?.upiIdMasked || ""}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
                        {p.status}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-slate-600">
                      {p.settlementReference ? (
                        <span className="font-mono text-emerald-700">{p.settlementReference}</span>
                      ) : p.rejectionReason ? (
                        <span className="text-rose-600">{p.rejectionReason}</span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td className="py-3 text-right space-x-2">
                      {p.status === "REQUESTED" && (
                        <button
                          type="button"
                          disabled={actionBusyId === p._id}
                          onClick={() => handleCancelPayout(p._id, p.payoutNumber)}
                          className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-bold"
                        >
                          {actionBusyId === p._id ? "..." : "Cancel"}
                        </button>
                      )}
                      {p.status === "SETTLED" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadBlob(
                              `/commissions/payouts/${p._id}/receipt/pdf`,
                              `${p.payoutNumber}-receipt.pdf`
                            )
                          }
                          className="px-2.5 py-1 rounded-lg border border-indigo-200 text-indigo-700 hover:bg-indigo-50 font-bold inline-flex items-center gap-1"
                        >
                          <FileText className="w-3 h-3" />
                          Receipt PDF
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Immutable Ledger Table */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
        {ledgerPages>1 && <nav aria-label="Ledger pages" className="flex gap-3 text-sm">
          <button disabled={ledgerPage<=1} onClick={()=>setLedgerPage(ledgerPage-1)}>Previous</button>
          {ledgerPage} / {ledgerPages}
          <button disabled={ledgerPage>=ledgerPages} onClick={()=>setLedgerPage(ledgerPage+1)}>Next</button>
        </nav>}
          <h4 className="text-base font-extrabold text-navy-900">Immutable Earnings Ledger</h4>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={entryTypeFilter}
              onChange={(e) => {setLedgerPage(1); setEntryTypeFilter(e.target.value)}}
              className="border border-slate-200 rounded-xl px-2.5 py-1.5 bg-white"
            >
              <option value="">All Entry Types</option>
              <option value="EARNING_CREDIT">Earning Credits</option>
              <option value="REFUND_REVERSAL">Refund Reversals</option>
              <option value="PAYOUT_RESERVE">Payout Reservations</option>
              <option value="PAYOUT_RELEASE">Reservation Releases</option>
              <option value="PAYOUT_SETTLED">Settled Payouts</option>
            </select>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {setLedgerPage(1); setStartDate(e.target.value)}}
              className="border border-slate-200 rounded-xl px-2.5 py-1.5 bg-white"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => {setLedgerPage(1); setEndDate(e.target.value)}}
              className="border border-slate-200 rounded-xl px-2.5 py-1.5 bg-white"
            />
          </div>
        </div>
        {ledger.length === 0 ? (
          <p className="text-xs text-slate-400 italic py-6 text-center">No ledger entries match the current filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-[11px] uppercase text-slate-400 border-b border-slate-100">
                <tr>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Description</th>
                  <th className="py-2 pr-3 text-right">Principal (Excl. GST)</th>
                  <th className="py-2 text-right">Ledger Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.map((e) => (
                  <tr key={e._id}>
                    <td className="py-2.5 pr-3 text-slate-500">{new Date(e.createdAt).toLocaleDateString("en-IN")}</td>
                    <td className="py-2.5 pr-3 font-bold">{e.entryType}</td>
                    <td className="py-2.5 pr-3 text-slate-700">{e.description}</td>
                    <td className="py-2.5 pr-3 text-right text-slate-500">
                      {e.collectedPrincipalPaise ? formatCurrency(e.collectedPrincipalPaise / 100) : "-"}
                    </td>
                    <td
                      className={`py-2.5 text-right font-extrabold ${
                        e.amountPaise < 0 ? "text-rose-600" : "text-emerald-700"
                      }`}
                    >
                      {e.amountPaise < 0 ? "-" : "+"}
                      {formatCurrency(Math.abs(e.amountINR || 0))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Request Payout Modal */}
      {payoutModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleRequestPayout}
            className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-lg font-extrabold text-navy-900">Request Broker Payout</h3>
            <p className="text-xs text-slate-500">
              Available Balance: <strong>{formatCurrency(availableINR)}</strong> · Min Withdrawal:{" "}
              <strong>{formatCurrency(minWithdrawalINR)}</strong>
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Amount (INR) *</label>
                <input
                  type="number"
                  min={minWithdrawalINR}
                  max={availableINR}
                  step="0.01"
                  required
                  value={amountINR}
                  onChange={(e) => setAmountINR(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Account Holder Name *</label>
                <input
                  type="text"
                  required
                  value={accountHolderName}
                  onChange={(e) => setAccountHolderName(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Bank Name</label>
                  <input
                    type="text"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">IFSC Code</label>
                  <input
                    type="text"
                    value={ifscCode}
                    onChange={(e) => setIfscCode(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 uppercase"
                  />
                </div>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Bank Account Number</label>
                <input
                  type="text"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder="Stored masked (****1234)"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">UPI ID (Optional alternative)</label>
                <input
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={payoutNotes}
                  onChange={(e) => setPayoutNotes(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submittingPayout}
                onClick={() => setPayoutModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingPayout}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                {submittingPayout ? "Submitting..." : "Submit Payout Request"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
