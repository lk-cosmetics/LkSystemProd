/**
 * The actions on the ticked orders, with the popups they need. Shared by the
 * Orders page and My Orders; the buttons follow the user's permissions, and the
 * server checks every order again.
 */
import { useState } from 'react';
import { Ban, ChevronDown, Store, Trash2, Truck, User, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { AppDialog } from '@/components/common/AppDialog';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { SelectionBar } from '@/components/common/SelectionBar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SearchSelect } from '@/components/ui/search-select';
import { Textarea } from '@/components/ui/textarea';
import { hasPermission } from '@/hooks/useAuth';
import type { RowSelection } from '@/hooks/useRowSelection';
import { orderService, type BulkOrderAction } from '@/services/order.service';
import { useAuthStore } from '@/store/authStore';
import type { AssignableEmployee, OrderListItem, SalesChannel } from '@/types';
import { apiErrorMessage } from '@/utils/apiError';
import { toastBulkResult } from '@/utils/bulkResult';
import { FormField } from '@/components/common/FormField';

const DONE_KEYS = {
  submit_delivery: 'sentToDelivery',
  send_to_pos: 'sentToPos',
  cancel: 'cancelled',
  delete: 'deleted',
  assign: 'assigned',
  auto_assign: 'autoAssigned',
  unassign: 'unassigned',
} as const satisfies Record<BulkOrderAction, string>;

/** Confirmed orders that are not on their way yet: the only ones that can be routed. */
const canRoute = (order: OrderListItem) => order.status === 'confirmed' && !order.delivery_reference;

export function OrderBulkBar({ orders, selection, channels, onDone, assign, canDelete = false }: {
  /** The rows on screen. */
  orders: OrderListItem[];
  selection: RowSelection;
  channels: SalesChannel[];
  /** An action went through: refresh the list. */
  onDone: () => void;
  /** Managers: hand the ticked orders over to employees. */
  assign?: { employees: AssignableEmployee[]; onAssigned: () => void };
  canDelete?: boolean;
}) {
  const { t } = useTranslation(['orders', 'common']);
  const user = useAuthStore(s => s.user);
  const canSendToPos = hasPermission(user, 'send_to_pos_orders');
  const canSendToDelivery = hasPermission(user, 'send_to_delivery_orders');
  const canCancel = hasPermission(user, 'cancel_orders_lifecycle');

  const [busy, setBusy] = useState(false);
  // The text of the popup is kept apart from `popupOpen`: it must not change
  // while the popup fades out, when nothing is ticked any more.
  const [popup, setPopup] = useState<{ action: 'send_to_pos' | 'cancel' | 'delete'; count: number }>({ action: 'cancel', count: 0 });
  const [popupOpen, setPopupOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [destination, setDestination] = useState('');
  const [destinations, setDestinations] = useState<SalesChannel[]>([]);

  const selected = orders.filter(order => selection.has(order.id) && !order.is_deleted);
  const posOrders = selected.filter(order => canRoute(order) && !order.sent_to_pos_at);
  const deliveryIds = selected.filter(order => canRoute(order) && !order.in_store_pickup).map(order => order.id);

  const run = async (
    action: BulkOrderAction,
    ids: number[],
    options?: { pos_sales_channel?: number; reason?: string; employee_id?: number },
  ) => {
    if (ids.length === 0 || busy) return;
    setBusy(true);
    try {
      const response = await orderService.bulkAction(action, ids, options);
      selection.clear();
      onDone();
      toastBulkResult(response, count => t(`bulk.done.${DONE_KEYS[action]}` as const, { count }));
    } catch (err) {
      toast.error(apiErrorMessage(err, { fallback: t('bulk.failed') }), { duration: 8000 });
    } finally {
      setBusy(false);
    }
  };

  const openPopup = (action: typeof popup.action, count: number) => {
    setReason('');
    setDestination('');
    setDestinations([]);
    setPopup({ action, count });
    setPopupOpen(true);
  };

  const openPos = async () => {
    openPopup('send_to_pos', posOrders.length);
    // An order may go to any active channel of its own brand: ask for one order
    // of each brand, and merge the answers.
    const onePerBrand = new Map<number, number>();
    posOrders.forEach(order => {
      if (order.brand != null && !onePerBrand.has(order.brand)) onePerBrand.set(order.brand, order.id);
    });
    try {
      const lists = await Promise.all([...onePerBrand.values()].map(id => orderService.getPosDestinations(id)));
      setDestinations([...new Map(lists.flat().map(channel => [channel.id, channel])).values()]);
    } catch {
      setDestinations([]);
    }
  };
  const destinationOptions = (destinations.length ? destinations : channels.filter(channel => channel.is_active))
    .map(channel => ({ value: String(channel.id), label: channel.name }));

  const submitPopup = async () => {
    if (popup.action === 'send_to_pos') {
      await run('send_to_pos', posOrders.map(order => order.id), { pos_sales_channel: Number(destination) });
    } else {
      await run(popup.action, selection.ids, { reason: reason.trim() || undefined });
    }
    setPopupOpen(false);
  };
  const deleting = popup.action === 'delete';

  const assignTo = async (employeeId?: number) => {
    if (employeeId === undefined) await run('auto_assign', selection.ids);
    else await run('assign', selection.ids, { employee_id: employeeId });
    assign?.onAssigned();
  };

  return (
    <>
      <SelectionBar count={selection.count} busy={busy} onClear={selection.clear}>
        {canSendToPos && (
          <Button
            size="sm" variant="outline" icon={Store}
            disabled={busy || posOrders.length === 0}
            title={posOrders.length === 0 ? t('bulk.posOnlyHint') : undefined}
            onClick={openPos}
          >
            {t('bulk.pos')}
            {posOrders.length > 0 && <span className="tabular-nums">({posOrders.length})</span>}
          </Button>
        )}
        {canSendToDelivery && (
          <Button
            size="sm" variant="outline" icon={Truck}
            disabled={busy || deliveryIds.length === 0}
            title={deliveryIds.length === 0 ? t('bulk.deliveryOnlyHint') : undefined}
            onClick={() => run('submit_delivery', deliveryIds)}
          >
            {t('bulk.delivery')}
            {deliveryIds.length > 0 && <span className="tabular-nums">({deliveryIds.length})</span>}
          </Button>
        )}
        {assign && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" icon={Users} disabled={busy} className="max-sm:grow">
                {t('bulk.assign')}
                <ChevronDown className="opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-72 w-56 overflow-y-auto">
              <DropdownMenuItem onClick={() => assignTo()}>
                <Users /> {t('bulk.autoAssignBalanced')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                {t('bulk.assignAllTo')}
              </DropdownMenuLabel>
              {assign.employees.length === 0 && (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">{t('assignment.noEmployees')}</div>
              )}
              {assign.employees.map(employee => (
                <DropdownMenuItem key={employee.id} onClick={() => assignTo(employee.id)}>
                  <User />
                  <span className="truncate">{employee.name}</span>
                  <span className="ml-auto text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                    {t('assignment.openCount', { count: employee.open_orders })}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {canCancel && (
          <Button size="sm" variant="outline" icon={Ban} disabled={busy} onClick={() => openPopup('cancel', selection.count)}>
            {t('common:actions.cancel')}
          </Button>
        )}
        {canDelete && (
          <Button
            size="sm" variant="outline" icon={Trash2} disabled={busy}
            className="text-destructive hover:text-destructive"
            onClick={() => openPopup('delete', selection.count)}
          >
            {t('common:actions.delete')}
          </Button>
        )}
      </SelectionBar>

      <AppDialog
        open={popupOpen && popup.action === 'send_to_pos'}
        onOpenChange={setPopupOpen}
        size="sm"
        busy={busy}
        title={t('bulk.posDialog.title', { count: popup.count })}
        description={t('bulk.posDialog.description')}
        footer={
          <>
            <Button variant="outline" onClick={() => setPopupOpen(false)} disabled={busy}>{t('common:actions.cancel')}</Button>
            <Button icon={Store} loading={busy} onClick={submitPopup} disabled={busy || !destination || posOrders.length === 0}>
              {t('bulk.posDialog.submit')}
            </Button>
          </>
        }
      >
        <FormField
          label={t('bulk.posDialog.location')}
          error={destinationOptions.length === 0 ? t('bulk.posDialog.none') : undefined}
        >
          {id => (
            <SearchSelect
              id={id}
              value={destination}
              onChange={setDestination}
              options={destinationOptions}
              placeholder={t('bulk.posDialog.choose')}
              disabled={busy}
            />
          )}
        </FormField>
      </AppDialog>

      <ConfirmDialog
        open={popupOpen && popup.action !== 'send_to_pos'}
        onOpenChange={setPopupOpen}
        title={deleting
          ? t('bulk.deleteDialog.title', { count: popup.count })
          : t('bulk.cancelDialog.title', { count: popup.count })}
        description={deleting ? t('bulk.deleteDialog.description') : t('bulk.cancelDialog.description')}
        cancelLabel={t('bulk.keepOrders')}
        confirmLabel={deleting ? t('bulk.deleteDialog.submit') : t('bulk.cancelDialog.submit')}
        icon={deleting ? Trash2 : Ban}
        destructive={deleting}
        busy={busy}
        onConfirm={submitPopup}
      >
        <FormField label={t('bulk.reasonOptional')}>
          {id => (
            <Textarea
              id={id}
              value={reason}
              onChange={e => setReason(e.target.value)}
              rows={2}
              placeholder={deleting ? t('bulk.deleteDialog.placeholder') : t('bulk.cancelDialog.placeholder')}
              disabled={busy}
            />
          )}
        </FormField>
      </ConfirmDialog>
    </>
  );
}
