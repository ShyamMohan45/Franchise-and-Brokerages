import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import mongoose, { Types } from 'mongoose';
import { env } from '../config/env';
import { Invoice, IInvoice, InvoiceStatus } from '../models/Invoice';
import { PlatformSettings } from '../models/PlatformSettings';
import { CommissionAgreement } from '../models/CommissionAgreement';
import { CommissionPayment } from '../models/CommissionPayment';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { User } from '../models/User';
import { AuditLog } from '../models/AuditLog';
import { NotificationService } from './notificationService';
import { EmailService } from './emailService';
import { getStorageService } from './storageService';
import { getNextSequence } from '../models/Counter';
import {
  fromPaise,
  recalculateAgreementLedger,
  roundHalfUp,
  toPaise,
} from './commissionService';

function formatInrPlain(amount: number): string {
  return `INR ${Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export async function getConfiguredBillingDetails() {
  let settings: any = null;
  if (mongoose.connection.readyState === 1) {
    try {
      settings = await PlatformSettings.findOne().lean();
    } catch {
      settings = null;
    }
  }

  const bc = settings?.billingConfig || {};
  const gstin = (bc.gstin || env.BILLING_GSTIN || '').trim();
  const taxEnabled = bc.taxEnabled !== undefined ? Boolean(bc.taxEnabled) : true;
  const defaultGstRate =
    typeof settings?.defaultGstRate === 'number' && settings.defaultGstRate >= 0
      ? settings.defaultGstRate
      : 0.18;

  // Only replace the old demo placeholder when generating new test documents.
  const configuredSeller = bc.legalEntityName || env.BILLING_LEGAL_NAME;
  const legacyDemo = env.RAZORPAY_MODE === 'test' && !gstin &&
    configuredSeller === 'FranchiseBridge Advisory Desk' &&
    env.BILLING_LEGAL_NAME === 'Dealbranzo Advisory Desk';
  return {
    legalName: legacyDemo ? env.BILLING_LEGAL_NAME : configuredSeller,
    billingAddress: bc.billingAddress || env.BILLING_ADDRESS,
    state: bc.state || env.BILLING_STATE,
    gstin: gstin || undefined,
    invoicePrefix: bc.invoicePrefix || env.INVOICE_PREFIX || 'FB-INV',
    receiptPrefix: bc.receiptPrefix || env.RECEIPT_PREFIX || 'FB-RCP',
    taxEnabled,
    taxLabel: bc.taxLabel || 'GST',
    defaultGstRate,
    complianceNote: gstin
      ? 'System-generated commercial tax invoice.'
      : 'Seller tax registration (GSTIN) pending configuration. Review before statutory filing.',
  };
}

async function makeSequentialDocNumber(prefix: string): Promise<string> {
  const now = new Date();
  const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const fyCode = `FY${String(fyStart).slice(-2)}${String(fyStart + 1).slice(-2)}`;
  try {
    const seq = await getNextSequence(`doc_${prefix}_${fyCode}`);
    return `${prefix}-${fyCode}-${String(seq).padStart(4, '0')}`;
  } catch {
    const rand = Math.floor(1000 + Math.random() * 9000);
    return `${prefix}-${fyCode}-${rand}`;
  }
}

/**
 * Render an authentic A4 PDF invoice or receipt using pdf-lib.
 * Uses plain ASCII currency prefixes ("INR ...") to remain WinAnsi-safe.
 */
export async function renderFinancialPdfBuffer(params: {
  title: string;
  documentNumber: string;
  statusLabel: string;
  issuedDate: Date;
  dueDate?: Date;
  paidDate?: Date;
  seller: {
    legalName: string;
    billingAddress: string;
    state?: string;
    gstin?: string;
    complianceNote?: string;
  };
  buyer: {
    fullName: string;
    email: string;
    phone?: string;
    companyName?: string;
    billingAddress?: string;
    city?: string;
    state?: string;
    country?: string;
    gstin?: string;
  };
  references: Array<{ label: string; value: string }>;
  items: Array<{ description: string; quantity: number; unitPrice: number; amount: number }>;
  subtotal: number;
  taxLabel: string;
  taxRate: number;
  taxAmount: number;
  totalAmount: number;
  amountReceived: number;
  outstandingBalance: number;
  notes?: string;
}): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const toWinAnsiSafe = (input: unknown): string =>
    String(input ?? '')
      .replace(/₹/g, 'INR ')
      .replace(/[•–—]/g, '-')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
  const rawDrawText = page.drawText.bind(page);
  page.drawText = ((text: string, opts?: any) => rawDrawText(toWinAnsiSafe(text), opts)) as any;
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(0.08, 0.14, 0.23);
  const slate = rgb(0.39, 0.45, 0.55);
  const darkText = rgb(0.06, 0.09, 0.16);
  const blue = rgb(0.21, 0.39, 1.0);
  const borderGray = rgb(0.89, 0.91, 0.94);
  const bgSoft = rgb(0.97, 0.98, 0.99);

  // Header Banner
  page.drawRectangle({ x: 0, y: 740, width: 595.28, height: 101.89, color: navy });
  page.drawText('DEALBRANZO', {
    x: 42,
    y: 798,
    size: 18,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText('EXPANSION BROKERAGE & FINANCIAL LEDGER | www.dealbranzo.cv', {
    x: 42,
    y: 780,
    size: 8.5,
    font: fontBold,
    color: rgb(0.58, 0.72, 0.98),
  });

  if (!env.isProduction || env.RAZORPAY_MODE !== 'live') {
    page.drawRectangle({ x: 42, y: 746, width: 255, height: 18, color: rgb(0.96, 0.62, 0.04) });
    page.drawText('TEST / STAGING - SIMULATED DOCUMENT', {
      x: 48,
      y: 751,
      size: 9,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });
  }

  page.drawText(params.title.toUpperCase(), {
    x: 350,
    y: 798,
    size: 15,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(`No: ${params.documentNumber}`, {
    x: 350,
    y: 780,
    size: 10,
    font: fontRegular,
    color: rgb(0.9, 0.94, 0.98),
  });
  page.drawText(`Status: ${params.statusLabel.toUpperCase()}`, {
    x: 350,
    y: 763,
    size: 9.5,
    font: fontBold,
    color: rgb(0.45, 0.92, 0.72),
  });

  let y = 710;

  // Seller & Buyer Columns
  page.drawText('ISSUED BY (PROVIDER)', { x: 42, y, size: 8.5, font: fontBold, color: blue });
  page.drawText('BILLED TO (COUNTERPARTY)', { x: 320, y, size: 8.5, font: fontBold, color: blue });
  y -= 15;

  page.drawText(params.seller.legalName || 'Dealbranzo Advisory Desk', {
    x: 42,
    y,
    size: 10.5,
    font: fontBold,
    color: darkText,
  });
  page.drawText(params.buyer.companyName || params.buyer.fullName || 'Client Partner', {
    x: 320,
    y,
    size: 10.5,
    font: fontBold,
    color: darkText,
  });
  y -= 14;

  page.drawText(params.seller.billingAddress || 'Mumbai, India', {
    x: 42,
    y,
    size: 9,
    font: fontRegular,
    color: slate,
  });
  page.drawText(`${params.buyer.fullName} (${params.buyer.email})`, {
    x: 320,
    y,
    size: 9,
    font: fontRegular,
    color: slate,
  });
  y -= 13;

  page.drawText(
    params.seller.gstin ? `Tax ID / GSTIN: ${params.seller.gstin}` : 'Tax ID / GSTIN: Pending Configuration',
    { x: 42, y, size: 8.5, font: fontRegular, color: slate }
  );
  page.drawText(
    [params.buyer.city, params.buyer.state, params.buyer.country || 'India']
      .filter(Boolean)
      .join(', '),
    { x: 320, y, size: 8.5, font: fontRegular, color: slate }
  );
  y -= 13;

  if (params.buyer.gstin) {
    page.drawText(`Buyer GSTIN: ${params.buyer.gstin}`, {
      x: 320,
      y,
      size: 8.5,
      font: fontRegular,
      color: slate,
    });
  }

  y -= 24;

  // References Metadata Box
  const metaRows = [
    { label: 'Issued Date', value: new Date(params.issuedDate).toISOString().split('T')[0] },
    ...(params.dueDate
      ? [{ label: 'Due Date', value: new Date(params.dueDate).toISOString().split('T')[0] }]
      : []),
    ...(params.paidDate
      ? [{ label: 'Paid Date', value: new Date(params.paidDate).toISOString().split('T')[0] }]
      : []),
    ...params.references,
  ].slice(0, 6);

  const boxHeight = Math.ceil(metaRows.length / 2) * 20 + 18;
  page.drawRectangle({
    x: 42,
    y: y - boxHeight,
    width: 511,
    height: boxHeight,
    color: bgSoft,
    borderColor: borderGray,
    borderWidth: 1,
  });

  metaRows.forEach((m, idx) => {
    const colX = idx % 2 === 0 ? 54 : 310;
    const rowY = y - 16 - Math.floor(idx / 2) * 18;
    page.drawText(`${m.label}:`, { x: colX, y: rowY, size: 8.5, font: fontBold, color: slate });
    page.drawText(String(m.value || 'N/A').slice(0, 38), {
      x: colX + 95,
      y: rowY,
      size: 8.5,
      font: fontRegular,
      color: darkText,
    });
  });

  y -= boxHeight + 24;

  // Line Items Header
  page.drawRectangle({ x: 42, y: y - 22, width: 511, height: 22, color: navy });
  page.drawText('DESCRIPTION OF SERVICES', { x: 52, y: y - 15, size: 8.5, font: fontBold, color: rgb(1, 1, 1) });
  page.drawText('QTY', { x: 350, y: y - 15, size: 8.5, font: fontBold, color: rgb(1, 1, 1) });
  page.drawText('UNIT PRICE', { x: 395, y: y - 15, size: 8.5, font: fontBold, color: rgb(1, 1, 1) });
  page.drawText('AMOUNT', { x: 478, y: y - 15, size: 8.5, font: fontBold, color: rgb(1, 1, 1) });
  y -= 24;

  for (const item of params.items) {
    page.drawRectangle({
      x: 42,
      y: y - 26,
      width: 511,
      height: 26,
      borderColor: borderGray,
      borderWidth: 0.5,
    });
    page.drawText(String(item.description).slice(0, 52), {
      x: 52,
      y: y - 16,
      size: 9,
      font: fontRegular,
      color: darkText,
    });
    page.drawText(String(item.quantity), {
      x: 356,
      y: y - 16,
      size: 9,
      font: fontRegular,
      color: darkText,
    });
    page.drawText(formatInrPlain(item.unitPrice), {
      x: 395,
      y: y - 16,
      size: 8.5,
      font: fontRegular,
      color: darkText,
    });
    page.drawText(formatInrPlain(item.amount), {
      x: 474,
      y: y - 16,
      size: 8.5,
      font: fontBold,
      color: darkText,
    });
    y -= 26;
  }

  y -= 20;

  // Totals Summary Block
  const summaryRows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Taxable Subtotal', value: formatInrPlain(params.subtotal) },
    {
      label: `${params.taxLabel} (${(params.taxRate * 100).toFixed(1)}%)`,
      value: formatInrPlain(params.taxAmount),
    },
    { label: 'Total Payable', value: formatInrPlain(params.totalAmount), bold: true },
    { label: 'Amount Received', value: formatInrPlain(params.amountReceived) },
    { label: 'Outstanding Balance', value: formatInrPlain(params.outstandingBalance), bold: true },
  ];

  for (const row of summaryRows) {
    page.drawText(row.label, {
      x: 330,
      y,
      size: row.bold ? 10 : 9,
      font: row.bold ? fontBold : fontRegular,
      color: row.bold ? navy : slate,
    });
    page.drawText(row.value, {
      x: 462,
      y,
      size: row.bold ? 10 : 9,
      font: row.bold ? fontBold : fontRegular,
      color: darkText,
    });
    y -= 17;
  }

  // Footer Disclaimer
  const noteText = params.notes || params.seller.complianceNote || '';
  page.drawLine({
    start: { x: 42, y: 82 },
    end: { x: 553, y: 82 },
    thickness: 0.5,
    color: borderGray,
  });
  page.drawText(noteText.slice(0, 105), {
    x: 42,
    y: 64,
    size: 8,
    font: fontRegular,
    color: slate,
  });
  page.drawText('Private financial record generated by Dealbranzo Platform.', {
    x: 42,
    y: 50,
    size: 8,
    font: fontRegular,
    color: slate,
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

export class InvoiceService {
  /**
   * Generate & persist PDF for an Invoice in private storage (S3 in production / local disk in dev/test).
   */
  public static async ensureInvoicePdf(invoiceId: Types.ObjectId | string): Promise<{
    buffer: Buffer;
    filename: string;
    invoice: IInvoice;
  }> {
    const invoice = await Invoice.findById(invoiceId)
      .populate('commissionAgreement', 'agreementNumber')
      .populate('deal', 'dealTitle');

    if (!invoice) {
      throw new Error('Invoice record not found.');
    }

    const sellerCfg = await getConfiguredBillingDetails();
    const safeKey = `fb_invoice_${invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;

    const title =
      invoice.invoiceType === 'credit_note'
        ? 'Credit Note'
        : invoice.invoiceType === 'receipt'
        ? 'Payment Receipt'
        : 'Commercial Invoice';

    const buffer = await renderFinancialPdfBuffer({
      title,
      documentNumber: invoice.invoiceNumber,
      statusLabel: invoice.status,
      issuedDate: invoice.issuedDate,
      dueDate: invoice.dueDate,
      paidDate: invoice.paidDate,
      seller: {
        legalName: invoice.sellerDetails?.legalName || sellerCfg.legalName,
        billingAddress: invoice.sellerDetails?.billingAddress || sellerCfg.billingAddress,
        state: invoice.sellerDetails?.state || sellerCfg.state,
        gstin: invoice.sellerDetails?.gstin || sellerCfg.gstin,
        complianceNote: invoice.sellerDetails?.complianceNote || sellerCfg.complianceNote,
      },
      buyer: invoice.billingDetails,
      references: [
        ...(invoice.commissionAgreement
          ? [
              {
                label: 'Agreement Ref',
                value: (invoice.commissionAgreement as any).agreementNumber || String(invoice.commissionAgreement),
              },
            ]
          : []),
        ...(invoice.deal
          ? [{ label: 'Deal Ref', value: (invoice.deal as any).dealTitle || String(invoice.deal) }]
          : []),
        ...(invoice.paymentReference ? [{ label: 'Payment Ref', value: invoice.paymentReference }] : []),
        ...(invoice.billingMilestoneTitle
          ? [{ label: 'Milestone', value: invoice.billingMilestoneTitle }]
          : []),
      ],
      items: invoice.items,
      subtotal: invoice.subtotal,
      taxLabel: invoice.sellerDetails?.taxLabel || sellerCfg.taxLabel,
      taxRate: invoice.gstRate,
      taxAmount: invoice.gstAmount,
      totalAmount: invoice.totalAmount,
      amountReceived: invoice.amountReceived ?? (invoice.status === 'paid' ? invoice.totalAmount : 0),
      outstandingBalance:
        invoice.outstandingBalance ??
        (invoice.status === 'paid' ? 0 : Math.max(0, invoice.totalAmount - (invoice.amountReceived || 0))),
      notes: invoice.notes || sellerCfg.complianceNote,
    });

    if (!invoice.storageKey || invoice.storageKey !== safeKey) {
      const storage = getStorageService();
      await storage.saveFile(safeKey, buffer, 'application/pdf');
      invoice.storageKey = safeKey;
      await invoice.save();
    } else {
      try {
        const storage = getStorageService();
        await storage.saveFile(safeKey, buffer, 'application/pdf');
      } catch {
        // Return buffer directly if object rewrite isn't needed
      }
    }

    return {
      buffer,
      filename: `${invoice.invoiceNumber}.pdf`,
      invoice,
    };
  }

  /**
   * Generate & persist a Payment Receipt PDF for either an online PaymentTransaction
   * or a verified offline CommissionPayment.
   */
  public static async generateReceiptPdf(params: {
    transactionId?: Types.ObjectId | string;
    commissionPaymentId?: Types.ObjectId | string;
  }): Promise<{ buffer: Buffer; filename: string; receiptNumber: string }> {
    const sellerCfg = await getConfiguredBillingDetails();

    if (params.transactionId) {
      const tx = await PaymentTransaction.findById(params.transactionId);
      if (!tx) throw new Error('Payment transaction not found.');
      if (!['captured', 'refunded', 'partially_refunded'].includes(tx.status)) {
        throw new Error('Payment receipt is only available after payment capture.');
      }

      const [user, linkedInvoice] = await Promise.all([
        User.findById(tx.user).lean(),
        tx.invoiceId ? Invoice.findById(tx.invoiceId) : Promise.resolve(null),
      ]);

      const receiptNumber =
        tx.receiptNumber ||
        linkedInvoice?.receiptNumber ||
        await makeSequentialDocNumber(sellerCfg.receiptPrefix);

      const safeKey = `fb_receipt_${receiptNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      const gstRate = linkedInvoice?.gstRate ?? (sellerCfg.taxEnabled ? sellerCfg.defaultGstRate : 0);
      const totalPaise = tx.amountPaise;
      const basePaise = roundHalfUp(totalPaise / (1 + gstRate));
      const gstPaise = Math.max(0, totalPaise - basePaise);

      const buffer = await renderFinancialPdfBuffer({
        title: 'Payment Receipt',
        documentNumber: receiptNumber,
        statusLabel: tx.status,
        issuedDate: tx.updatedAt || new Date(),
        paidDate: tx.createdAt,
        seller: sellerCfg,
        buyer: linkedInvoice?.billingDetails || {
          fullName: user?.fullName || 'Dealbranzo Partner',
          email: user?.email || 'billing@franchisebridge.com',
          phone: user?.phone || '',
          country: 'India',
        },
        references: [
          { label: 'Transaction Ref', value: tx.transactionReference },
          { label: 'Gateway Order ID', value: tx.gatewayOrderId || 'N/A' },
          { label: 'Gateway Payment ID', value: tx.gatewayPaymentId || 'N/A' },
          { label: 'Payment Method', value: tx.paymentMethod || 'Razorpay Test Checkout' },
          ...(linkedInvoice ? [{ label: 'Invoice Ref', value: linkedInvoice.invoiceNumber }] : []),
        ],
        items: [
          {
            description:
              (tx.metadata?.description as string) || `Dealbranzo Settlement (${tx.purpose})`,
            quantity: 1,
            unitPrice: fromPaise(basePaise),
            amount: fromPaise(basePaise),
          },
        ],
        subtotal: fromPaise(basePaise),
        taxLabel: sellerCfg.taxLabel,
        taxRate: gstRate,
        taxAmount: fromPaise(gstPaise),
        totalAmount: fromPaise(totalPaise),
        amountReceived: fromPaise(totalPaise),
        outstandingBalance: 0,
        notes: sellerCfg.complianceNote,
      });

      const storage = getStorageService();
      await storage.saveFile(safeKey, buffer, 'application/pdf');

      tx.receiptNumber = receiptNumber;
      tx.receiptStorageKey = safeKey;
      await tx.save();

      if (linkedInvoice) {
        linkedInvoice.receiptNumber = receiptNumber;
        linkedInvoice.receiptStorageKey = safeKey;
        await linkedInvoice.save();
      }

      return { buffer, filename: `${receiptNumber}.pdf`, receiptNumber };
    }

    if (params.commissionPaymentId) {
      const pay = await CommissionPayment.findById(params.commissionPaymentId);
      if (!pay) throw new Error('Commission payment not found.');
      if (!['VERIFIED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'REVERSED'].includes(pay.status)) {
        throw new Error('Payment receipt is only available after payment verification.');
      }

      const ag = await CommissionAgreement.findById(pay.agreement)
        .populate('deal', 'dealTitle')
        .populate('brand', 'fullName email phone')
        .populate('investor', 'fullName email phone');
      if (!ag) throw new Error('Linked commission agreement not found.');

      const payerUser: any = ag.payer === 'investor' ? ag.investor : ag.brand;
      const receiptNumber = await makeSequentialDocNumber(sellerCfg.receiptPrefix);
      const safeKey = `fb_receipt_${pay.paymentReference.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      const buffer = await renderFinancialPdfBuffer({
        title: 'Commission Payment Receipt',
        documentNumber: receiptNumber,
        statusLabel: pay.status,
        issuedDate: pay.verifiedAt || pay.paymentDate || new Date(),
        paidDate: pay.paymentDate,
        seller: sellerCfg,
        buyer: {
          fullName: payerUser?.fullName || pay.payerName,
          email: payerUser?.email || 'billing@franchisebridge.com',
          phone: payerUser?.phone || '',
          country: 'India',
        },
        references: [
          { label: 'UTR / Reference', value: pay.paymentReference },
          { label: 'Agreement No', value: ag.agreementNumber },
          { label: 'Deal', value: (ag.deal as any)?.dealTitle || String(ag.deal) },
          { label: 'Method', value: pay.paymentMethod },
        ],
        items: [
          {
            description: pay.milestoneTitle
              ? `Commission Settlement - ${pay.milestoneTitle}`
              : `Brokerage Commission Settlement (${ag.agreementNumber})`,
            quantity: 1,
            unitPrice: pay.amount,
            amount: pay.amount,
          },
        ],
        subtotal: pay.amount,
        taxLabel: sellerCfg.taxLabel,
        taxRate: 0,
        taxAmount: 0,
        totalAmount: pay.amount,
        amountReceived: Math.max(0, pay.amount - (pay.refundedAmount || 0)),
        outstandingBalance: ag.pendingCommission || 0,
        notes: sellerCfg.complianceNote,
      });

      const storage = getStorageService();
      await storage.saveFile(safeKey, buffer, 'application/pdf');
      return { buffer, filename: `${receiptNumber}.pdf`, receiptNumber };
    }

    throw new Error('transactionId or commissionPaymentId is required.');
  }

  /**
   * Issue a Commercial Invoice for a Commission Agreement (Draft or Issued, full or milestone amount).
   */
  public static async issueCommissionInvoice(params: {
    agreementId: Types.ObjectId | string;
    actorId: Types.ObjectId | string;
    actorRole: string;
    actorEmail: string;
    milestoneTitle?: string;
    amountINR?: number;
    dueDate?: Date;
    status?: 'draft' | 'issued';
    taxInclusive?: boolean;
    gstRateOverride?: number;
    notes?: string;
  }): Promise<IInvoice> {
    const agreement = await CommissionAgreement.findById(params.agreementId)
      .populate('deal', 'dealTitle')
      .populate('brand', 'fullName email phone')
      .populate('investor', 'fullName email phone');

    if (!agreement) {
      throw new Error('Commission agreement not found.');
    }
    if (['CANCELLED', 'TERMINATED'].includes(agreement.status)) {
      throw new Error('Cannot issue invoices on a cancelled commission agreement.');
    }

    const sellerCfg = await getConfiguredBillingDetails();
    const payerUser: any = agreement.payer === 'investor' ? agreement.investor : agreement.brand;
    const payerUserId = payerUser?._id || agreement.brand;

    let baseInr = params.amountINR;
    if (!baseInr && params.milestoneTitle && Array.isArray(agreement.milestones)) {
      const ms = agreement.milestones.find((m) => m.title === params.milestoneTitle);
      if (!ms) throw new Error(`Milestone '${params.milestoneTitle}' not found on agreement.`);
      baseInr = Math.max(0, (ms.amount || 0) - (ms.paidAmount || 0));
    }
    if (!baseInr) {
      baseInr = agreement.pendingCommission > 0 ? agreement.pendingCommission : agreement.expectedCommission;
    }
    if (!baseInr || baseInr <= 0) {
      throw new Error('Invoice amount must be greater than ₹0.');
    }

    const gstRate =
      typeof params.gstRateOverride === 'number' && params.gstRateOverride >= 0
        ? params.gstRateOverride
        : sellerCfg.taxEnabled
        ? sellerCfg.defaultGstRate
        : 0;

    let subtotalPaise: number;
    let gstAmountPaise: number;
    let totalAmountPaise: number;

    if (params.taxInclusive) {
      totalAmountPaise = toPaise(baseInr);
      subtotalPaise = roundHalfUp(totalAmountPaise / (1 + gstRate));
      gstAmountPaise = Math.max(0, totalAmountPaise - subtotalPaise);
    } else {
      subtotalPaise = toPaise(baseInr);
      gstAmountPaise = roundHalfUp(subtotalPaise * gstRate);
      totalAmountPaise = subtotalPaise + gstAmountPaise;
    }

    const expectedPaise =
      agreement.expectedCommissionPaise && agreement.expectedCommissionPaise > 0
        ? agreement.expectedCommissionPaise
        : toPaise(agreement.expectedCommission || 0);
    const receivedPaise = agreement.receivedRevenuePaise || toPaise(agreement.receivedRevenue || 0);
    const remainingPrincipalPaise = Math.max(0, expectedPaise - receivedPaise);

    const openCommissionInvoices = await Invoice.find({
      commissionAgreement: agreement._id,
      invoiceType: 'tax_invoice',
      status: { $in: ['draft', 'issued', 'partially_paid', 'overdue'] },
      outstandingBalancePaise: { $gt: 0 },
    })
      .select('invoiceNumber subtotalPaise outstandingBalancePaise billingMilestoneTitle')
      .lean();

    const milestoneKey = (params.milestoneTitle || 'FULL').trim();
    const overlappingSlot = openCommissionInvoices.find(
      (inv: any) =>
        (inv.billingMilestoneTitle || 'FULL').trim() === milestoneKey ||
        !params.milestoneTitle ||
        !inv.billingMilestoneTitle
    );
    if (overlappingSlot) {
      const err: any = new Error(
        `An open invoice (${overlappingSlot.invoiceNumber}) already exists for this commission agreement. Settle or cancel it before issuing another.`
      );
      err.statusCode = 409;
      err.code = 'OPEN_INVOICE_ALREADY_EXISTS';
      throw err;
    }

    const openPrincipalSumPaise = openCommissionInvoices.reduce(
      (sum: number, inv: any) => sum + Number(inv.subtotalPaise || 0),
      0
    );
    if (openPrincipalSumPaise + subtotalPaise > remainingPrincipalPaise) {
      const err: any = new Error(
        'Requested invoice principal exceeds remaining un-invoiced commission balance.'
      );
      err.statusCode = 409;
      err.code = 'INVOICE_AMOUNT_EXCEEDS_REMAINING';
      throw err;
    }

    const invoiceNumber = await makeSequentialDocNumber(sellerCfg.invoicePrefix);
    const dueDate = params.dueDate || agreement.dueDate || new Date(Date.now() + 14 * 86400000);
    const status: InvoiceStatus = params.status || 'issued';
    const openCommissionSlot = `${agreement._id.toString()}:${milestoneKey}`;

    let invoice: IInvoice;
    try {
      invoice = await Invoice.create({
        invoiceNumber,
        invoiceType: 'tax_invoice',
        user: payerUserId,
        commissionAgreement: agreement._id,
        deal: (agreement.deal as any)?._id || agreement.deal,
        openCommissionSlot,
        billingDetails: {
          fullName: payerUser?.fullName || 'Franchise Partner',
          email: payerUser?.email || 'billing@franchisebridge.com',
          phone: payerUser?.phone || '',
          country: 'India',
        },
        sellerDetails: {
          legalName: sellerCfg.legalName,
          billingAddress: sellerCfg.billingAddress,
          state: sellerCfg.state,
          gstin: sellerCfg.gstin,
          taxLabel: sellerCfg.taxLabel,
          complianceNote: sellerCfg.complianceNote,
        },
        items: [
          {
            description: params.milestoneTitle
              ? `Brokerage Commission (${agreement.agreementNumber}) - ${params.milestoneTitle}`
              : `Brokerage Commission Invoice (${agreement.agreementNumber})`,
            quantity: 1,
            unitPrice: fromPaise(subtotalPaise),
            unitPricePaise: subtotalPaise,
            amount: fromPaise(subtotalPaise),
            amountPaise: subtotalPaise,
          },
        ],
        subtotal: fromPaise(subtotalPaise),
        subtotalPaise,
        gstRate,
        gstAmount: fromPaise(gstAmountPaise),
        gstAmountPaise,
        totalAmount: fromPaise(totalAmountPaise),
        totalAmountPaise,
        amountReceived: 0,
        amountReceivedPaise: 0,
        outstandingBalance: fromPaise(totalAmountPaise),
        outstandingBalancePaise: totalAmountPaise,
        billingMilestoneTitle: params.milestoneTitle,
        currency: agreement.currency || 'INR',
        status,
        issuedDate: new Date(),
        dueDate,
        notes: params.notes || sellerCfg.complianceNote,
      });
    } catch (createErr: any) {
      if (createErr?.code === 11000) {
        const dupErr: any = new Error(
          'An open invoice is already being issued or exists for this commission agreement.'
        );
        dupErr.statusCode = 409;
        dupErr.code = 'OPEN_INVOICE_ALREADY_EXISTS';
        throw dupErr;
      }
      throw createErr;
    }

    const ensuredPdf = await this.ensureInvoicePdf(invoice._id);
    invoice.storageKey = ensuredPdf.invoice.storageKey;
    await recalculateAgreementLedger(agreement._id);

    await AuditLog.create({
      actor: params.actorId,
      actorRole: params.actorRole,
      actorEmail: params.actorEmail,
      action: 'COMMISSION_INVOICE_ISSUED',
      entityType: 'Invoice',
      entityId: invoice._id.toString(),
      details: {
        invoiceNumber,
        agreementId: agreement._id.toString(),
        agreementNumber: agreement.agreementNumber,
        totalAmount: invoice.totalAmount,
        status,
      },
    });

    if (status === 'issued' && payerUserId) {
      await NotificationService.createNotification({
        recipient: payerUserId,
        type: 'invoice_issued',
        title: `New Commission Invoice ${invoiceNumber}`,
        message: `Invoice ${invoiceNumber} for ₹${invoice.totalAmount.toLocaleString('en-IN')} (${agreement.agreementNumber}) is due by ${dueDate.toISOString().split('T')[0]}.`,
        actionUrl: '/payments',
      });

      if (payerUser?.email) {
        await EmailService.sendFinancialEventEmail({
          to: payerUser.email,
          subject: `Dealbranzo Invoice Issued: ${invoiceNumber}`,
          headline: `Invoice ${invoiceNumber} Issued`,
          summary: `A brokerage commission invoice has been issued for agreement ${agreement.agreementNumber}.`,
          details: [
            { label: 'Invoice Number', value: invoiceNumber },
            { label: 'Amount Payable', value: `INR ${invoice.totalAmount.toLocaleString('en-IN')}` },
            { label: 'Due Date', value: dueDate.toISOString().split('T')[0] },
          ],
          ctaUrl: `${env.CLIENT_URL}/payments`,
          ctaLabel: 'View & Pay Invoice',
        });
      }
    }

    return invoice;
  }

  /**
   * Create a linked Credit Note when a refund is processed against an existing invoice.
   */
  public static async createCreditNoteForRefund(params: {
    originalInvoiceId: Types.ObjectId | string;
    refundAmountINR: number;
    reason: string;
    actorId?: Types.ObjectId | string;
  }): Promise<IInvoice | null> {
    const orig = await Invoice.findById(params.originalInvoiceId);
    if (!orig) return null;

    const sellerCfg = await getConfiguredBillingDetails();
    const priorCreditNotes = await Invoice.find({
      parentInvoiceId: orig._id,
      invoiceType: 'credit_note',
    })
      .select('totalAmountPaise totalAmount')
      .lean();
    const priorCreditedPaise = priorCreditNotes.reduce(
      (sum, c) => sum + (c.totalAmountPaise || toPaise(c.totalAmount)),
      0
    );
    const origTotalPaise = orig.totalAmountPaise || toPaise(orig.totalAmount);
    const maxRemainingCreditPaise = Math.max(0, origTotalPaise - priorCreditedPaise);
    const creditTotalPaise = Math.min(maxRemainingCreditPaise, toPaise(params.refundAmountINR));
    if (creditTotalPaise <= 0) {
      return null;
    }
    const gstRate = orig.gstRate || 0;
    const subtotalPaise = roundHalfUp(creditTotalPaise / (1 + gstRate));
    const gstPaise = Math.max(0, creditTotalPaise - subtotalPaise);

    const cn = await Invoice.create({
      invoiceNumber: await makeSequentialDocNumber('CN'),
      invoiceType: 'credit_note',
      user: orig.user,
      transaction: orig.transaction,
      subscription: orig.subscription,
      commissionAgreement: orig.commissionAgreement,
      deal: orig.deal,
      parentInvoiceId: orig._id,
      billingDetails: orig.billingDetails,
      sellerDetails: orig.sellerDetails || sellerCfg,
      items: [
        {
          description: `Credit Note against ${orig.invoiceNumber}: ${params.reason}`,
          quantity: 1,
          unitPrice: fromPaise(subtotalPaise),
          unitPricePaise: subtotalPaise,
          amount: fromPaise(subtotalPaise),
          amountPaise: subtotalPaise,
        },
      ],
      subtotal: fromPaise(subtotalPaise),
      subtotalPaise,
      gstRate,
      gstAmount: fromPaise(gstPaise),
      gstAmountPaise: gstPaise,
      totalAmount: fromPaise(creditTotalPaise),
      totalAmountPaise: creditTotalPaise,
      amountReceived: 0,
      amountReceivedPaise: 0,
      outstandingBalance: 0,
      outstandingBalancePaise: 0,
      currency: orig.currency || 'INR',
      status: 'credit_note',
      issuedDate: new Date(),
      notes: `Credit note issued for refund: ${params.reason}`,
    });

    await this.ensureInvoicePdf(cn._id);
    return cn;
  }

  /**
   * Scan open invoices for upcoming (<=72h) and overdue deadlines,
   * updating overdue status and dispatching non-duplicate reminders.
   */
  public static async checkAndNotifyDueInvoices(): Promise<{
    upcomingRemindersSent: number;
    overdueMarked: number;
    overdueRemindersSent: number;
  }> {
    const now = new Date();
    const soonThreshold = new Date(now.getTime() + 72 * 60 * 60 * 1000);

    const openInvoices = await Invoice.find({
      invoiceType: 'tax_invoice',
      status: { $in: ['issued', 'partially_paid', 'overdue'] },
      outstandingBalancePaise: { $gt: 0 },
      dueDate: { $exists: true },
    }).populate('user', 'fullName email');

    let upcomingRemindersSent = 0;
    let overdueMarked = 0;
    let overdueRemindersSent = 0;

    for (const inv of openInvoices) {
      if (!inv.dueDate) continue;
      // Exclude invoices fully covered by credit notes
      const creditNotes = await Invoice.find({
        parentInvoiceId: inv._id,
        invoiceType: 'credit_note',
      })
        .select('totalAmountPaise totalAmount')
        .lean();
      const creditedPaise = creditNotes.reduce(
        (sum, cn) => sum + Number(cn.totalAmountPaise || toPaise(cn.totalAmount || 0)),
        0
      );
      if (creditedPaise >= Number(inv.totalAmountPaise || toPaise(inv.totalAmount || 0))) {
        continue;
      }

      const recipient: any = inv.user;
      const recipientId = recipient?._id || inv.user;
      const recipientEmail = recipient?.email || inv.billingDetails?.email;

      const leaseCutoff = new Date(now.getTime() - 5 * 60 * 1000);

      if (inv.dueDate < now) {
        if (inv.status !== 'overdue') {
          const marked = await Invoice.findOneAndUpdate(
            { _id: inv._id, status: { $in: ['issued', 'partially_paid'] } },
            { $set: { status: 'overdue' } }
          );
          if (marked) overdueMarked++;
        }
        if (!inv.overdueReminderSentAt) {
          const claimedOverdue = await Invoice.findOneAndUpdate(
            {
              _id: inv._id,
              overdueReminderSentAt: { $exists: false },
              $or: [
                { overdueReminderClaimedAt: { $exists: false } },
                { overdueReminderClaimedAt: { $lte: leaseCutoff } },
              ],
            },
            { $set: { overdueReminderClaimedAt: now, status: 'overdue' } },
            { new: true }
          );
          if (!claimedOverdue) continue;

          try {
            let inAppDone = Boolean(claimedOverdue.overdueReminderInAppSentAt);
            let emailDone = !recipientEmail || Boolean(claimedOverdue.overdueReminderEmailSentAt);

            if (!inAppDone) {
              try {
                await NotificationService.createNotification({
                  recipient: recipientId,
                  type: 'payment_overdue',
                  title: `Overdue Invoice: ${inv.invoiceNumber}`,
                  message: `Invoice ${inv.invoiceNumber} (Balance INR ${(inv.outstandingBalance || inv.totalAmount).toLocaleString('en-IN')}) was due on ${inv.dueDate.toISOString().split('T')[0]}. Please settle immediately.`,
                  actionUrl: '/payments',
                });
                inAppDone = true;
                await Invoice.updateOne(
                  { _id: inv._id },
                  { $set: { overdueReminderInAppSentAt: new Date() } }
                );
              } catch {
                // Retryable on next sweep
              }
            }

            if (!emailDone && recipientEmail) {
              try {
                const emailOk = await EmailService.sendFinancialEventEmail({
                  to: recipientEmail,
                  subject: `OVERDUE Notice: Invoice ${inv.invoiceNumber}`,
                  headline: `Payment Overdue for ${inv.invoiceNumber}`,
                  summary: 'Your commercial invoice has passed its scheduled due date.',
                  details: [
                    { label: 'Invoice Number', value: inv.invoiceNumber },
                    {
                      label: 'Outstanding Balance',
                      value: `INR ${(inv.outstandingBalance || inv.totalAmount).toLocaleString('en-IN')}`,
                    },
                    { label: 'Original Due Date', value: inv.dueDate.toISOString().split('T')[0] },
                  ],
                  ctaUrl: `${env.CLIENT_URL}/payments`,
                  ctaLabel: 'Settle Overdue Invoice',
                });
                if (emailOk) {
                  emailDone = true;
                  await Invoice.updateOne(
                    { _id: inv._id },
                    { $set: { overdueReminderEmailSentAt: new Date() } }
                  );
                }
              } catch {
                // Retryable on next sweep
              }
            }

            if (inAppDone && emailDone) {
              await Invoice.updateOne(
                { _id: inv._id },
                { $set: { overdueReminderSentAt: new Date() }, $unset: { overdueReminderClaimedAt: '' } }
              );
              overdueRemindersSent++;
            } else {
              await Invoice.updateOne({ _id: inv._id }, { $unset: { overdueReminderClaimedAt: '' } });
            }
          } catch {
            await Invoice.updateOne({ _id: inv._id }, { $unset: { overdueReminderClaimedAt: '' } }).catch(() => null);
          }
        }
      } else if (inv.dueDate <= soonThreshold && !inv.dueReminderSentAt) {
        const claimedUpcoming = await Invoice.findOneAndUpdate(
          {
            _id: inv._id,
            dueReminderSentAt: { $exists: false },
            $or: [
              { dueReminderClaimedAt: { $exists: false } },
              { dueReminderClaimedAt: { $lte: leaseCutoff } },
            ],
          },
          { $set: { dueReminderClaimedAt: now } },
          { new: true }
        );
        if (!claimedUpcoming) continue;

        try {
          let inAppDone = Boolean(claimedUpcoming.dueReminderInAppSentAt);
          let emailDone = !recipientEmail || Boolean(claimedUpcoming.dueReminderEmailSentAt);

          if (!inAppDone) {
            try {
              await NotificationService.createNotification({
                recipient: recipientId,
                type: 'payment_due_upcoming',
                title: `Upcoming Payment Due: ${inv.invoiceNumber}`,
                message: `Invoice ${inv.invoiceNumber} (Balance INR ${(inv.outstandingBalance || inv.totalAmount).toLocaleString('en-IN')}) is due on ${inv.dueDate.toISOString().split('T')[0]}.`,
                actionUrl: '/payments',
              });
              inAppDone = true;
              await Invoice.updateOne(
                { _id: inv._id },
                { $set: { dueReminderInAppSentAt: new Date() } }
              );
            } catch {
              // Retryable on next sweep
            }
          }

          if (!emailDone && recipientEmail) {
            try {
              const emailOk = await EmailService.sendFinancialEventEmail({
                to: recipientEmail,
                subject: `Payment Reminder: Invoice ${inv.invoiceNumber} Due Soon`,
                headline: `Upcoming Invoice Due Date`,
                summary: `Friendly reminder that your Dealbranzo invoice is due within 72 hours.`,
                details: [
                  { label: 'Invoice Number', value: inv.invoiceNumber },
                  {
                    label: 'Amount Due',
                    value: `INR ${(inv.outstandingBalance || inv.totalAmount).toLocaleString('en-IN')}`,
                  },
                  { label: 'Due Date', value: inv.dueDate.toISOString().split('T')[0] },
                ],
                ctaUrl: `${env.CLIENT_URL}/payments`,
                ctaLabel: 'Pay Online Now',
              });
              if (emailOk) {
                emailDone = true;
                await Invoice.updateOne(
                  { _id: inv._id },
                  { $set: { dueReminderEmailSentAt: new Date() } }
                );
              }
            } catch {
              // Retryable on next sweep
            }
          }

          if (inAppDone && emailDone) {
            await Invoice.updateOne(
              { _id: inv._id },
              { $set: { dueReminderSentAt: new Date() }, $unset: { dueReminderClaimedAt: '' } }
            );
            upcomingRemindersSent++;
          } else {
            await Invoice.updateOne({ _id: inv._id }, { $unset: { dueReminderClaimedAt: '' } });
          }
        } catch {
          await Invoice.updateOne({ _id: inv._id }, { $unset: { dueReminderClaimedAt: '' } }).catch(() => null);
        }
      }
    }

    return { upcomingRemindersSent, overdueMarked, overdueRemindersSent };
  }
}
