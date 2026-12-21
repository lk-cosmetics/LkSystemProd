import { memo, useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { IconBuilding, IconCalendar, IconRefresh } from '@tabler/icons-react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { ChoiceSelect } from '@/components/common/ChoiceSelect';
import { ListError, ListMessage } from '@/components/common/ListMessage';
import { Page } from '@/components/common/Page';
import { PageHeader } from '@/components/common/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

import {
  biKeys,
  useBadProductsQuery,
  useDashboardSummaryQuery,
  useSalesChannelChartQuery,
  useSalesChannelRevenueQuery,
  useSalesChartQuery,
  useTopProductsQuery,
  useTrendingProductsQuery,
} from '@/hooks/queries/useBI';
import { isPlatformAdmin as isPlatformAdminUser } from '@/hooks/useAuth';
import { usePagination } from '@/hooks/usePagination';
import { useAuthStore } from '@/store/authStore';
import type { BIPeriod, BISales } from '@/services/bi.service';

import { BICharts as RawBICharts } from './BICharts';
import { BIInsightsPanel } from './BIInsightsPanel';
import { BIKpiCards } from './BIKpiCards';
import { BIProductsTable } from './BIProductsTable';
import { BISalesChannelTable } from './BISalesChannelTable';
import { PERIOD_OPTIONS, SALES_OPTIONS, daysAgoInput, fmtLongDate, todayInput } from './utils';

// React.memo: charts have heavy series transforms; re-rendering them only
// when their *data* props change (not every keystroke / pagination tick on
// other sections) saves real CPU.
const BICharts = memo(RawBICharts);

/** The dashboard API sends at most 100 rows a page, whatever is asked. */
const MAX_PAGE_SIZE = 100;

function useBIPaging(table: string) {
  const paging = usePagination(table, 10);
  return { ...paging, pageSize: Math.min(paging.pageSize, MAX_PAGE_SIZE) };
}

function FilterField({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0 flex-1 space-y-1 sm:flex-none">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">{label}</label>
      {children(id)}
    </div>
  );
}

export function BIDashboardPage() {
  const { t } = useTranslation(['dashboard', 'common']);
  const currentUser = useAuthStore(state => state.user);
  const isPlatformAdmin = isPlatformAdminUser(currentUser);

  // ── Filters ──────────────────────────────────────────────────────────
  const [period, setPeriod] = useState<BIPeriod>('30d');
  const [sales, setSales] = useState<BISales>('all');
  // Custom-range state — only sent when ``period === 'custom'``. Default to
  // the last 30 days so the calendar opens on a useful window.
  const [startDate, setStartDate] = useState<string>(() => daysAgoInput(29));
  const [endDate, setEndDate] = useState<string>(() => todayInput());

  // Dashboard scope comes from the active workspace selected globally.
  // The page no longer has company/brand selectors, so all BI queries follow
  // the same company / brand focus shown in the app shell.
  const effectiveCompanyId = currentUser?.company_id ?? null;
  const effectiveBrandId = currentUser?.current_brand_id ?? null;
  const workspaceLabel = currentUser?.company_name
    ? effectiveBrandId
      ? t('workspace.companyActiveBrand', { company: currentUser.company_name })
      : t('workspace.companyAllBrands', { company: currentUser.company_name })
    : effectiveBrandId ? t('workspace.activeBrand') : t('workspace.current');

  // Validate the custom range strictly. The backend silently falls back to
  // 30d when ``start_date`` / ``end_date`` don't parse as ``YYYY-MM-DD``,
  // and the user typing a half-finished date in the input would otherwise
  // make the chart "snap back" to the wrong window mid-edit. We require:
  //  - both inputs filled,
  //  - both match ``YYYY-MM-DD`` exactly,
  //  - end >= start.
  // When invalid we both surface a message *and* keep React Query disabled
  // so no half-typed request reaches the API.
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
  const customValid =
    period !== 'custom' ||
    (ISO_DATE.test(startDate) &&
      ISO_DATE.test(endDate) &&
      new Date(startDate) <= new Date(endDate));

  const filters = useMemo(
    () => ({
      companyId: effectiveCompanyId,
      brandId: effectiveBrandId,
      period,
      sales,
      startDate: period === 'custom' ? startDate : null,
      endDate: period === 'custom' ? endDate : null,
    }),
    [effectiveCompanyId, effectiveBrandId, period, sales, startDate, endDate],
  );

  const channelsPaging = useBIPaging('biSalesPoints');
  const productsPaging = useBIPaging('biTopProducts');
  const underperformingPaging = useBIPaging('biUnderperformingProducts');
  const trendingPaging = useBIPaging('biTrendingProducts');

  // Back to page 1 when the filters change, the custom dates included.
  const { setPage: setChannelsPage } = channelsPaging;
  const { setPage: setProductsPage } = productsPaging;
  const { setPage: setUnderperformingPage } = underperformingPaging;
  const { setPage: setTrendingPage } = trendingPaging;
  useEffect(() => {
    setChannelsPage(1);
    setProductsPage(1);
    setUnderperformingPage(1);
    setTrendingPage(1);
  }, [
    filters,
    setChannelsPage,
    setProductsPage,
    setUnderperformingPage,
    setTrendingPage,
  ]);

  // ── Data ─────────────────────────────────────────────────────────────
  // BI follows the active workspace. Platform admins may intentionally have no
  // current company selected, which the backend treats as global scope.
  // Company-scoped users wait for their company from the auth identity.
  const enableQueries =
    (isPlatformAdmin || !!effectiveCompanyId) && customValid;
  const summaryQ      = useDashboardSummaryQuery(filters, enableQueries);
  const chartQ        = useSalesChartQuery(filters, enableQueries);
  const channelChartQ = useSalesChannelChartQuery(filters, enableQueries);
  const channelsQ     = useSalesChannelRevenueQuery(filters, channelsPaging.page, channelsPaging.pageSize, enableQueries);
  const topProductsQ  = useTopProductsQuery(filters, productsPaging.page, productsPaging.pageSize, enableQueries);
  const trendingQ     = useTrendingProductsQuery(filters, trendingPaging.page, trendingPaging.pageSize, enableQueries);
  const badProductsQ  = useBadProductsQuery(filters, underperformingPaging.page, underperformingPaging.pageSize, enableQueries);

  // First-paint "no data yet" state. After that the placeholderData keeps
  // the previous payload visible, so we don't flash skeletons on refetch.
  const initialLoading =
    (summaryQ.isLoading && !summaryQ.data) ||
    (chartQ.isLoading && !chartQ.data) ||
    (channelChartQ.isLoading && !channelChartQ.data);

  const isFetchingBI = useIsFetching({ queryKey: biKeys.all }) > 0;
  const queryClient = useQueryClient();
  const refetchAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: biKeys.all });
  }, [queryClient]);

  const allErrored =
    summaryQ.isError &&
    chartQ.isError &&
    channelChartQ.isError &&
    channelsQ.isError &&
    topProductsQ.isError &&
    trendingQ.isError &&
    badProductsQ.isError;

  return (
    <Page>
      <PageHeader
        title={t('header.title')}
        badge={<Badge variant="secondary">{t('header.live')}</Badge>}
        subtitle={(
          <>
            {summaryQ.data
              ? `${fmtLongDate(summaryQ.data.period_start)} – ${fmtLongDate(summaryQ.data.period_end)}`
              : t('header.liveHint')}
            {` · ${workspaceLabel}`}
          </>
        )}
      />

      <div className="flex flex-wrap items-end gap-3">
        <FilterField label={t('header.period')}>
          {id => (
            <ChoiceSelect
              id={id}
              value={period}
              onChange={setPeriod}
              options={PERIOD_OPTIONS.map(o => ({ value: o.value, label: t(o.labelKey) }))}
              className="sm:w-48"
            />
          )}
        </FilterField>

        <FilterField label={t('header.sales')}>
          {id => (
            <ChoiceSelect
              id={id}
              value={sales}
              onChange={setSales}
              options={SALES_OPTIONS.map(o => ({ value: o.value, label: t(o.labelKey) }))}
              className="sm:w-56"
            />
          )}
        </FilterField>

        {period === 'custom' && (
          <div className="flex w-full gap-3 max-sm:order-last sm:w-auto">
            <FilterField label={t('header.from')}>
              {id => (
                <Input
                  id={id}
                  type="date"
                  value={startDate}
                  max={endDate || undefined}
                  onChange={e => setStartDate(e.target.value)}
                  className="sm:w-40"
                  aria-label={t('header.startDateLabel')}
                />
              )}
            </FilterField>
            <FilterField label={t('header.to')}>
              {id => (
                <Input
                  id={id}
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  max={todayInput()}
                  onChange={e => setEndDate(e.target.value)}
                  className="sm:w-40"
                  aria-label={t('header.endDateLabel')}
                />
              )}
            </FilterField>
          </div>
        )}

        <Button
          variant="outline"
          icon={IconRefresh}
          loading={isFetchingBI}
          onClick={refetchAll}
          aria-label={t('header.refreshLabel')}
          className="max-sm:w-full"
        >
          {t('common:actions.refresh')}
        </Button>
      </div>

      {/*
        Empty-state logic:
        - A CEO / company-scoped user without a tenant gets a "contact admin"
          message — this is a configuration problem, not a UX one.
        - A platform admin may intentionally have no company in the active
          workspace; the backend treats that as global BI scope.
        - When the user picks ``custom`` with an invalid range we tell them
          why nothing's rendering rather than firing useless requests.
      */}
      {!isPlatformAdmin && !effectiveCompanyId ? (
        <Card className="py-0"><ListMessage icon={IconBuilding} title={t('states.noCompany')} /></Card>
      ) : period === 'custom' && !customValid ? (
        <Card className="py-0"><ListMessage icon={IconCalendar} title={t('states.invalidRange')} /></Card>
      ) : allErrored && !initialLoading ? (
        <Card className="py-0"><ListError title={t('states.unreachable')} onRetry={refetchAll} /></Card>
      ) : (
        <>
          <BIKpiCards summary={summaryQ.data} isLoading={initialLoading} />
          <BICharts
            chart={chartQ.data}
            channelChart={channelChartQ.data}
            isLoading={initialLoading}
          />
          <BISalesChannelTable query={channelsQ} paging={channelsPaging} />
          <BIProductsTable kind="top" query={topProductsQ} paging={productsPaging} />
          <BIProductsTable
            kind="underperforming"
            query={badProductsQ}
            paging={underperformingPaging}
          />
          <BIProductsTable kind="trending" query={trendingQ} paging={trendingPaging} />
          <BIInsightsPanel summary={summaryQ.data} isLoading={initialLoading} />
        </>
      )}
    </Page>
  );
}

export default BIDashboardPage;
