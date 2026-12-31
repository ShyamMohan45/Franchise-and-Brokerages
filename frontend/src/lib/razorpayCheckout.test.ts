import assert from 'node:assert/strict';
import { loadRazorpayCheckoutScript, executeRazorpayCheckout, formatRazorpayModeLabel } from './razorpay';
import { api } from './api';

async function run() {
  console.log('Running Phase D.7.4 Razorpay Checkout Frontend Tests...');

  // Minimal browser DOM & window shim
  const appended: any[] = [];
  const listeners = new Map<string, Map<string, Function[]>>();

  const makeEl = () => {
    const el: any = {
      src: '',
      async: false,
      dataset: {},
      parentNode: {
        removeChild: (node: any) => {
          const idx = appended.indexOf(node);
          if (idx >= 0) appended.splice(idx, 1);
        },
      },
      addEventListener: (evt: string, fn: Function) => {
        if (!listeners.has(evt)) listeners.set(evt, new Map());
        const arr = listeners.get(evt)!.get(el.src) || [];
        arr.push(fn);
        listeners.get(evt)!.set(el.src, arr);
      },
      removeEventListener: (evt: string, fn: Function) => {
        const arr = listeners.get(evt)?.get(el.src) || [];
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
    };
    return el;
  };

  (globalThis as any).window = {};
  (globalThis as any).document = {
    querySelector: (sel: string) => appended.find((s) => sel.includes(s.src)) || null,
    createElement: () => makeEl(),
    body: {
      appendChild: (el: any) => {
        appended.push(el);
        return el;
      },
    },
  };

  // 1. Timeout when checkout.js stalls & removes broken script tag
  await assert.rejects(
    () => loadRazorpayCheckoutScript(30),
    /timed out/i
  );
  assert.equal(appended.length, 0, 'Timed-out script tag should be removed for clean retry');
  console.log('  [PASS] 1. Script timeout rejects cleanly and cleans up stale script element');

  // 2. Script load failure rejects cleanly
  const failPromise = loadRazorpayCheckoutScript(200);
  const errFn = listeners.get('error')?.get('https://checkout.razorpay.com/v1/checkout.js')?.[0];
  assert.ok(errFn, 'Error listener registered');
  errFn();
  await assert.rejects(() => failPromise, /Unable to load Razorpay Checkout script/i);
  console.log('  [PASS] 2. Script error rejects cleanly');

  // 3. Successful SDK load + synchronous rzp.open() exception never leaves promise hanging
  const origPost = api.post.bind(api);
  let orderCalls = 0;
  let failCalls = 0;
  (api as any).post = async (endpoint: string) => {
    if (endpoint === '/payments/order') {
      orderCalls++;
      return {
        success: true,
        data: {
          orderId: 'order_test_front_001',
          keyId: 'rzp_test_real_key',
          amountPaise: 1770000,
          currency: 'INR',
          isSandbox: false,
          transaction: { transactionReference: 'TX-FRONT-1' },
        },
      };
    }
    if (endpoint.endsWith('/fail')) {
      failCalls++;
      return { success: true };
    }
    return { success: true };
  };

  (globalThis as any).window.Razorpay = class {
    open() {
      throw new Error('Blocked popup frame');
    }
  };

  await assert.rejects(
    () =>
      executeRazorpayCheckout({
        purpose: 'commission',
        entityType: 'CommissionAgreement',
        entityId: 'ag1',
        customAmountINR: 17700,
      }),
    /Blocked popup frame/
  );
  assert.equal(orderCalls, 1);
  assert.equal(failCalls, 1);
  console.log('  [PASS] 3. Synchronous rzp.open() throw rejects cleanly and reports /fail');

  // 4. Duplicate simultaneous clicks share in-flight lock (only 1 /payments/order call) + ondismiss settles cleanly
  orderCalls = 0;
  let cancelCalls = 0;
  (api as any).post = async (endpoint: string) => {
    if (endpoint === '/payments/order') {
      orderCalls++;
      await new Promise((r) => setTimeout(r, 20));
      return {
        success: true,
        data: {
          orderId: 'order_test_front_002',
          keyId: 'rzp_test_real_key',
          amountPaise: 1770000,
          currency: 'INR',
          isSandbox: false,
          transaction: { transactionReference: 'TX-FRONT-2' },
        },
      };
    }
    if (endpoint.endsWith('/cancel')) {
      cancelCalls++;
      return { success: true };
    }
    return { success: true };
  };

  (globalThis as any).window.Razorpay = class {
    private opts: any;
    constructor(opts: any) {
      this.opts = opts;
    }
    open() {
      setTimeout(() => this.opts.modal.ondismiss(), 10);
    }
  };

  const [r1, r2] = await Promise.all([
    executeRazorpayCheckout({ purpose: 'commission', entityType: 'CommissionAgreement', entityId: 'ag1', customAmountINR: 17700 }),
    executeRazorpayCheckout({ purpose: 'commission', entityType: 'CommissionAgreement', entityId: 'ag1', customAmountINR: 17700 }),
  ]);
  assert.equal(orderCalls, 1, 'Duplicate simultaneous click must not create duplicate orders');
  assert.equal(r1.cancelled, true);
  assert.equal(r2.cancelled, true);
  assert.equal(cancelCalls, 1);
  console.log('  [PASS] 4. Duplicate click lock and modal cancellation settle cleanly');

  // 5. Gateway mode label mapping
  assert.equal(formatRazorpayModeLabel({ isSandbox: true }), 'Sandbox');
  assert.equal(formatRazorpayModeLabel({ isSandbox: false, metadata: { razorpayMode: 'test' } }), 'Razorpay Test');
  assert.equal(formatRazorpayModeLabel({ isSandbox: false, metadata: { razorpayMode: 'live' } }), 'Razorpay Live');
  assert.equal(formatRazorpayModeLabel({ isSandbox: false, metadata: {} }), 'Unknown');
  console.log('  [PASS] 5. Gateway mode labels map Sandbox / Razorpay Test / Razorpay Live / Unknown accurately');

  (api as any).post = origPost;
  console.log('All Phase D.7.4 Razorpay checkout tests passed.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
