# Dealbranzo web live updates

Staging base `09f7a96c9a7d2dbafd8651f6314844c92974ea5e`. Install with `npm ci` separately in backend and frontend. No data migration. New flags default off.

## Staging rollout

1. Use an isolated staging MongoDB replica set with database change stream access. Use a dedicated private Redis instance for staging, with TLS and noeviction for queues. Never use production test fixtures or expose the Redis URL to the browser.
2. On the staging backend set `APP_ENV=staging`, `REALTIME_ENABLED=true`, `LIVE_REDIS_ENABLED=true`, and secret `REDIS_URL` from the Redis provider. Set `STAGING_CLIENT_URL` to the exact frontend origin and include any other approved preview origins in `VERCEL_PREVIEW_ORIGINS`. Keep existing secrets and staging payment settings. Deploy the backend. The API host must accept WSS upgrades on /socket.io/.
3. In Vercel Preview only, set `NEXT_PUBLIC_APP_ENV=staging`, `NEXT_PUBLIC_REALTIME_ENABLED=true`, and `NEXT_PUBLIC_STAGING_API_HOST=https://franchisebridge-staging-api.onrender.com`. Rebuild. If a CSP is configured, allow the matching wss host in connect-src.
4. Keep reminder delivery off for initial checks. BullMQ meeting sweeps are opt-in with `REDIS_REMINDERS_ENABLED=true` and both existing flags `MEETING_REMINDERS_ENABLED=true` and `ENABLE_REMINDER_POLL=true`. Only enable with isolated recipients and approved delivery. The job contains no recipient data. Mongo leases still protect delivery when polling takes over.

## Verification

Use disposable local services only. The test suite can drop data. Run backend build and serial Vitest using a fresh local replica set. For the extra integration test, start a separate empty MongoDB replica set rs0 on port 27955 and Redis on port 16485. From backend in PowerShell run in a fresh terminal with no provider credentials.

```powershell
$env:NODE_ENV='test'
$env:LIVE_LOCAL_TEST='1'
$env:MONGODB_URI='mongodb://127.0.0.1:27955/dealbranzo_isolated_test?replicaSet=rs0'
$env:REDIS_URL='redis://127.0.0.1:16485'
npx vitest run src/tests/live.test.ts --no-file-parallelism --hookTimeout=30000
```

Run frontend typecheck, lint, build and both existing smoke scripts. On the deployed preview use two signed-in test accounts assigned to one synthetic room. Confirm the ticket succeeds and the WSS upgrade returns 101. Check typing, one copy of each message, a visible read receipt and private note isolation. Check notification refresh and assigned broker/admin dashboard updates. Disconnect the socket and confirm HTTP refresh and recovery. Never use real payments.

## Runtime and rollback

MongoDB remains authoritative. Each API process watches committed changes and tells authorized clients to fetch fresh data. Redis relays ephemeral activity and caches public pagination counts for up to 15 seconds. Read receipts are transient for the latest visible public message. If Redis fails, cross-process presence, typing and receipts may disappear. HTTP chat, saved messages and database-driven updates continue. Active chat polls every 15 seconds when disconnected and 45 seconds when connected. Dashboards periodically refresh while visible. Large deployments should measure change stream lag and membership query load.

To roll back, disable the frontend flag and rebuild. Set REALTIME_ENABLED, LIVE_REDIS_ENABLED and REDIS_REMINDERS_ENABLED to false and restart the backend. Restore previous reminder flags. No database rollback or Redis flush is needed.
