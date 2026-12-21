/** Pieces shared by the catalogue screens: products, categories, brands and promotions. */
import { useMemo, useState, type ComponentType } from 'react';
import { Globe, ImageIcon, Package, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import {
  AppDialog, AppDialogBody, AppDialogFooter, AppDialogHeader,
} from '@/components/common/AppDialog';
import { FileButton, type PickedFile } from '@/components/common/FileButton';
import { ListMessage } from '@/components/common/ListMessage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SearchSelect } from '@/components/ui/search-select';
import type { DialogProps } from '@/hooks/useDialog';
import { useRowSelection } from '@/hooks/useRowSelection';
import type { SalesChannel } from '@/types';
import { FormField } from '@/components/common/FormField';
import { Picture } from '@/components/common/Picture';

type Icon = ComponentType<{ className?: string }>;

/** The picture of a form: the saved one, or the one about to replace it. */
export function ImageField({ label, hint, current, picked, onPick, onUrl }: {
  label: string;
  hint?: string;
  /** Address of the picture already saved, or typed below. */
  current: string | null | undefined;
  picked: PickedFile | null;
  /** `null` goes back to the current picture. */
  onPick: (picked: PickedFile | null) => void;
  /** Left out when the picture can only be uploaded. */
  onUrl?: (url: string) => void;
}) {
  const { t } = useTranslation('products');
  return (
    <div className="min-w-0 space-y-3">
      <div className="space-y-1.5">
        <p className="text-sm font-medium">{label}</p>
        <div className="flex items-center gap-3">
          {picked
            ? <img src={picked.preview} alt="" className="size-16 shrink-0 rounded-lg border object-cover" />
            : <Picture src={current} size={64} icon={ImageIcon} />}
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap gap-2">
              <FileButton accept="image/*" size="sm" className="max-sm:h-10" onPick={onPick}>
                {picked || current ? t('picture.replace') : t('picture.choose')}
              </FileButton>
              {picked && (
                <Button
                  type="button" variant="ghost" size="sm" icon={Undo2} className="max-sm:h-10"
                  onClick={() => onPick(null)}
                >
                  {t('picture.undo')}
                </Button>
              )}
            </div>
            {(picked || hint) && (
              <p className="truncate text-xs text-muted-foreground">{picked?.file.name ?? hint}</p>
            )}
          </div>
        </div>
      </div>
      {onUrl && (
        <FormField label={t('picture.url')} hint={t('picture.urlHint')}>
          {id => (
            <Input
              id={id}
              inputMode="url"
              value={current ?? ''}
              onChange={event => onUrl(event.target.value)}
              placeholder="https://..."
            />
          )}
        </FormField>
      )}
    </div>
  );
}

/** What a WooCommerce site holds, before anything is saved here. */
export interface WooPreview {
  channel: string;
  items: {
    id: number;
    name: string;
    image: string | null;
    /** Smaller lines under the name. */
    details: string[];
    exists: boolean;
  }[];
}

/**
 * Brings products or categories from a WooCommerce site: choose the site, then
 * take everything, or look at the list and tick what to take.
 */
export function WooSyncDialog({
  open, onOpenChange, title, description, channels, icon, loadPreview, syncAll, syncSelected, onError,
}: DialogProps & {
  title: string;
  description: string;
  channels: SalesChannel[];
  icon?: Icon;
  loadPreview: (channelId: number) => Promise<WooPreview>;
  syncAll: (channelId: number) => Promise<unknown>;
  syncSelected: (channelId: number, ids: number[]) => Promise<{ created?: number; updated?: number }>;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation(['products', 'common']);
  const [channel, setChannel] = useState('');
  const [preview, setPreview] = useState<WooPreview | null>(null);
  const [running, setRunning] = useState<'preview' | 'all' | 'selected' | null>(null);
  const items = useMemo(() => preview?.items ?? [], [preview]);
  const selection = useRowSelection(useMemo(() => items.map(item => item.id), [items]));

  const run = async (step: 'preview' | 'all' | 'selected', action: () => Promise<void>) => {
    setRunning(step);
    try {
      await action();
    } catch (error) {
      onError(error);
    }
    setRunning(null);
  };
  const showPreview = () => run('preview', async () => setPreview(await loadPreview(Number(channel))));
  const takeAll = () => run('all', async () => {
    await syncAll(Number(channel));
    toast.success(t('sync.done'));
    onOpenChange(false);
  });
  const takeSelected = () => run('selected', async () => {
    const { created = 0, updated = 0 } = await syncSelected(Number(channel), selection.ids);
    toast.success(t('sync.result', { created, updated }));
    onOpenChange(false);
  });

  const allButton = (
    <Button
      variant={preview ? 'outline' : 'default'}
      loading={running === 'all'}
      disabled={!channel || running !== null}
      onClick={takeAll}
    >
      {t('sync.syncAll')}
    </Button>
  );

  if (!preview) {
    return (
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        busy={running !== null}
        title={title}
        description={description}
        footer={channels.length > 0 && <>
          <Button
            variant="outline"
            loading={running === 'preview'}
            disabled={!channel || running !== null}
            onClick={showPreview}
          >
            {t('sync.preview')}
          </Button>
          {allButton}
        </>}
      >
        {channels.length === 0 ? (
          <ListMessage icon={Globe} title={t('sync.noChannels')} hint={t('sync.noChannelsHint')} />
        ) : (
          <FormField label={t('common:fields.salesChannel')}>
            {id => (
              <SearchSelect
                id={id}
                value={channel}
                onChange={setChannel}
                placeholder={t('sync.selectChannel')}
                options={channels.map(site => ({
                  value: String(site.id),
                  label: site.name,
                  hint: [site.brand_name, site.wc_store_url].filter(Boolean).join(' · '),
                }))}
              />
            )}
          </FormField>
        )}
      </AppDialog>
    );
  }

  const fresh = items.filter(item => !item.exists).length;
  const selectNew = () => items.forEach(item => {
    if (selection.has(item.id) === item.exists) selection.toggle(item.id);
  });

  return (
    <AppDialog open={open} onOpenChange={onOpenChange} size="lg" busy={running !== null}>
      <AppDialogHeader
        title={title}
        description={t('sync.found', { channel: preview.channel, total: items.length, fresh })}
      >
        {items.length > 0 && (
          <div className="mt-3 flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <label className="flex min-h-10 items-center gap-3">
              <Checkbox
                checked={selection.headState}
                onCheckedChange={selection.toggleAll}
                disabled={running !== null}
              />
              {t('common:actions.selectAll')}
            </label>
            <Button
              variant="ghost"
              size="sm"
              className="max-sm:h-10"
              disabled={fresh === 0 || running !== null}
              onClick={selectNew}
            >
              {t('sync.selectNew')}
            </Button>
            <span className="ml-auto text-muted-foreground tabular-nums">
              {t('common:selection.count', { count: selection.count })}
            </span>
          </div>
        )}
      </AppDialogHeader>
      <AppDialogBody className="p-0 sm:p-0">
        {items.length === 0 && <ListMessage icon={icon ?? Package} title={t('sync.empty')} />}
        <ul className="divide-y">
          {items.map(item => (
            <li key={item.id}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-muted/50 sm:px-6">
                <Checkbox
                  checked={selection.has(item.id)}
                  onCheckedChange={() => selection.toggle(item.id)}
                  disabled={running !== null}
                />
                <Picture src={item.image} size={36} icon={icon} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.name}</span>
                  {item.details.map((line, index) => (
                    <span key={index} className="block truncate text-xs text-muted-foreground tabular-nums">{line}</span>
                  ))}
                </span>
                <Badge variant={item.exists ? 'secondary' : 'default'}>
                  {item.exists ? t('sync.exists') : t('sync.new')}
                </Badge>
              </label>
            </li>
          ))}
        </ul>
      </AppDialogBody>
      <AppDialogFooter>
        {allButton}
        <Button
          loading={running === 'selected'}
          disabled={selection.count === 0 || running !== null}
          onClick={takeSelected}
        >
          {t('sync.syncSelected', { value: selection.count })}
        </Button>
      </AppDialogFooter>
    </AppDialog>
  );
}
