// Sprint 2 (A1): the customer card for the counter. Opened from the top-bar search, tasks and dashboard lists;
// one glance: member/segment, BA, last purchase, last skin result, suggested products, notes; one tap: WA, follow-up, profile.
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { BadgeCheck, CalendarPlus, MessageCircle, ScanFace, ShoppingBag, Sparkles, StickyNote, UserRound } from 'lucide-react';
import { formatDate, formatRupiah } from '../../lib/format';
import { CHANNEL_LABEL } from '../../lib/labels';
import { METRIC_LABEL, SKIN_TYPE_LABEL } from '../../lib/skin-labels';
import { recommendProducts, RFM } from '../../lib/recommend';
import { Avatar, Badge, Notice, Sheet, Skeleton } from '../../components/ui';
import { waLink } from '../followups/message';
import { useAuth } from '../auth/AuthProvider';
import { badMetrics } from './skin';
import { latestCheck, useAnalyses, useCustomerDetail, useLastOrder, useProductRules } from './data';

const Ctx = createContext<(id: string) => void>(() => {});
/** open the customer card from anywhere */
export const useOpenCustomer = () => useContext(Ctx);

export function QuickViewProvider({ children }: { children: ReactNode }) {
  const [id, setId] = useState<string | null>(null);
  const close = useCallback(() => setId(null), []);
  return (
    <Ctx.Provider value={setId}>
      {children}
      {id && <QuickView id={id} onClose={close} />}
    </Ctx.Provider>
  );
}

function Section({ icon: I, title, children }: { icon: typeof UserRound; title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="eyebrow flex items-center gap-1.5"><I className="size-3.5" aria-hidden />{title}</h3>
      {children}
    </section>
  );
}

function QuickView({ id, onClose }: { id: string; onClose: () => void }) {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const detail = useCustomerDetail(id);
  const last = useLastOrder(id);
  const analyses = useAnalyses(id);
  const rules = useProductRules();
  const d = detail.data;
  const lastSkin = analyses.data?.[analyses.data.length - 1];
  const suggestions = useMemo(() => recommendProducts(latestCheck(analyses.data), rules.data ?? [], 3), [analyses.data, rules.data]);
  const canWrite = profile?.role === 'admin' || profile?.role === 'ba';
  const wa = d && !d.customer.do_not_contact ? waLink(d.customer.phone, '') : null;
  const go = (path: string) => { onClose(); navigate(path); };

  return (
    <Sheet open onClose={onClose} title="Kartu Pelanggan"
      footer={d && (
        <div className="flex flex-wrap gap-2">
          {canWrite && <button className="btn-primary flex-1" onClick={() => go(`/pelanggan/${id}?tab=followup&baru=1`)}><CalendarPlus className="size-4" aria-hidden />Follow up</button>}
          {wa && <a className="btn-ghost flex-1" href={wa} target="_blank" rel="noopener noreferrer"><MessageCircle className="size-4" aria-hidden />WhatsApp</a>}
          <button className="btn-secondary flex-1" onClick={() => go(`/pelanggan/${id}`)}><UserRound className="size-4" aria-hidden />Profil</button>
        </div>
      )}>
      {detail.isLoading ? <div className="space-y-3"><Skeleton className="h-14 w-full" /><Skeleton className="h-24 w-full" /></div>
        : detail.error ? <Notice tone="danger">{(detail.error as Error).message}</Notice>
        : !d ? <Notice tone="warning">Pelanggan tidak ditemukan.</Notice> : (
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <Avatar name={d.customer.display_name} size="lg" />
              <div className="min-w-0">
                <div className="truncate text-lg font-semibold">{d.customer.display_name}</div>
                <div className="text-sm text-slate-500 tabular-nums">{d.customer.phone ?? (d.customer.phone_status === 'masked' ? 'HP tersamar' : 'Tanpa HP')}</div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {d.stats.member_since && <Badge tone="brand"><BadgeCheck className="size-3" aria-hidden />Member sejak {formatDate(d.stats.member_since)}</Badge>}
                  {d.customer.rfm_segment && <Badge tone={RFM[d.customer.rfm_segment].tone} title={RFM[d.customer.rfm_segment].hint}>{RFM[d.customer.rfm_segment].label}</Badge>}
                  {d.customer.do_not_contact && <Badge tone="danger">Jangan dihubungi</Badge>}
                </div>
              </div>
            </div>

            <dl className="grid grid-cols-3 gap-3 rounded-xl bg-slate-50 p-3 text-center">
              <div><dt className="text-xs text-slate-500">Belanja</dt><dd className="font-semibold tabular-nums">{formatRupiah(d.stats.total_spend)}</dd></div>
              <div><dt className="text-xs text-slate-500">Order</dt><dd className="font-semibold tabular-nums">{d.stats.order_count}</dd></div>
              <div><dt className="text-xs text-slate-500">BA utama</dt><dd className="truncate font-semibold">{d.salesmen[0]?.name.split(' ')[0] ?? '—'}</dd></div>
            </dl>

            <Section icon={ShoppingBag} title="Belanja terakhir">
              {last.isLoading ? <Skeleton className="h-10 w-full" /> : !last.data ? <p className="text-sm text-slate-500">Belum ada order selesai.</p> : (
                <div className="text-sm">
                  <div className="flex justify-between gap-2"><span>{formatDate(last.data.ordered_at)} · {CHANNEL_LABEL[last.data.channel]}{last.data.salesman_name ? ` · ${last.data.salesman_name}` : ''}</span><span className="font-medium tabular-nums">{formatRupiah(last.data.grand_total)}</span></div>
                  <ul className="mt-1 list-disc pl-5 text-slate-600">
                    {last.data.order_items.filter((i) => !i.is_free_gift).slice(0, 4).map((i, n) => <li key={n}>{i.qty} × {i.product_name}</li>)}
                  </ul>
                </div>
              )}
            </Section>

            <Section icon={ScanFace} title="Hasil kulit terakhir">
              {analyses.isLoading ? <Skeleton className="h-10 w-full" /> : !lastSkin ? <p className="text-sm text-slate-500">Belum pernah cek kulit LineVu.</p> : (
                <p className="text-sm">
                  {formatDate(lastSkin.measured_at)}{lastSkin.skin_type && ` · ${SKIN_TYPE_LABEL[lastSkin.skin_type]}`}{lastSkin.moisture_total !== null && ` · kelembapan ${lastSkin.moisture_total}%`}
                  {badMetrics(lastSkin).length > 0 && <span className="block text-slate-600">Perlu perhatian: {badMetrics(lastSkin).map((m) => METRIC_LABEL[m]).join(', ')}</span>}
                </p>
              )}
            </Section>

            {suggestions.length > 0 && (
              <Section icon={Sparkles} title="Saran produk">
                <ul className="space-y-2">
                  {suggestions.map((s) => (
                    <li key={s.product_id} className="rounded-lg border border-slate-200 p-2.5 text-sm">
                      <div className="font-medium">{s.name}</div>
                      <div className="text-xs text-slate-500">{s.reasons.join(' · ')}</div>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {d.customer.notes && (
              <Section icon={StickyNote} title="Catatan">
                <p className="rounded-lg bg-amber-50 p-3 text-sm whitespace-pre-wrap text-amber-950">{d.customer.notes}</p>
              </Section>
            )}
          </div>
        )}
    </Sheet>
  );
}
