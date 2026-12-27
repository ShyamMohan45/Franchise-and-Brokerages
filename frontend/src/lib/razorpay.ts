"use client";

import { api, API_V1_URL } from "@/lib/api";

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
  invoiceId?: string;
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
  failed?: boolean;
  isSandbox: boolean;
  transaction?: any;
  invoice?: any;
  message?: string;
}

export type RazorpayModeLabel = "Sandbox" | "Razorpay Test" | "Razorpay Live" | "Unknown";

export function formatRazorpayModeLabel(tx: any): RazorpayModeLabel {
  if (!tx) return "Unknown";
  if (tx.isSandbox === true) return "Sandbox";
  const mode = tx.metadata?.razorpayMode;
  if (mode === "test") return "Razorpay Test";
  if (mode === "live") return "Razorpay Live";
  return "Unknown";
}

const RAZORPAY_SCRIPT_SRC = "https://checkout.razorpay.com/v1/checkout.js";
const RAZORPAY_SCRIPT_TIMEOUT_MS = 15000;
let activeCheckoutPromise: Promise<WebCheckoutResponse> | null = null;

export function loadRazorpayCheckoutScript(
  timeoutMs: number = RAZORPAY_SCRIPT_TIMEOUT_MS
): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Razorpay Checkout requires a browser environment."));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = (scriptEl?: HTMLScriptElement | null, removeOnFailure = false) => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (scriptEl) {
        scriptEl.removeEventListener("load", onLoad);
        scriptEl.removeEventListener("error", onError);
        if (removeOnFailure && scriptEl.parentNode) {
          scriptEl.parentNode.removeChild(scriptEl);
        }
      }
    };

    const fail = (message: string, scriptEl?: HTMLScriptElement | null) => {
      if (settled) return;
      settled = true;
      cleanup(scriptEl, true);
      reject(new Error(message));
    };

    const onLoad = () => {
      if (settled) return;
      if (window.Razorpay) {
        settled = true;
        cleanup(targetScript, false);
        resolve();
      } else {
        fail("Razorpay SDK loaded without initializing window.Razorpay.", targetScript);
      }
    };

    const onError = () => {
      fail("Unable to load Razorpay Checkout script. Check your network or content blocker.", targetScript);
    };

    let targetScript = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_SCRIPT_SRC}"]`
    );

    // If an earlier script tag finished or stalled without initializing window.Razorpay, remove it and inject a fresh one.
    if (targetScript && targetScript.dataset.rzpFailed === "true") {
      targetScript.parentNode?.removeChild(targetScript);
      targetScript = null;
    }

    timer = setTimeout(() => {
      if (targetScript) {
        targetScript.dataset.rzpFailed = "true";
      }
      fail(
        "Razorpay Checkout SDK timed out. Please check your network or browser content blocker and try again.",
        targetScript
      );
    }, timeoutMs);

    if (targetScript) {
      targetScript.addEventListener("load", onLoad, { once: true });
      targetScript.addEventListener("error", onError, { once: true });
      // In case window.Razorpay initialized right before listeners attached
      if (window.Razorpay) {
        onLoad();
      }
      return;
    }

    targetScript = document.createElement("script");
    targetScript.src = RAZORPAY_SCRIPT_SRC;
    targetScript.async = true;
    targetScript.addEventListener("load", onLoad, { once: true });
    targetScript.addEventListener("error", onError, { once: true });
    document.body.appendChild(targetScript);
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
            settled = true;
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
          const err: any = new Error(
            resp?.error?.description || "Razorpay payment failed. Please try again."
          );
          err.isFailed = true;
          err.failureCode = resp?.error?.code || "GATEWAY_PAYMENT_FAILED";
          err.failureReason =
            resp?.error?.description || resp?.error?.reason || "Payment failed at gateway.";
          reject(err);
        }
      });
    }

    try {
      rzp.open();
    } catch (openErr: any) {
      if (!settled) {
        settled = true;
        reject(new Error(openErr?.message || "Unable to open Razorpay Checkout modal."));
      }
    }
  });
}

