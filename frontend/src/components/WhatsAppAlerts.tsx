'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

type Status = {
  ready: boolean;
  enabled: boolean;
  pending: boolean;
  phone: string | null;
  verified: boolean;
};
type Event = { type: string; state: string; created: string; attempts: number };
const root = '/notifications/whatsapp';
const action = 'rounded-lg border px-3 py-2 font-semibold disabled:opacity-50';
export default function WhatsAppAlerts({ admin }: { admin: boolean }) {
  const [info, setInfo] = useState<Status>();
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<Event[]>();
  const [consent, setConsent] = useState(false);
  const refresh = useCallback(async () => {
    const { data } = await api.get<Status>(root);
    if (!data) throw Error();
    setInfo(data);
    if (!data.pending) {
      setLink('');
      setConsent(false);
    }
  }, []);
  useEffect(() => {
    void Promise.resolve()
      .then(refresh)
      .catch(() => setError('Could not load WhatsApp settings.'));
  }, [refresh]);
  async function update(task: 'connect' | 'disconnect' | 'refresh' | 'history') {
    setError('');
    setBusy(true);
    try {
      if (task === 'history') {
        const res = await api.get<Event[]>(root + '/deliveries');
        setEvents(res.data || []);
      } else {
        if (task === 'connect' && consent) {
          const res = await api.post<{ url: string }>(root + '/connect', { consent: true });
          if (!res.data || !/^https:\/\/wa\.me\/\d+\?text=START%20[a-f0-9]{32}$/.test(res.data.url))
            throw Error();
          setLink(res.data.url);
        }
        if (task === 'disconnect') {
          await api.post(root + '/disconnect', {});
          setLink('');
          setConsent(false);
        }
        await refresh();
      }
    } catch {
      setError('Could not update WhatsApp. Refresh to check your status.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="WhatsApp notifications"
      className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs leading-5 text-slate-800 dark:bg-emerald-950/20 dark:text-slate-100"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">WhatsApp alerts</h3>
        <span role="status">
          {!info
            ? ''
            : !info.ready
              ? 'Not configured'
              : info.enabled
                ? 'Connected'
                : info.pending
                  ? 'Awaiting confirmation'
                  : 'Off'}
        </span>
      </div>
      {error && <p role="alert">{error}</p>}
      {info &&
        (!info.ready ? (
          <p>
            WhatsApp delivery is unavailable for this account. Your other notification settings still apply.
          </p>
        ) : !info.phone || !info.verified ? (
          <p>Verify your email and add a mobile number with country code in your profile.</p>
        ) : info.enabled ? (
          <p>
            Alerts go to {info.phone} for enabled categories. Reply STOP in WhatsApp or turn them off here.
          </p>
        ) : link ? (
          <div className="space-y-2">
            <p>
              Send the prefilled START message from {info.phone} within 10 minutes. Then refresh here. Do
              not share this link.
            </p>
            <a className="font-bold underline" href={link} target="_blank" rel="noopener noreferrer">
              Open WhatsApp to confirm
            </a>
          </div>
        ) : (
          <div className="space-y-2">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-1"
              />
              I agree to receive Dealbranzo WhatsApp updates on {info.phone} for enquiries, applications,
              meetings, documents, deals and payments. I can reply STOP at any time.
            </label>
            <button
              type="button"
              className={action}
              disabled={busy || !consent}
              onClick={() => update('connect')}
            >
              {info.pending ? 'Replace confirmation link' : 'Connect WhatsApp'}
            </button>
          </div>
        ))}
      <div className="flex flex-wrap gap-2">
        {(info?.enabled || info?.pending || link) && (
          <button type="button" className={action} disabled={busy} onClick={() => update('disconnect')}>
            {info?.enabled ? 'Turn off WhatsApp' : 'Cancel confirmation'}
          </button>
        )}
        <button type="button" className={action} disabled={busy} onClick={() => update('refresh')}>
          Refresh status
        </button>
        {admin && (
          <button type="button" className={action} disabled={busy} onClick={() => update('history')}>
            Recent deliveries
          </button>
        )}
      </div>
      {admin && events && (
        <div className="max-h-56 overflow-auto">
          <p>
            Latest 30 events · Accepted means queued by WhatsApp. Unknown means delivery is unconfirmed.
          </p>
          {!events.length && <p>No deliveries yet.</p>}
          {events.map((event, i) => (
            <div className="border-t py-2" key={i}>
              {event.type.replaceAll('_', ' ')} · <strong>{event.state}</strong>
              <br />
              {new Date(event.created).toLocaleString()} · Attempts {event.attempts}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
