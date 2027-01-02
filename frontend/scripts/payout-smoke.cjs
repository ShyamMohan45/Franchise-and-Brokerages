// Run from frontend with Playwright and esbuild on NODE_PATH.
// All traffic is intercepted locally. No database or payment provider is involved.
const { chromium } = require('playwright'),
  esbuild = require('esbuild'),
  assert = require('node:assert/strict');
(async () => {
  const build = await esbuild.build({
    stdin: {
      contents: `
import React from "react";import {createRoot} from "react-dom/client";
import {AdminBrokerPayoutsSection as Admin} from "./src/components/AdminBrokerPayoutsSection";
import {BrokerEarningsSection as Broker} from "./src/components/BrokerEarningsSection";
const feedback=f=>document.querySelector('output').textContent=f.text;
createRoot(document.querySelector('main')).render(location.hash==='#broker'?<Broker onFeedback={feedback}/>:<Admin isSuperAdmin brokers={[]} deals={[]} onFeedback={feedback}/>)
`,
      loader: 'tsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    define: { "process.env.NEXT_PUBLIC_REALTIME_ENABLED": "undefined" },
    write: false,
    plugins: [
      {
        name: 'test',
        setup(b) {
          b.onResolve({ filter: /^@\/lib\/api$/ }, () => ({ path: 'api', namespace: 'test' }));
          b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
            contents: `
export const API_HOST_URL = "http://localhost:5000", STAGING_API_CONFIG_ERROR = null;
let status="REQUESTED";
window.posts=[];
export const api={get:async path=>({success:true,data:path.endsWith("summary")?{wallet:{availableBalanceINR:4500}}:path.includes("payouts")?{payouts:[{_id:"a",broker:{fullName:"Demo Broker"},payoutNumber:"DEMO",requestedAmountINR:3000,status}]}:{policies:[],entries:[]}}),
post:async(path,body)=>{window.posts.push({path,body}); if(path.endsWith('approve'))status='APPROVED'; if(path.endsWith('settle'))status='SETTLED';return {success:true,message:"Done"}}}
`,
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
  });
  try {
    for (const width of [390, 1366]) {
      for (const role of ['broker', 'admin']) {
        const page = await browser.newPage({ viewport: { width, height: 890 } });
        page.setDefaultTimeout(4000);
        page.on('pageerror', (e) => console.error(e.message));
        page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('Verified demo') : d.accept()));
        await page.route('**/*', (r) =>
          r.fulfill({ contentType: 'text/html', body: '<main></main><output></output>' }),
        );
        await page.goto('https://localhost/#' + role);
        await page.addScriptTag({ content: build.outputFiles[0].text });
        const click = (name) => page.getByRole('button', { name, exact: true }).click();
        if (role === 'broker') {
          await click('Request Payout');
          const inputs = page.locator('form input[type=text]');
          await inputs.nth(0).fill('Dummy Broker');
          await inputs.last().fill('demo@local');
          await click('Submit Payout Request');
          const [request] = await page.evaluate(() => window.posts);
          assert.equal(request.body.amountINR, 4500);
          assert.ok(request.body.idempotencyKey);
        } else {
          await click('Save Policy Version');
          assert.equal(await page.evaluate(() => window.posts.length), 0);
          await page.locator('form input[type=number]').first().fill('30');
          await click('Save Policy Version');
          const policy = await page.evaluate(() => window.posts.shift());
          assert.equal(policy.body.percentageRate, 30);
          await click('Approve');
          await click('Record Settlement');
          await page.locator('form').last().locator('input').last().fill('TESTREF999');
          await click('Confirm Settlement');
          const [approve, settle] = await page.evaluate(() => window.posts);
          assert.equal(approve.body.notes, 'Verified demo');
          assert.equal(settle.body.verified, true);
          assert.equal(settle.body.settlementReference, 'TESTREF999');
        }
        console.log('PASS', width, role);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
