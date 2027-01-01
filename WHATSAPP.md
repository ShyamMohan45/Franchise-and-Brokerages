# Dealbranzo WhatsApp alerts

WhatsApp is off by default. No production customer send is required to run the tests. Email, push and in-app settings are unchanged.

## Meta setup

Use a WhatsApp Business Platform app, with a test sender and one approved test recipient for staging. Keep secrets in the backend service environment. Do not expose them to Next.js, screenshots, logs or source control.

| Backend variable | Value |
| --- | --- |
| WHATSAPP_MODE | Leave unset to disable. Use test in staging and live only on an explicitly approved production service. |
| WHATSAPP_PHONE_NUMBER_ID | Meta sender phone number ID, digits only |
| WHATSAPP_DISPLAY_NUMBER | Same sender's actual phone number including country code, digits only |
| WHATSAPP_GRAPH_VERSION | Supported Graph version for your app, formatted vNN.0 |
| WHATSAPP_ACCESS_TOKEN | Server-only Meta token with WhatsApp messaging permission |
| WHATSAPP_APP_SECRET | Meta app secret for validating signed POST events |
| WHATSAPP_VERIFY_TOKEN | Independent random secret of at least 20 characters for callback verification |
| WHATSAPP_TEMPLATE | Name of the approved one-parameter utility template |
| WHATSAPP_TEMPLATE_LANG | Approved English locale, en_US by default |
| WHATSAPP_TEST_RECIPIENT | Required in test mode. One verified number with country code, digits only |

Use APP_ENV=staging for the Render preview backend. Live mode also requires NODE_ENV=production and APP_ENV=production. The worker starts on service boot. Do not set live mode for staging.

Submit this proposed utility template to Meta for review, with a single body parameter and no dynamic header or buttons.

> Dealbranzo account update — {{1}}. Open https://www.dealbranzo.cv/notifications to review the details securely. Reply STOP to turn off WhatsApp alerts.

Example variable value — meeting invite. For staging use a dedicated test template without any production URL. Configure the staging callback at https://franchisebridge-staging-api.onrender.com/api/v1/notifications/whatsapp/webhook with the same verification token. Subscribe the app to the WhatsApp Business Account messages field including delivery statuses. Keep staging and production senders, tokens and subscriptions separate. Check that reverse proxies redact verification query strings.

## Acceptance test

1. Log in with a verified test account. Set the registered mobile number to the allowed test recipient. Use the country code. Ten-digit Indian mobile numbers starting with 6 through 9 default to +91.
2. On /notifications consent, click Connect WhatsApp, then open WhatsApp and send the prefilled START message from the matching number within ten minutes. Refresh status. Verify Connected.
3. With explicit send approval, trigger one test meeting notification for that recipient. Compare the /notifications admin delivery list with Meta's status. Accepted only means the API acknowledged the request.
4. Reply STOP or turn off WhatsApp on the website. Verify no subsequent sends. If the sender changes or is retired, revoke consents before reassignment.

## Operating limits

The worker runs every 30 seconds while the server is awake. It scans the last hour of persisted eligible notifications. After downtime, older events are intentionally excluded. A sleeping free instance does not guarantee timely reminders. A category muted in notification preferences suppresses that alert. Workflows that suppress the underlying notification will not produce WhatsApp alerts. Registration before consent and agreement OTP delivery are excluded. The sender receives only the recipient number, a fixed event label and an opaque event reference. No notification body is forwarded.

Explicit throttling or transient rejection gets up to three attempts. Ambiguous sends are marked unknown for reconciliation, with no blind resend. Delivery history shows the latest 30 jobs to admins. The queue uses native MongoDB collections whatsappconsents and whatsappdeliveries keyed by user and source event IDs respectively. No manual migration is needed. Disabling the mode stops processing including webhook updates. Review outstanding opt-outs before resuming after an outage.

Run src/tests/whatsApp.test.ts with Vitest on an isolated local MongoDB test database. The test suite stubs the transport and signs synthetic webhooks locally.
