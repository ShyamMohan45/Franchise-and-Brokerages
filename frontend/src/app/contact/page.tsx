"use client";

import React, { useState, useEffect } from "react";
import { Mail, MapPin, CheckCircle2, Send, AlertCircle, Clock, UserCheck } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/providers/AuthProvider";

export default function ContactPage() {
  const { user } = useAuth();

  const [formData, setFormData] = useState({
    fullName: "",
    email: "",
    phone: "",
    subject: "",
    message: "",
    interestType: "expand_business",
    senderRole: "visitor",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setFormData((prev) => ({
        ...prev,
        fullName: prev.fullName || user.fullName || "",
        email: prev.email || user.email || "",
        senderRole: user.role || prev.senderRole,
        interestType:
          user.role === "investor"
            ? "invest_in_franchise"
            : user.role === "business_owner" || user.role === "brand_owner"
              ? "expand_business"
              : user.role === "broker"
                ? "brokerage_partnership"
                : prev.interestType,
      }));
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    try {
      const res = await api.post("/public/contact", {
        ...formData,
        phone: formData.phone.trim() || "Not provided",
      });
      if (res.success) {
        setIsSuccess(true);
        setFormData((prev) => ({
          ...prev,
          phone: "",
          subject: "",
          message: "",
        }));
      } else {
        setError(res.message || "Failed to submit enquiry");
      }
    } catch (err: any) {
      setError(err?.message || "Unable to submit enquiry right now. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-[#F8FAFC] dark:bg-[#050505] min-h-screen py-16 transition-colors duration-200">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="text-center max-w-2xl mx-auto space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#EFF4FF] dark:bg-[#171717] border border-[#BFD3FE] dark:border-[#262626] text-[#315EFB] text-xs font-semibold">
            <Mail className="w-3.5 h-3.5" />
            Contact Us — FranchiseBridge
          </div>
          <h1 className="text-4xl font-extrabold text-[#14243A] dark:text-white tracking-tight">
            Connect Directly With FranchiseBridge
          </h1>
          <p className="text-sm text-[#64748B] dark:text-slate-400">
            Reach the website owner and admin desk directly for franchise expansion, investor onboarding, or platform support.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Contact Info Card */}
          <div className="bg-[#14243A] text-white rounded-2xl p-8 space-y-8 border border-[#1C2A3E] shadow-sm flex flex-col justify-between">
            <div className="space-y-4">
              <div>
                <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-[#2DD4BF] mb-1">
                  Institutional Brokerage Desk
                </span>
                <h3 className="text-xl font-bold !text-white">FranchiseBridge Advisory</h3>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Have questions about expanding your brand, evaluating an opportunity, or partnering with FranchiseBridge? Reach out directly or submit the inquiry form to notify our admin team immediately.
              </p>

              <div className="space-y-4 text-xs text-slate-300 pt-4 border-t border-slate-700/60">
                <div className="flex items-start gap-3">
                  <MapPin className="w-4 h-4 text-[#315EFB] shrink-0 mt-0.5" />
                  <span>Mumbai, Maharashtra, India</span>
                </div>
                <div className="flex items-center gap-3">
                  <Mail className="w-4 h-4 text-[#315EFB] shrink-0" />
                  <a
                    href={`mailto:${process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'support@franchisebridge.in'}`}
                    className="hover:text-white font-medium transition-colors break-all"
                  >
                    {process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'support@franchisebridge.in'}
                  </a>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#1C2A3E] space-y-2 text-xs text-slate-300 border border-slate-700/50">
              <div className="flex items-center gap-2 font-semibold text-white">
                <Clock className="w-4 h-4 text-[#159D8B]" />
                <span>Direct Admin Routing</span>
              </div>
              <p className="text-[11px] text-slate-400">
                Every inquiry from investors, franchisors, or visitors goes straight to the FranchiseBridge Admin Inbox for review within 24 business hours.
              </p>
            </div>
          </div>

          {/* Contact Form */}
          <div className="lg:col-span-2 surface-card p-8 sm:p-10 space-y-6">
            {user && (
              <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#EFF4FF] dark:bg-[#171717] border border-[#BFD3FE] dark:border-[#262626] text-xs text-[#14243A] dark:text-slate-200">
                <UserCheck className="w-4 h-4 text-[#315EFB] shrink-0" />
                <span>
                  Signed in as <strong className="capitalize">{user.role?.replace("_", " ")}</strong> ({user.email}) — your query will be tagged with your account role.
                </span>
              </div>
            )}

            {isSuccess ? (
              <div className="py-12 text-center space-y-4">
                <CheckCircle2 className="w-16 h-16 text-[#159D8B] mx-auto" />
                <h3 className="text-xl font-bold text-[#14243A] dark:text-white">Query Sent to Admin</h3>
                <p className="text-xs text-[#64748B] dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                  Thank you! Your inquiry has been saved and delivered directly to the FranchiseBridge admin team for review.
                </p>
                <button
                  onClick={() => setIsSuccess(false)}
                  className="btn-secondary py-2 px-5 text-xs font-semibold inline-block"
                >
                  Send another inquiry
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4 text-xs">
                {error && (
                  <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 rounded-xl text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[#14243A] dark:text-slate-200 font-semibold mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={formData.fullName}
                      onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                      placeholder="e.g. Ramesh Kumar"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#111111] text-[#14243A] dark:text-white focus:outline-none focus:border-[#315EFB]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#14243A] dark:text-slate-200 font-semibold mb-1">Email Address *</label>
                    <input
                      type="email"
                      required
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      placeholder="e.g. ramesh@company.com"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#111111] text-[#14243A] dark:text-white focus:outline-none focus:border-[#315EFB]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-[#14243A] dark:text-slate-200 font-semibold mb-1">I am a *</label>
                    <select
                      value={formData.senderRole}
                      onChange={(e) => setFormData({ ...formData, senderRole: e.target.value })}
                      disabled={Boolean(user?.role)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#111111] text-[#14243A] dark:text-white focus:outline-none focus:border-[#315EFB] disabled:opacity-75"
                    >
                      <option value="visitor">Website Visitor</option>
                      <option value="investor">Investor</option>
                      <option value="business_owner">Franchisor / Brand Owner</option>
                      <option value="broker">Broker / Consultant</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[#14243A] dark:text-slate-200 font-semibold mb-1">Primary Interest *</label>
                    <select
                      value={formData.interestType}
                      onChange={(e) => setFormData({ ...formData, interestType: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#111111] text-[#14243A] dark:text-white focus:outline-none focus:border-[#315EFB]"
                    >
                      <option value="expand_business">Franchise My Business</option>
                      <option value="invest_in_franchise">Invest in Franchises</option>
                      <option value="brokerage_partnership">Brokerage Partnership</option>
                      <option value="support_request">Platform Support</option>
                      <option value="general">General Inquiry</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[#14243A] dark:text-slate-200 font-semibold mb-1">Phone (Optional)</label>
                    <input
                      type="tel"
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                      placeholder="Optional contact no."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#111111] text-[#14243A] dark:text-white focus:outline-none focus:border-[#315EFB]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[#14243A] dark:text-slate-200 font-semibold mb-1">Subject *</label>
                  <input
                    type="text"
                    required
                    value={formData.subject}
                    onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                    placeholder="e.g. Inquiring regarding franchise expansion"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#111111] text-[#14243A] dark:text-white focus:outline-none focus:border-[#315EFB]"
                  />
                </div>

                <div>
                  <label className="block text-[#14243A] dark:text-slate-200 font-semibold mb-1">Message *</label>
                  <textarea
                    rows={4}
                    required
                    value={formData.message}
                    onChange={(e) => setFormData({ ...formData, message: e.target.value })}
                    placeholder="Provide details about your business concept, investment query, or support request..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E7ECF2] dark:border-[#262626] bg-white dark:bg-[#111111] text-[#14243A] dark:text-white focus:outline-none focus:border-[#315EFB]"
                  />
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="btn-primary w-full py-3 text-sm font-semibold"
                  >
                    <Send className="w-4 h-4 mr-1" />
                    {isSubmitting ? "Submitting Inquiry..." : "Submit Inquiry"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
