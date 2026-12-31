import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, TextInput, ActivityIndicator, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Header } from '../../src/components/Header';
import { Card } from '../../src/components/Card';
import { Button } from '../../src/components/Button';
import { useAuth } from '../../src/hooks/useAuth';
import { apiClient } from '../../src/services/apiClient';
import { PaymentService } from '../../src/services/paymentService';
import { BrokerPayoutService } from '../../src/services/brokerPayoutService';
const money = (v: number) => '₹' + Number(v || 0).toLocaleString('en-IN');
const base = '/commissions/payouts';
const policyPath = '/commissions/compensation/policies';
const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700', color: '#162443' },
  input: { borderWidth: 1, borderColor: '#bbc7d5', padding: 10, borderRadius: 8, marginVertical: 6 },
  card: { marginBottom: 14, gap: 8 },
});
export default function Payouts() {
  const { user } = useAuth(),
    router = useRouter();
  const canEdit = user?.role === 'super_admin';
  const allowed = canEdit || user?.role === 'admin';
  const [data, setData] = useState<any>({}),
    [history, setHistory] = useState<any[]>([]);
  const [page, setPage] = useState(1),
    [status, setStatus] = useState('ALL'),
    [query, setQuery] = useState(''),
    [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false),
    [refresh, setRefresh] = useState(0);
  const [reason, setReason] = useState<Record<string, string>>({}),
    [utr, setUtr] = useState<Record<string, string>>({});
  const [scope, setScope] = useState('global'),
    [target, setTarget] = useState(''),
    [type, setType] = useState('percentage'),
    [rate, setRate] = useState(''),
    [minimum, setMinimum] = useState(''),
    [date, setDate] = useState('');
  const fail = (e: any) => Alert.alert('Unable to complete action', e?.message || 'Please try again.');
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    setBusy(true);
    Promise.all([
      apiClient.get<any>(
        base +
          '?page=' +
          page +
          '&search=' +
          encodeURIComponent(search) +
          (status === 'ALL' ? '' : '&status=' + status),
      ),
      canEdit ? apiClient.get<any>(policyPath) : null,
    ])
      .then(([p, h]) => {
        if (active) {
          setData(p.data);
          setHistory(h?.data?.policies || []);
        }
      })
      .catch(fail)
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [allowed, canEdit, page, status, search, refresh]);
  if (!allowed) return <Text>Admin access required</Text>;
  function confirm(message: string, action: () => Promise<any>) {
    Alert.alert('Confirm', message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Confirm',
        onPress: async () => {
          setBusy(true);
          try {
            const r = await action();
            if (!r.success) throw new Error(r.message);
            Alert.alert('Saved', r.message);
            setRefresh((n) => n + 1);
          } catch (e) {
            fail(e);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }
  function review(p: any, action: string) {
    const notes = reason[p._id]?.trim();
    const settlementReference = utr[p._id]?.trim();
    const settle = action === 'settle';
    if (settle ? !settlementReference : !notes)
      return Alert.alert(settle ? 'Enter a verified reference' : 'Enter a review reason');
    confirm(
      (settle ? 'I verified the completed bank transfer. Record settlement only for ' : action + ' ') +
        p.payoutNumber +
        ' · ' +
        money(p.requestedAmountINR) +
        '?',
      () =>
        apiClient.post(
          base + '/' + p._id + '/' + action,
          settle
            ? { verified: true, settlementReference, settlementMethod: 'BANK_TRANSFER' }
            : { notes, reason: notes },
        ),
    );
  }
  function save() {
    if (
      !rate.trim() ||
      !minimum.trim() ||
      !Number.isFinite(+rate) ||
      !Number.isFinite(+minimum) ||
      +rate <= 0 ||
      +minimum < 0 ||
      (scope !== 'global' && !target.trim()) ||
      (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))
    )
      return Alert.alert('Check policy fields');
    confirm('Publish a new ' + scope + ' compensation policy?', () =>
      apiClient.post(policyPath, {
        scope,
        brokerId: scope === 'broker' ? target.trim() : undefined,
        dealId: scope === 'deal' ? target.trim() : undefined,
        compensationType: type,
        percentageRate: type === 'percentage' ? +rate : undefined,
        fixedAmountINR: type === 'fixed' ? +rate : undefined,
        minWithdrawalINR: +minimum,
        effectiveFrom: date || new Date().toISOString(),
        isEnabled: true,
      }),
    );
  }
  const choose = (values: string[], selected: string, change: (v: string) => void) => (
    <ScrollView horizontal>
      {values.map((v) => (
        <Button
          key={v}
          title={v}
          variant={selected === v ? 'primary' : 'outline'}
          onPress={() => change(v)}
        />
      ))}
    </ScrollView>
  );
  const input = (label: string, value: string, onChangeText: (v: string) => void) => (
    <TextInput
      style={styles.input}
      accessibilityLabel={label}
      placeholder={label}
      value={value}
      onChangeText={onChangeText}
    />
  );
  const overview = data?.adminOverview;
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <Header title="Broker payouts" showBack onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        {busy ? (
          <ActivityIndicator />
        ) : (
          <>
            <Card style={styles.card}>
              <Text style={styles.title}>Broker earnings</Text>
              <Text>
                Earned {money(overview?.totalBrokerEarnedINR)} · Pending {money(overview?.pendingPayoutsINR)}
              </Text>
              <Text>
                Settled {money(overview?.totalSettledINR)} · Retained {money(overview?.platformRetainedINR)}
              </Text>
              <Text>Refund liabilities {money(overview?.refundLiabilitiesINR)}</Text>
              <Button
                title="All payouts CSV"
                onPress={() =>
                  PaymentService.downloadPdfToDevice(base + '/export/csv', 'payouts.csv').catch(fail)
                }
              />
              {overview?.brokerWallets?.map(
                (w: any) =>
                  w.broker && (
                    <React.Fragment key={w.broker._id}>
                      <Text>
                        {w.broker.fullName} · Available {money(w.availableBalanceINR)} · Adjustments{' '}
                        {money(w.refundAdjustmentINR)}
                      </Text>
                      <Button
                        variant="outline"
                        title="Statement CSV"
                        onPress={() =>
                          PaymentService.downloadPdfToDevice(
                            '/commissions/broker/earnings/statement/csv?brokerId=' + w.broker._id,
                            w.broker._id + '.csv',
                          ).catch(fail)
                        }
                      />
                    </React.Fragment>
                  ),
              )}
            </Card>
            <Card style={styles.card}>
              <Text style={styles.title}>Review requests</Text>
              {input('Search payouts', query, setQuery)}
              <Button
                title="Search"
                onPress={() => {
                  setSearch(query);
                  setPage(1);
                  setRefresh((n) => n + 1);
                }}
              />
              {choose(['ALL', 'REQUESTED', 'APPROVED', 'SETTLED', 'REJECTED', 'CANCELLED'], status, (v) => {
                setStatus(v);
                setPage(1);
              })}
              {!data?.payouts?.length && <Text>No matching requests</Text>}
              {data?.payouts?.map((p: any) => (
                <Card key={p._id} style={styles.card}>
                  <Text>
                    {p.broker?.fullName} · {p.payoutNumber}
                  </Text>
                  <Text>
                    {p.status} · {money(p.requestedAmountINR)}
                  </Text>
                  <Text>
                    {p.bankDetailsSnapshot?.accountNumberMasked || p.bankDetailsSnapshot?.upiIdMasked}{' '}
                    {p.settlementReference || p.rejectionReason}
                  </Text>
                  {['REQUESTED', 'APPROVED'].includes(p.status) && (
                    <>
                      {input('Review reason', reason[p._id] || '', (v) =>
                        setReason({ ...reason, [p._id]: v }),
                      )}
                      <Button title="Reject" variant="outline" onPress={() => review(p, 'reject')} />
                      {p.status === 'REQUESTED' ? (
                        <Button title="Approve" onPress={() => review(p, 'approve')} />
                      ) : (
                        <>
                          {input('Verified transfer reference / UTR', utr[p._id] || '', (v) =>
                            setUtr({ ...utr, [p._id]: v }),
                          )}
                          <Button title="Record manual settlement" onPress={() => review(p, 'settle')} />
                        </>
                      )}
                    </>
                  )}
                  {p.status === 'SETTLED' && (
                    <Button
                      title="Receipt PDF"
                      onPress={() =>
                        BrokerPayoutService.downloadReceiptPdf(p._id, p.payoutNumber).catch(fail)
                      }
                    />
                  )}
                </Card>
              ))}
              <Button title="Previous" disabled={page === 1} onPress={() => setPage(page - 1)} />
              <Text>Page {page}</Text>
              <Button
                title="Next"
                disabled={page >= (data?.pagination?.totalPages || 1)}
                onPress={() => setPage(page + 1)}
              />
            </Card>
            {canEdit && (
              <Card style={styles.card}>
                <Text style={styles.title}>Compensation policies</Text>
                {choose(['global', 'broker', 'deal'], scope, setScope)}
                {scope !== 'global' && input(scope + ' ID', target, setTarget)}
                {choose(['percentage', 'fixed'], type, setType)}
                {input(type === 'percentage' ? 'Percentage' : 'Fixed INR', rate, setRate)}
                {input('Minimum withdrawal INR', minimum, setMinimum)}
                {input('From YYYY-MM-DD (default now)', date, setDate)}
                <Button title="Publish policy" onPress={save} />
                {history.map((p) => (
                  <React.Fragment key={p._id}>
                    <Text>
                      {p.scope} {p.broker?.fullName || p.deal?.dealTitle} v{p.version} ·{' '}
                      {p.compensationType === 'fixed'
                        ? money(p.fixedAmountPaise / 100)
                        : p.percentageRate + '%'}{' '}
                      · {p.effectiveFrom?.slice(0, 10)}
                    </Text>
                    {p.isActive && (
                      <Button
                        variant="outline"
                        title={p.isEnabled ? 'Disable' : 'Enable'}
                        onPress={() =>
                          confirm('Change policy status?', () =>
                            apiClient.patch(policyPath + '/' + p._id + '/toggle', {
                              isEnabled: !p.isEnabled,
                            }),
                          )
                        }
                      />
                    )}
                  </React.Fragment>
                ))}
              </Card>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