async function completeRazorpayOrderSession(
  orderData: {
    transaction: any;
    orderId: string;
    keyId: string;
    amountPaise: number;
    currency: string;
    isSandbox: boolean;
  },
  options: {
    purpose?: string;
    title?: string;
    description?: string;
    prefill?: { name?: string; email?: string; contact?: string };
  }
): Promise<WebCheckoutResponse> {
  const { transaction, orderId, keyId, amountPaise, currency, isSandbox } = orderData;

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
    try {
      await loadRazorpayCheckoutScript();
    } catch (sdkErr: any) {
      try {
        await api.post(`/payments/${encodeURIComponent(transaction.transactionReference)}/fail`, {
          failureCode: "SDK_LOAD_FAILED",
          failureReason: sdkErr?.message || "Failed to load Razorpay Checkout SDK.",
        });
      } catch {}
      throw sdkErr;
    }
    try {
      const rzpResult = await openRazorpayModal({
        keyId,
        amountPaise,
        currency: currency || "INR",
        orderId,
        name: options.title || "FranchiseBridge",
        description:
          options.description ||
          transaction?.metadata?.description ||
          "FranchiseBridge Platform Payment",
        prefill: options.prefill,
        notes: {
          transactionReference: transaction?.transactionReference,
          purpose: options.purpose || transaction?.purpose,
        },
      });
      gatewayOrderId = rzpResult.razorpay_order_id;
      gatewayPaymentId = rzpResult.razorpay_payment_id;
      gatewaySignature = rzpResult.razorpay_signature;
    } catch (err: any) {
      if (err?.isCancelled) {
        try {
          await api.post(`/payments/${encodeURIComponent(transaction.transactionReference)}/cancel`, {
            reason: "Checkout dismissed by user",
          });
        } catch {}
        return {
          success: false,
          cancelled: true,
          isSandbox: Boolean(isSandbox),
          transaction,
          message: "Payment checkout was cancelled.",
        };
      }
      try {
        await api.post(`/payments/${encodeURIComponent(transaction.transactionReference)}/fail`, {
          failureCode: err?.failureCode || "CHECKOUT_FAILED",
          failureReason: err?.failureReason || err?.message || "Payment failed during checkout.",
        });
      } catch {}
      throw err;
    }
  }

  const verifyRes = await api.post<any>("/payments/verify", {
    transactionReference: transaction.transactionReference,
    gatewayOrderId,
    gatewayPaymentId,
    gatewaySignature,
    billingDetails: options.prefill?.email
      ? {
          fullName: options.prefill.name || "FranchiseBridge Member",
          email: options.prefill.email,
          phone: options.prefill.contact,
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

export async function executeRazorpayCheckout(
  params: WebCheckoutParams
): Promise<WebCheckoutResponse> {
  if (activeCheckoutPromise) {
    return activeCheckoutPromise;
  }

  activeCheckoutPromise = (async () => {
    const orderRes = await api.post<any>("/payments/order", {
      purpose: params.purpose,
      planId: params.planId,
      packageId: params.packageId,
      entityType: params.entityType,
      entityId: params.entityId,
      invoiceId: params.invoiceId,
      billingInterval: params.billingInterval || "monthly",
      customAmountINR: params.customAmountINR,
      metadata: params.metadata,
    });

    if (!orderRes.success || !orderRes.data) {
      throw new Error(orderRes.message || "Failed to initialize payment order.");
    }

    return completeRazorpayOrderSession(orderRes.data, params);
  })().finally(() => {
    activeCheckoutPromise = null;
  });

  return activeCheckoutPromise;
}

export async function retryRazorpayTransaction(
  transactionReference: string,
  options?: {
    title?: string;
    description?: string;
    prefill?: { name?: string; email?: string; contact?: string };
  }
): Promise<WebCheckoutResponse> {
  const retryRes = await api.post<any>(
    `/payments/${encodeURIComponent(transactionReference)}/retry`,
    {}
  );
  if (!retryRes.success || !retryRes.data) {
    throw new Error(retryRes.message || "Failed to initialize payment retry.");
  }
  return completeRazorpayOrderSession(retryRes.data, options || {});
}

export async function downloadAuthorizedPdf(
  apiRelativePath: string,
  fallbackFilename: string
): Promise<void> {
  if (typeof window === "undefined") return;
  const cleanPath = apiRelativePath.startsWith("/") ? apiRelativePath : `/${apiRelativePath}`;
  const token = localStorage.getItem("fb_auth_token");
  const base = API_V1_URL.replace(/\/v1$/, "");
  const targetUrl = cleanPath.startsWith("/v1/")
    ? `${base}${cleanPath}`
    : `${API_V1_URL}${cleanPath}`;

  const res = await fetch(targetUrl, {
    method: "GET",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    credentials: "include",
  });

  if (!res.ok) {
    let msg = `Download failed (HTTP ${res.status})`;
    try {
      const json = await res.json();
      if (json?.message) msg = json.message;
    } catch {}
    throw new Error(msg);
  }

  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}
