import { memo, useMemo, type ComponentType } from 'react';
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconInfoCircle,
  IconTrendingDown,
  IconTrendingUp,
} from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

import type { BIChannelBucket, BIInsightWarning, BISummary } from '@/services/bi.service';

import { cn } from '@/lib/utils';

import { fmtDelta } from './utils';

interface Props {
  summary: BISummary | undefined;
  isLoading: boolean;
}

type Tone = 'positive' | 'negative' | 'neutral' | 'warning';

interface InsightItem {
  icon: ComponentType<{ className?: string }>;
  title: string;
  description: string;
  tone: Tone;
}

const TONES: Record<Tone, string> = {
  positive: 'text-emerald-600 dark:text-emerald-400',
  negative: 'text-red-600 dark:text-red-400',
  warning: 'text-amber-600 dark:text-amber-400',
  neutral: 'text-muted-foreground',
};

const trendIcon = (change: number) => (change >= 0 ? IconTrendingUp : IconTrendingDown);
const trendTone = (change: number): Tone => (change >= 0 ? 'positive' : 'negative');

function healthBadge(t: TFunction<'dashboard'>, health: BISummary['insights']['brand_health']) {
  if (health === 'healthy') {
    return (
      <Badge className="gap-1 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
        <IconCircleCheck className="size-3.5" /> {t('insights.health.healthy')}
      </Badge>
    );
  }
  if (health === 'critical') {
    return (
      <Badge variant="destructive" className="gap-1">
        <IconAlertTriangle className="size-3.5" /> {t('insights.health.critical')}
      </Badge>
    );
  }
  return (
    <Badge className="gap-1 bg-amber-500/15 text-amber-700 dark:text-amber-300">
      <IconAlertTriangle className="size-3.5" /> {t('insights.health.watch')}
    </Badge>
  );
}

/** The API sends the channel bucket as a fixed code ("Website", "POS", "Wholesale"). */
const CHANNEL_KEYS = {
  Website: 'channels.website',
  POS: 'channels.pos',
  Wholesale: 'channels.wholesale',
} as const satisfies Record<BIChannelBucket, string>;

const channelLabel = (t: TFunction<'dashboard'>, bucket: BIChannelBucket) => t(CHANNEL_KEYS[bucket]);

/**
 * Warning text. The known codes are written here from the summary, so they
 * follow a language switch at once; unknown codes fall back to the server text.
 */
function warningText(t: TFunction<'dashboard'>, summary: BISummary, warning: BIInsightWarning) {
  const { best_channel: leading, channel_concentration_pct: share } = summary.insights;
  if (warning.code === 'channel_concentration' && leading) {
    return t('insights.concentrationMessage', {
      channel: channelLabel(t, leading),
      pct: Math.round(share),
    });
  }
  return warning.message;
}

function BIInsightsPanelImpl({ summary, isLoading }: Props) {
  const { t } = useTranslation('dashboard');
  // ``t`` changes with the language, so the list is rebuilt on a switch.
  const items: InsightItem[] = useMemo(() => {
    if (!summary) return [];
    const list: InsightItem[] = [];

    // Revenue trend
    const r = summary.growth.revenue;
    list.push({
      icon: trendIcon(r),
      title: r >= 0 ? t('insights.revenueUp') : t('insights.revenueDown'),
      description: t('insights.revenueChange', { delta: fmtDelta(r) }),
      tone: trendTone(r),
    });

    // Orders trend
    const o = summary.growth.orders;
    list.push({
      icon: trendIcon(o),
      title: o >= 0 ? t('insights.ordersUp') : t('insights.ordersDown'),
      description: t('insights.ordersChange', { delta: fmtDelta(o) }),
      tone: trendTone(o),
    });

    // Best channel
    if (summary.insights.best_channel) {
      const channel = channelLabel(t, summary.insights.best_channel);
      list.push({
        icon: IconInfoCircle,
        title: t('insights.bestChannel', { channel }),
        description: t('insights.bestChannelHint', { channel }),
        tone: 'neutral',
      });
    }

    // AOV trend
    const aov = summary.growth.average_order_value;
    list.push({
      icon: trendIcon(aov),
      title: aov >= 0 ? t('insights.aovUp') : t('insights.aovDown'),
      description: t('insights.aovChange', { delta: fmtDelta(aov) }),
      tone: trendTone(aov),
    });

    // Concentration warnings (from backend)
    for (const w of summary.insights.warnings) {
      list.push({
        icon: IconAlertTriangle,
        title: t('insights.concentrationRisk'),
        description: warningText(t, summary, w),
        tone: 'warning',
      });
    }

    return list;
  }, [summary, t]);

  return (
    <Card className="gap-4">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 px-4 sm:px-6">
        <div className="space-y-1.5">
          <CardTitle className="text-base">{t('insights.title')}</CardTitle>
          <CardDescription>{t('insights.description')}</CardDescription>
        </div>
        {summary ? healthBadge(t, summary.insights.brand_health) : null}
      </CardHeader>
      <CardContent className="px-4 sm:px-6">
        {isLoading && !summary ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
          </div>
        ) : items.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">{t('insights.empty')}</p>
        ) : (
          <ul className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {items.map(({ icon: Icon, title, description, tone }) => (
              <li key={`${title} ${description}`} className="flex items-start gap-3">
                <Icon className={cn('mt-0.5 size-4 shrink-0', TONES[tone])} />
                <div className="min-w-0">
                  <p className="text-sm font-medium">{title}</p>
                  <p className="text-sm text-muted-foreground">{description}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export const BIInsightsPanel = memo(BIInsightsPanelImpl);
