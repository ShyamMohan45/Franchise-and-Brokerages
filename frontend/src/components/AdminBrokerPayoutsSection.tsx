"use client";

import { usePipeline } from "@/providers/LiveProvider";
import React, { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
const formatCurrency = (value: number) => "₹" + Number(value ?? 0).toLocaleString("en-IN", {maximumFractionDigits: 2});
import {
  ShieldCheck,
  Wallet,
  Download,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Banknote,
  FileText,
} from "lucide-react";

interface AdminBrokerPayoutsSectionProps {
  isSuperAdmin: boolean;
  brokers: Array<{ _id: string; fullName: string; email: string }>;
  deals: Array<{ _id: string; dealTitle: string; dealCode?: string }>;
  onFeedback?: (fb: { type: "success" | "error"; text: string }) => void;
}

export function AdminBrokerPayoutsSection({
  isSuperAdmin,
  brokers,
  deals,
  onFeedback,
}: AdminBrokerPayoutsSectionProps) {
  const [payouts, setPayouts] = useState<any[]>([]);
  const [overview, setOverview] = useState<any>(null);
  const [policies, setPolicies] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [page,setPage] = useState(1);
  const [pages,setPages] = useState(1);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Super Admin Policy Form
  const [scope, setScope] = useState<"global" | "broker" | "deal">("global");
  const [targetBrokerId, setTargetBrokerId] = useState("");
  const [targetDealId, setTargetDealId] = useState("");
  const [compType, setCompType] = useState<"percentage" | "fixed">("percentage");
  const [percentageRate, setPercentageRate] = useState("");
  const [fixedAmountINR, setFixedAmountINR] = useState("");
  const [minWithdrawalINR, setMinWithdrawalINR] = useState("500");
  const [effectiveFrom, setEffectiveFrom] = useState(() => new Date().toISOString().split("T")[0]);
  const [policyNotes, setPolicyNotes] = useState("");
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Reject / Settle Modals
  const [rejectTarget, setRejectTarget] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [settleTarget, setSettleTarget] = useState<any>(null);
  const [settleMethod, setSettleMethod] = useState("NEFT");
  const [settleUtr, setSettleUtr] = useState("");
  const [settleNotes, setSettleNotes] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set("page", String(page));
      if (statusFilter !== "ALL") qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      const [payRes, polRes] = await Promise.all([
        api.get<any>(`/commissions/payouts?${qs.toString()}`),
        api.get<any>("/commissions/compensation/policies"),
      ]);
      if (payRes.success) {
        setPages(payRes.data?.pagination?.totalPages || 1);
        setPayouts(payRes.data?.payouts || []);
        setOverview(payRes.data?.adminOverview || null);
      }
      if (polRes.success) {
        setPolicies(polRes.data?.policies || []);
      }
    } catch (err: any) {
      onFeedback?.({ type: "error", text: err?.message || "Failed to load broker payouts." });
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, search, onFeedback]);

  useEffect(() => {
    loadData();
  }, [loadData]);
  usePipeline(loadData);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setSavingPolicy(true);
    try {
      const res = await api.post<any>("/commissions/compensation/policies", {
        scope,
        brokerId: scope === "broker" ? targetBrokerId : undefined,
        dealId: scope === "deal" ? targetDealId : undefined,
        compensationType: compType,
        percentageRate: compType === "percentage" ? Number(percentageRate) : undefined,
        fixedAmountINR: compType === "fixed" ? Number(fixedAmountINR) : undefined,
        minWithdrawalINR: Number(minWithdrawalINR),
        effectiveFrom,
        isEnabled: true,
        notes: policyNotes.trim() || undefined,
      });
      if (res.success) {
        onFeedback?.({ type: "success", text: res.message || "Compensation policy saved." });
        setPolicyNotes("");
        await loadData();
      } else {
        onFeedback?.({ type: "error", text: res.message || "Failed to save policy." });
      }
    } catch (err: any) {
      onFeedback?.({ type: "error", text: err?.message || "Failed to save policy." });
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleTogglePolicy = async (policyId: string, nextEnabled: boolean) => {
    setBusyId(policyId);
    try {
      const res = await api.patch<any>(`/commissions/compensation/policies/${policyId}/toggle`, {
        isEnabled: nextEnabled,
      });
      if (res.success) {
        onFeedback?.({ type: "success", text: res.message || "Policy updated." });
        await loadData();
      }
    } catch (err: any) {
      onFeedback?.({ type: "error", text: err?.message || "Failed to toggle policy." });
    } finally {
      setBusyId(null);
    }
  };

  const handleApprove = async (payout: any) => {
    const notes = window.prompt("Approval reason for " + payout.payoutNumber)?.trim();
    if (!notes) return;
    setBusyId(payout._id);
    try {
      const res = await api.post<any>(`/commissions/payouts/${payout._id}/approve`, {notes});
      if (res.success) {
        onFeedback?.({ type: "success", text: `Payout ${payout.payoutNumber} approved.` });
        await loadData();
      } else {
        onFeedback?.({ type: "error", text: res.message || "Approval failed." });
      }
    } catch (err: any) {
      onFeedback?.({ type: "error", text: err?.message || "Approval failed." });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || !rejectReason.trim()) return;
    setBusyId(rejectTarget._id);
    try {
      const res = await api.post<any>(`/commissions/payouts/${rejectTarget._id}/reject`, {
        reason: rejectReason.trim(),
      });
      if (res.success) {
        onFeedback?.({ type: "success", text: `Payout ${rejectTarget.payoutNumber} rejected.` });
        setRejectTarget(null);
        setRejectReason("");
        await loadData();
      } else {
        onFeedback?.({ type: "error", text: res.message || "Rejection failed." });
      }
    } catch (err: any) {
      onFeedback?.({ type: "error", text: err?.message || "Rejection failed." });
    } finally {
      setBusyId(null);
    }
  };

  const handleSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget || !settleUtr.trim()) return;
    if (!window.confirm("I verified the completed bank transfer, amount and reference. Record this settlement?")) return;
    setBusyId(settleTarget._id);
    try {
      const res = await api.post<any>(`/commissions/payouts/${settleTarget._id}/settle`, {
        verified: true, settlementMethod: settleMethod,
        settlementReference: settleUtr.trim(),
        settlementNotes: settleNotes.trim() || undefined,
      });
      if (res.success) {
        onFeedback?.({ type: "success", text: `Payout ${settleTarget.payoutNumber} settled (UTR: ${settleUtr.trim().toUpperCase()}).` });
        setSettleTarget(null);
        setSettleUtr("");
        setSettleNotes("");
        await loadData();
      } else {
        onFeedback?.({ type: "error", text: res.message || "Settlement failed." });
      }
    } catch (err: any) {
      onFeedback?.({ type: "error", text: err?.message || "Settlement failed." });
    } finally {
      setBusyId(null);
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
      onFeedback?.({ type: "error", text: err?.message || "Export failed." });
    }
  };

  return (
    <div className="space-y-6">
      {/* Platform Overview Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { label: "Platform Retained Principal", value: overview?.platformRetainedINR || 0, tone: "text-navy-900" },
          { label: "Total Broker Earned", value: overview?.totalBrokerEarnedINR || 0, tone: "text-emerald-600" },
          { label: "Pending / Approved Payouts", value: overview?.pendingPayoutsINR || 0, tone: "text-amber-600" },
          { label: "Total Settled Payouts", value: overview?.totalSettledINR || 0, tone: "text-indigo-600" },
          { label: "Refund Clawback Liabilities", value: overview?.refundLiabilitiesINR || 0, tone: "text-rose-600" },
        ].map((c) => (
          <div key={c.label} className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <div className="text-[11px] font-bold text-slate-400 uppercase">{c.label}</div>
            <div className={`text-xl font-extrabold mt-1 ${c.tone}`}>{formatCurrency(c.value)}</div>
          </div>
        ))}
      </div>

      {/* Super Admin Compensation Policy Configuration */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 space-y-5 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-navy-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-600" />
              Broker Compensation Policy Configuration
            </h3>
            <p className="text-xs text-slate-500">
              Precedence: Deal Override &gt; Broker Policy &gt; Global Policy. Earnings accrue only when an explicit enabled policy is configured.
            </p>
          </div>
          {!isSuperAdmin && (
            <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 text-slate-600">
              Super Admin Edit Only
            </span>
          )}
        </div>

        {isSuperAdmin && (
          <form onSubmit={handleSavePolicy} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="font-bold text-slate-700 block mb-1">Scope</label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as any)}
                className="w-full border border-slate-200 rounded-xl px-3 py-2 bg-white"
              >
                <option value="global">Global Default</option>
                <option value="broker">Individual Broker</option>
                <option value="deal">Deal Override</option>
              </select>
            </div>
            {scope === "broker" && (
              <div>
                <label className="font-bold text-slate-700 block mb-1">Target Broker</label>
                <select
                  required
                  value={targetBrokerId}
                  onChange={(e) => setTargetBrokerId(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 bg-white"
                >
                  <option value="">Select broker...</option>
                  {brokers.map((b) => (
                    <option key={b._id} value={b._id}>
                      {b.fullName} ({b.email})
                    </option>
                  ))}
                </select>
              </div>
            )}
            {scope === "deal" && (
              <div>
                <label className="font-bold text-slate-700 block mb-1">Target Deal</label>
                <select
                  required
                  value={targetDealId}
                  onChange={(e) => setTargetDealId(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 bg-white"
                >
                  <option value="">Select deal...</option>
                  {deals.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.dealTitle}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="font-bold text-slate-700 block mb-1">Type</label>
              <select
                value={compType}
                onChange={(e) => setCompType(e.target.value as any)}
                className="w-full border border-slate-200 rounded-xl px-3 py-2 bg-white"
              >
                <option value="percentage">Percentage of Principal (%)</option>
                <option value="fixed">Fixed Amount (INR)</option>
              </select>
            </div>
            {compType === "percentage" ? (
              <div>
                <label className="font-bold text-slate-700 block mb-1">Broker Share (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  required
                  value={percentageRate}
                  onChange={(e) => setPercentageRate(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
            ) : (
              <div>
                <label className="font-bold text-slate-700 block mb-1">Fixed Amount (INR)</label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  required
                  value={fixedAmountINR}
                  onChange={(e) => setFixedAmountINR(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
            )}
            <div>
              <label className="font-bold text-slate-700 block mb-1">Min Withdrawal (INR)</label>
              <input
                type="number"
                min={0}
                value={minWithdrawalINR}
                onChange={(e) => setMinWithdrawalINR(e.target.value)}
                className="w-full border border-slate-200 rounded-xl px-3 py-2"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Effective From</label>
              <input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                className="w-full border border-slate-200 rounded-xl px-3 py-2"
              />
            </div>
            <div className="sm:col-span-2 flex items-end gap-2">
              <input
                type="text"
                placeholder="Audit note / justification (optional)"
                value={policyNotes}
                onChange={(e) => setPolicyNotes(e.target.value)}
                className="flex-1 border border-slate-200 rounded-xl px-3 py-2"
              />
              <button
                type="submit"
                disabled={savingPolicy}
                className="px-4 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold whitespace-nowrap"
              >
                {savingPolicy ? "Saving..." : "Save Policy Version"}
              </button>
            </div>
          </form>
        )}

        {/* Policy Version History */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-[11px] uppercase text-slate-400 border-b border-slate-100">
              <tr>
                <th className="py-2 pr-3">Scope / Target</th>
                <th className="py-2 pr-3">Version</th>
                <th className="py-2 pr-3">Rate / Amount</th>
                <th className="py-2 pr-3">Effective From</th>
                <th className="py-2 pr-3">State</th>
                {isSuperAdmin && <th className="py-2 text-right">Control</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {policies.map((pol) => (
                <tr key={pol._id}>
                  <td className="py-2.5 pr-3 font-bold">
                    {pol.scope.toUpperCase()}
                    {pol.broker?.fullName ? ` · ${pol.broker.fullName}` : ""}
                    {pol.deal?.dealTitle ? ` · ${pol.deal.dealTitle}` : ""}
                  </td>
                  <td className="py-2.5 pr-3">v{pol.version}{pol.isActive ? " (Current)" : " (Archived)"}</td>
                  <td className="py-2.5 pr-3 font-semibold">
                    {pol.compensationType === "percentage"
                      ? `${pol.percentageRate}%`
                      : formatCurrency(pol.fixedAmountINR || 0)}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-500">
                    {new Date(pol.effectiveFrom).toLocaleDateString("en-IN")}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        pol.isEnabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {pol.isEnabled ? "ENABLED" : "DISABLED"}
                    </span>
                  </td>
                  {isSuperAdmin && (
                    <td className="py-2.5 text-right">
                      {pol.isActive && (
                        <button
                          type="button"
                          disabled={busyId === pol._id}
                          onClick={() => handleTogglePolicy(pol._id, !pol.isEnabled)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 font-bold"
                        >
                          {pol.isEnabled ? "Disable" : "Enable"}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <section className="bg-white rounded-3xl border border-slate-200 p-6 space-y-4 shadow-sm">
        <h3 className="text-base font-extrabold text-navy-900">Broker statements &amp; adjustments</h3>
        {!overview?.brokerWallets?.length && <p className="text-sm">No broker balances yet.</p>}
        <div className="max-h-96 overflow-auto divide-y divide-slate-100">
          {overview?.brokerWallets?.map((w: any) => w.broker && (
            <div key={w.broker._id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
              <strong>{w.broker.fullName}</strong>
              <span>Earned {formatCurrency(w.totalEarnedINR)}</span>
              <span>Available {formatCurrency(w.availableBalanceINR)}</span>
              <span>Refund adjustments {formatCurrency(w.refundAdjustmentINR)}</span>
              <span>Settled {formatCurrency(w.settledPayoutINR)}</span>
              <button type="button" className="font-bold text-blue-700"
                onClick={() => handleDownloadBlob("/commissions/broker/earnings/statement/csv?brokerId=" + w.broker._id, w.broker._id + "-statement.csv")}>
                Statement CSV
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Payout Requests Queue & Settlement */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-extrabold text-navy-900 flex items-center gap-2">
            <Banknote className="w-4 h-4 text-emerald-600" />
            Broker Payout Queue &amp; Manual Settlement
          </h3>
          <nav aria-label="Payout pages" className="flex gap-3 text-sm">
            <button disabled={loading || page <= 1} onClick={() => setPage(page-1)}>Previous</button>
            {page} / {pages}
            <button disabled={loading || page >= pages} onClick={() => setPage(page+1)}>Next</button>
          </nav>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              placeholder="Search Payout # or UTR..."
              value={search}
              onChange={(e) => {setPage(1);setSearch(e.target.value)}}
              className="border border-slate-200 rounded-xl px-3 py-1.5"
            />
            <select
              value={statusFilter}
              onChange={(e) => {setPage(1);setStatusFilter(e.target.value)}}
              className="border border-slate-200 rounded-xl px-3 py-1.5 bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="REQUESTED">Requested</option>
              <option value="APPROVED">Approved</option>
              <option value="SETTLED">Settled</option>
              <option value="REJECTED">Rejected</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
            <button
              type="button"
              onClick={() => handleDownloadBlob("/commissions/payouts/export/csv", "broker-payouts.csv")}
              className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 font-bold flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              Payouts CSV
            </button>
            <button
              type="button"
              onClick={loadData}
              className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 font-bold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {payouts.length === 0 ? (
          <p className="text-xs text-slate-400 italic py-6 text-center">No broker payout requests found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-[11px] uppercase text-slate-400 border-b border-slate-100">
                <tr>
                  <th className="py-2 pr-3">Payout #</th>
                  <th className="py-2 pr-3">Broker</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Account (Masked)</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">UTR</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payouts.map((p) => (
                  <tr key={p._id}>
                    <td className="py-3 pr-3 font-bold">{p.payoutNumber}</td>
                    <td className="py-3 pr-3">{p.broker?.fullName || "-"}</td>
                    <td className="py-3 pr-3 font-extrabold">{formatCurrency(p.requestedAmountINR)}</td>
                    <td className="py-3 pr-3 text-slate-600">
                      {p.bankDetailsSnapshot?.accountNumberMasked || p.bankDetailsSnapshot?.upiIdMasked || "-"}
                    </td>
                    <td className="py-3 pr-3 font-bold">{p.status}</td>
                    <td className="py-3 pr-3 font-mono text-emerald-700">{p.settlementReference || "-"}</td>
                    <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                      {p.status === "REQUESTED" && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === p._id}
                            onClick={() => handleApprove(p)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busyId === p._id}
                            onClick={() => {
                              setRejectTarget(p);
                              setRejectReason("");
                            }}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-bold"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {p.status === "APPROVED" && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === p._id}
                            onClick={() => {
                              setSettleTarget(p);
                              setSettleUtr("");
                              setSettleNotes("");
                            }}
                            className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
                          >
                            Record Settlement
                          </button>
                          <button
                            type="button"
                            disabled={busyId === p._id}
                            onClick={() => {
                              setRejectTarget(p);
                              setRejectReason("");
                            }}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-bold"
                          >
                            Reject
                          </button>
                        </>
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
                          className="px-2.5 py-1 rounded-lg border border-indigo-200 text-indigo-700 font-bold inline-flex items-center gap-1"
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

      {/* Reject Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleReject} className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4">
            <h4 className="text-base font-extrabold text-navy-900">Reject Payout {rejectTarget.payoutNumber}</h4>
            <textarea
              required
              rows={3}
              placeholder="Mandatory rejection reason..."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === rejectTarget._id}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Settle Modal */}
      {settleTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleSettle} className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 text-xs">
            <h4 className="text-base font-extrabold text-navy-900">
              Record Manual Settlement · {settleTarget.payoutNumber}
            </h4>
            <p className="text-slate-500">
              Amount: <strong>{formatCurrency(settleTarget.requestedAmountINR)}</strong> (No automated bank transfer is initiated.)
            </p>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Method</label>
              <select
                value={settleMethod}
                onChange={(e) => setSettleMethod(e.target.value)}
                className="w-full border border-slate-200 rounded-xl px-3 py-2 bg-white"
              >
                <option value="NEFT">NEFT</option>
                <option value="RTGS">RTGS</option>
                <option value="IMPS">IMPS</option>
                <option value="UPI">UPI</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Bank Reference / UTR *</label>
              <input
                type="text"
                required
                minLength={4}
                placeholder="e.g. UTR202612280001"
                value={settleUtr}
                onChange={(e) => setSettleUtr(e.target.value)}
                className="w-full border border-slate-200 rounded-xl px-3 py-2 uppercase"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Settlement Notes</label>
              <textarea
                rows={2}
                value={settleNotes}
                onChange={(e) => setSettleNotes(e.target.value)}
                className="w-full border border-slate-200 rounded-xl px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSettleTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === settleTarget._id}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold"
              >
                Confirm Settlement
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
