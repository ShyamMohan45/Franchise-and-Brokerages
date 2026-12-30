// End-to-end Playwright smoke suite covering all 5 roles across desktop (1440x900) and mobile (390x844)
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const http = require("node:http");

const PORT = 3099;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const ping = () => {
      http
        .get(url, (res) => {
          res.resume();
          resolve();
        })
        .on("error", () => {
          if (Date.now() - start > timeoutMs) {
            reject(new Error("Timed out waiting for Next.js server"));
          } else {
            setTimeout(ping, 400);
          }
        });
    };
    ping();
  });
}

(async () => {
  const nextBin = require.resolve("next/dist/bin/next");
  const server = spawn(process.execPath, [nextBin, "start", "-p", String(PORT)], {
    cwd: process.cwd(),
    stdio: "ignore",
  });

  let browser;
  try {
    await waitForServer(`${BASE_URL}/`);
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      headless: true,
    });

    const roles = [
      { role: "investor", route: "/dashboard/investor", fullName: "Test Investor" },
      { role: "business_owner", route: "/dashboard/business", fullName: "Test Franchisor" },
      { role: "broker", route: "/dashboard/brokerage", fullName: "Test Broker" },
      { role: "admin", route: "/dashboard/admin", fullName: "Test Admin" },
      { role: "super_admin", route: "/dashboard/admin", fullName: "Test Super Admin" },
    ];

    for (const vp of [
      { name: "desktop", width: 1440, height: 900 },
      { name: "mobile", width: 390, height: 844 },
    ]) {
      // 1. Public branding & auth routes
      {
        const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
        const pageErrors = [];
        page.on("pageerror", (e) => pageErrors.push(e.message));
        await page.route("**/api/**", (r) =>
          r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ success: false }) })
        );
        for (const pub of ["/", "/login", "/register", "/franchises"]) {
          await page.goto(`${BASE_URL}${pub}`, { waitUntil: "domcontentloaded" });
          const bodyText = await page.locator("body").innerText();
          assert.ok(bodyText.includes("Dealbranzo"), `Expected Dealbranzo branding on ${pub} (${vp.name})`);
        }
        assert.equal(pageErrors.length, 0, `Public page errors (${vp.name}): ${pageErrors.join("; ")}`);
        await page.close();
        console.log(`PASS ${vp.name} public+auth branding`);
      }

      // 2. All 5 authenticated roles
      for (const r of roles) {
        const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
        const pageErrors = [];
        page.on("pageerror", (e) => pageErrors.push(e.message));

        await page.route("**/api/**", async (route) => {
          const url = route.request().url();
          if (url.includes("/auth/me")) {
            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({
                success: true,
                data: {
                  _id: `user-${r.role}`,
                  fullName: r.fullName,
                  email: `${r.role}@dealbranzo.local`,
                  role: r.role,
                  emailVerified: true,
                  status: "active",
                },
              }),
            });
          }
          if (url.includes("/commissions/broker/earnings/summary")) {
            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({
                success: true,
                data: {
                  wallet: { totalEarnedINR: 4500, availableBalanceINR: 1500, settledPayoutINR: 3000 },
                  minWithdrawalINR: 500,
                  monthlyAnalytics: [],
                  dealBreakdown: [],
                },
              }),
            });
          }
          if (url.includes("/commissions/payouts")) {
            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ success: true, data: { payouts: [], pagination: { page: 1, totalPages: 1 } } }),
            });
          }
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              success: true,
              data: [],
              items: [],
              notifications: [],
              unreadCount: 0,
              agreements: [],
              invoices: [],
              transactions: [],
              deals: [],
              applications: [],
            }),
          });
        });

        await page.goto(`${BASE_URL}${r.route}`, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(800);
        const text = await page.locator("body").innerText();
        assert.ok(text.length > 50, `Empty render for ${r.role} (${vp.name})`);
        assert.equal(pageErrors.length, 0, `Page errors for ${r.role} (${vp.name}): ${pageErrors.join("; ")}`);
        await page.close();
        console.log(`PASS ${vp.name} role=${r.role}`);
      }
    }
  } finally {
    if (browser) await browser.close().catch(() => null);
    server.kill();
  }
})().catch((err) => {
  console.error("E2E_SMOKE_FAILED:", err);
  process.exit(1);
});
