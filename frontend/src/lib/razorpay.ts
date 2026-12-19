"use client";

import { api } from "@/lib/api";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, any>) => {
      open: () => void;
      on?: (event: string, callback: (resp: any) => void) => void;
    };
  }
}

export interface WebCheckoutParams {
  purpose: "subscription" | "investor_premium" | "featured_listing" | "commission";
  planId?: string;
  packageId?: string;
  entityType?: "Subscription" | "FranchiseListing" | "CommissionAgreement";
  entityId?: string;
  billingInterval?: "monthly" | "yearly";
  customAmountINR?: number;
  title?: string;
  description?: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  metadata?: Record<string, any>;
}

export interface WebCheckoutResponse {
  success: boolean;
  cancelled?: boolean;
  isSandbox: boolean;
  transaction?: any;
  invoice?: any;
}

const RAZORPAY_SCRIPT_SRC = "https://checkout.razorpay.com/v1/checkout.js";

export function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Razorpay Checkout requires a browser environment."));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_SCRIPT_SRC}"]`
    );
    if (existing) {
      if (window.Razorpay) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Failed to load Razorpay Checkout SDK.")),
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = RAZORPAY_SCRIPT_SRC;
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) {
        resolve();
      } else {
        reject(new Error("Razorpay SDK loaded without initializing window.Razorpay."));
      }
    };
    script.onerror = () =>
      reject(new Error("Unable to load Razorpay Checkout script. Check your network."));
    document.body.appendChild(script);
  });
}

function openRazorpayModal(options: {
  keyId: string;
  amountPaise: number;
  currency: string;
  orderId: string;
  name: string;
  description: string;
  prefill?: { name?: string; email?: string; contact?: string };
  notes?: Record<string, any>;
}): Promise<{
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}> {
  return new Promise((resolve, reject) => {
    if (!window.Razorpay) {
      reject(new Error("Razorpay Checkout is not initialized."));
      return;
    }

    let settled = false;

    const rzp = new window.Razorpay({
      key: options.keyId,
      amount: options.amountPaise,
      currency: options.currency || "INR",
      name: options.name,
      description: options.description,
      order_id: options.orderId,
      prefill: {
        name: options.prefill?.name || "",
        email: options.prefill?.email || "",
        contact: options.prefill?.contact || "",
      },
      notes: options.notes || {},
      theme: {
        color: "#315EFB",
      },
      handler: (response: any) => {
        settled = true;
        resolve({
          razorpay_order_id: response.razorpay_order_id || options.orderId,
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_signature: response.razorpay_signature,
        });
      },
      modal: {
        ondismiss: () => {
          if (!settled) {
            const err: any = new Error("Payment checkout was cancelled.");
            err.isCancelled = true;
            reject(err);
          }
        },
      },
    });

    if (typeof rzp.on === "function") {
      rzp.on("payment.failed", (resp: any) => {
        if (!settled) {
          settled = true;
          reject(
            new Error(
              resp?.error?.description || "Razorpay payment failed. Please try again."
            )
          );
        }
      });
    }

    rzp.open();
  });
}

export async function executeRazorpayCheckout(
  params: WebCheckoutParams
): Promise<WebCheckoutResponse> {
  const orderRes = await api.post<any>("/payments/order", {
    purpose: params.purpose,
    planId: params.planId,
    packageId: params.packageId,
    entityType: params.entityType,
    entityId: params.entityId,
    billingInterval: params.billingInterval || "monthly",
    customAmountINR: params.customAmountINR,
    metadata: params.metadata,
  });

  if (!orderRes.success || !orderRes.data) {
    throw new Error(orderRes.message || "Failed to initialize payment order.");
  }

  const { transaction, orderId, keyId, amountPaise, currency, isSandbox } = orderRes.data;

  // Live or Test-mode Razorpay credentials configured on backend
  const shouldOpenLiveRazorpay =
    !isSandbox &&
    Boolean(keyId) &&
    !String(keyId).includes("placeholder") &&
    Number(amountPaise) > 0;

  let gatewayOrderId = orderId;
  let gatewayPaymentId = `pay_${Date.now()}_sim`;
  let gatewaySignature =
    "sig_test_sandbox_verified_signature_64chars_long_valid_hash_001";

  if (shouldOpenLiveRazorpay) {
    await loadRazorpayCheckoutScript();
    const rzpResult = await openRazorpayModal({
      keyId,
      amountPaise,
      currency: currency || "INR",
      orderId,
      name: params.title || "FranchiseBridge",
      description:
        params.description ||
        transaction?.metadata?.description ||
        "FranchiseBridge Platform Payment",
      prefill: params.prefill,
      notes: {
        transactionReference: transaction?.transactionReference,
        purpose: params.purpose,
      },
    });
    gatewayOrderId = rzpResult.razorpay_order_id;
    gatewayPaymentId = rzpResult.razorpay_payment_id;
    gatewaySignature = rzpResult.razorpay_signature;
  }

  const verifyRes = await api.post<any>("/payments/verify", {
    transactionReference: transaction.transactionReference,
    gatewayOrderId,
    gatewayPaymentId,
    gatewaySignature,
    billingDetails: params.prefill?.email
      ? {
          fullName: params.prefill.name || "FranchiseBridge Member",
          email: params.prefill.email,
          phone: params.prefill.contact,
        }
      : undefined,
  });

  if (!verifyRes.success) {
    throw new Error(verifyRes.message || "Payment verification failed.");
  }

  return {
    success: true,
    isSandbox: Boolean(isSandbox),
    transaction: verifyRes.data?.transaction || transaction,
    invoice: verifyRes.data?.invoice,
  };
}
