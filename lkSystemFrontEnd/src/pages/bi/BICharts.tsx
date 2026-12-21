import { useMemo, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Label,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from 'recharts';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { Skeleton } from '@/components/ui/skeleton';

import type { BISalesChannelChart, BISalesChart } from '@/services/bi.service';
import { formatMoney } from '@/utils/money';

import { fmtMoneyCompact, fmtNumber, fmtShortDate } from './utils';

/**
 * shadcn/ui charts — driven by ChartConfig.
 *
 * Pattern:
 *   1. Declare ChartConfig — keys map to dataKeys in Recharts.
 *   2. ChartContainer auto-injects `--color-<key>` CSS vars from the config.
 *   3. Recharts series reference those vars via `fill="var(--color-<key>)"`.
 *
 * The per-channel charts build their config dynamically from the channel
 * list returned by the API, cycling through --chart-1..5.
 */

const PALETTE = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
];

function paletteColor(idx: number) {
  return PALETTE[idx % PALETTE.length];
}

interface ChartSectionProps {
  title: string;
  description?: string;
  children: React.ReactNode;
}

function ChartSection({ title, description, children }: ChartSectionProps) {
  return (
    <Card className="gap-4">
      <CardHeader className="px-4 sm:px-6">
        <CardTitle className="text-base">{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="px-2 sm:px-4">{children}</CardContent>
    </Card>
  );
}

function ChartSkeleton({ title }: { title: string }) {
  return (
    <ChartSection title={title}>
      <Skeleton className="h-[280px] w-full" />
    </ChartSection>
  );
}

function EmptyChart() {
  const { t } = useTranslation('dashboard');
  return (
    <div className="flex h-[280px] w-full items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">
      {t('charts.empty')}
    </div>
  );
}

interface Props {
  chart: BISalesChart | undefined;
  channelChart: BISalesChannelChart | undefined;
  isLoading: boolean;
}

/* Recharts looks for its own components among the children of a chart, so what
   the charts share is spread as props instead of wrapped in a component. */
const CHART_MARGIN = { left: 4, right: 8, top: 8, bottom: 0 };

const DATE_AXIS = {
  dataKey: 'date',
  tickLine: false,
  axisLine: false,
  tickMargin: 8,
  minTickGap: 32,
  tickFormatter: (value: unknown) => fmtShortDate(String(value)),
};

const MONEY_AXIS = {
  tickLine: false,
  axisLine: false,
  width: 64,
  tickFormatter: (value: number) => fmtMoneyCompact(value),
};

const tooltipDate: ComponentProps<typeof ChartTooltipContent>['labelFormatter'] = (_, payload) => {
  const row = payload?.[0]?.payload as { date?: string } | undefined;
  return row?.date ? fmtShortDate(row.date) : '';
};

export function BICharts({ chart, channelChart, isLoading }: Props) {
  const { t } = useTranslation('dashboard');

  // Series labels follow the language (``t`` changes on a switch).
  const revenueConfig = useMemo(
    () => ({ revenue: { label: t('charts.revenue'), color: 'var(--chart-1)' } }) satisfies ChartConfig,
    [t],
  );
  const ordersConfig = useMemo(
    () => ({ orders: { label: t('charts.orders'), color: 'var(--chart-2)' } }) satisfies ChartConfig,
    [t],
  );

  // Dates stay raw here and are formatted at render (axis ticks, tooltips), so
  // a language switch re-labels them without rebuilding the series.
  const series = useMemo(
    () =>
      (chart?.series ?? []).map(p => ({
        date: p.date,
        revenue: Number(p.revenue),
        orders: p.orders_count,
      })),
    [chart],
  );

  // Per-channel chart config (one entry per channel, cycling colors).
  const channelConfig = useMemo<ChartConfig>(() => {
    const cfg: ChartConfig = {};
    (channelChart?.channels ?? []).forEach((ch, i) => {
      cfg[ch.key] = { label: ch.name, color: paletteColor(i) };
    });
    return cfg;
  }, [channelChart]);

  const channelSeries = useMemo(() => channelChart?.series ?? [], [channelChart]);

  // Share of each channel: its daily revenue summed over the period, in the
  // color it already has in the chart above.
  const donutData = useMemo(
    () => (channelChart?.channels ?? [])
      .map((ch, i) => ({
        key: ch.key,
        name: ch.name,
        value: channelSeries.reduce((sum, day) => sum + Number(day[ch.key] ?? 0), 0),
        fill: paletteColor(i),
      }))
      .sort((left, right) => right.value - left.value),
    [channelChart, channelSeries],
  );

  const totalRevenueNumber = useMemo(
    () => donutData.reduce((acc, s) => acc + s.value, 0),
    [donutData],
  );

  const noDailyData =
    !isLoading && series.length > 0 && series.every(p => p.revenue === 0 && p.orders === 0);
  const noChannelData = !isLoading && (channelChart?.channels?.length ?? 0) === 0;
  const noChannelDonutData =
    !isLoading && donutData.every(s => s.value === 0);

  if (!chart && isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4">
        <ChartSkeleton title={t('charts.revenueTrend')} />
        <ChartSkeleton title={t('charts.ordersTrend')} />
        <ChartSkeleton title={t('charts.revenueByChannel')} />
        <ChartSkeleton title={t('charts.channelComparison')} />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      {/* ── Revenue trend ── */}
      <ChartSection title={t('charts.revenueTrend')} description={t('charts.revenueTrendHint')}>
        {noDailyData ? (
          <EmptyChart />
        ) : (
          <ChartContainer config={revenueConfig} className="aspect-auto h-[280px] w-full">
            <AreaChart data={series} margin={CHART_MARGIN}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis {...DATE_AXIS} />
              <YAxis {...MONEY_AXIS} />
              <ChartTooltip
                cursor={{ stroke: 'var(--border)', strokeWidth: 1 }}
                content={
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={tooltipDate}
                    formatter={value => (
                      <span className="tabular-nums">{formatMoney(value as number)}</span>
                    )}
                  />
                }
              />
              <Area
                type="natural"
                dataKey="revenue"
                stroke="var(--color-revenue)"
                fill="var(--color-revenue)"
                fillOpacity={0.15}
                strokeWidth={2}
              />
            </AreaChart>
          </ChartContainer>
        )}
      </ChartSection>

      {/* ── Orders trend ── */}
      <ChartSection title={t('charts.ordersTrend')} description={t('charts.ordersTrendHint')}>
        {noDailyData ? (
          <EmptyChart />
        ) : (
          <ChartContainer config={ordersConfig} className="aspect-auto h-[280px] w-full">
            <BarChart data={series} margin={CHART_MARGIN}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis {...DATE_AXIS} />
              <YAxis tickLine={false} axisLine={false} width={40} allowDecimals={false} />
              <ChartTooltip
                cursor={{ fill: 'var(--muted)', opacity: 0.4 }}
                content={
                  <ChartTooltipContent
                    indicator="dot"
                    labelFormatter={tooltipDate}
                    formatter={value => (
                      <span className="tabular-nums">
                        {t('charts.ordersValue', {
                          count: value as number,
                          value: fmtNumber(value as number),
                        })}
                      </span>
                    )}
                  />
                }
              />
              <Bar dataKey="orders" fill="var(--color-orders)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartContainer>
        )}
      </ChartSection>

      {/* ── Revenue by sales channel (per-channel stacked area) ── */}
      <ChartSection
        title={t('charts.revenueByChannel')}
        description={t('charts.revenueByChannelHint')}
      >
        {noChannelData ? (
          <EmptyChart />
        ) : (
          <ChartContainer config={channelConfig} className="aspect-auto h-[300px] w-full">
            <AreaChart data={channelSeries} margin={CHART_MARGIN}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis {...DATE_AXIS} />
              <YAxis {...MONEY_AXIS} />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={tooltipDate}
                    formatter={value => (
                      <span className="tabular-nums">{formatMoney(value as number)}</span>
                    )}
                  />
                }
              />
              <ChartLegend content={<ChartLegendContent />} />
              {(channelChart?.channels ?? []).map(ch => (
                <Area
                  key={ch.key}
                  type="natural"
                  stackId="rev"
                  dataKey={ch.key}
                  stroke={`var(--color-${ch.key})`}
                  fill={`var(--color-${ch.key})`}
                  fillOpacity={0.15}
                  strokeWidth={2}
                />
              ))}
            </AreaChart>
          </ChartContainer>
        )}
      </ChartSection>

      {/* ── Channel donut ── */}
      <ChartSection
        title={t('charts.channelComparison')}
        description={t('charts.channelComparisonHint')}
      >
        {noChannelDonutData ? (
          <EmptyChart />
        ) : (
          <ChartContainer
            config={channelConfig}
            className="mx-auto aspect-square h-[300px] w-full max-w-[360px]"
          >
            <PieChart>
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    hideLabel
                    formatter={(value, _name, item) => (
                      <span className="tabular-nums">
                        {item?.payload?.name}: {formatMoney(value as number)}
                      </span>
                    )}
                  />
                }
              />
              <Pie
                data={donutData}
                dataKey="value"
                nameKey="key"
                innerRadius={72}
                outerRadius={112}
                paddingAngle={2}
                strokeWidth={2}
              >
                {donutData.map(entry => (
                  <Cell key={entry.key} fill={entry.fill} />
                ))}
                <Label
                  content={({ viewBox }) => {
                    if (!viewBox || !('cx' in viewBox)) return null;
                    return (
                      <text
                        x={viewBox.cx}
                        y={viewBox.cy}
                        textAnchor="middle"
                        dominantBaseline="middle"
                      >
                        <tspan
                          x={viewBox.cx}
                          y={(viewBox.cy as number) - 6}
                          className="fill-foreground text-lg font-semibold"
                        >
                          {fmtMoneyCompact(totalRevenueNumber)}
                        </tspan>
                        <tspan
                          x={viewBox.cx}
                          y={(viewBox.cy as number) + 14}
                          className="fill-muted-foreground text-[11px]"
                        >
                          {t('charts.total')}
                        </tspan>
                      </text>
                    );
                  }}
                />
              </Pie>
              <ChartLegend content={<ChartLegendContent nameKey="key" />} />
            </PieChart>
          </ChartContainer>
        )}
      </ChartSection>
    </div>
  );
}
