/**
 * OrderDetailController — the shared order-detail popup experience.
 *
 * Owns the full detail session: the `OrderDetailDialog` plus every sub-dialog it
 * can spawn (SendToPOS, Packaging, Return, Logs, Move back, Take-over,
 * Stock-warning), the working-lock lifecycle (acquire-on-open, heartbeat,
 * take-over, release), the edit form + product loading, and ALL lifecycle
 * handlers — with the dialog's own per-button loading (`activeAction` +
 * `mutatingOrder`). Success feedback is a toast; dialogs are only for decisions.
 *
 * It reuses the exact same dialog components as the Order Management page, so
 * the popup is identical on every page that mounts it. Permissions are derived
 * from the current user, so the same controller naturally shows a manager's full
 * action set or an employee's subset — no per-page branching.
 *
 * Usage (imperative): keep a ref and call `ref.current.open(orderId)`.
 *   const ctrl = useRef<OrderDetailControllerHandle>(null);
 *   <OrderDetailController ref={ctrl} channels={channels} onChanged={refresh} />
 *   // row click: ctrl.current?.open(order.id)
 */

import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState,
} from 'react';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { toast } from 'sonner';

import { orderService } from '@/services/order.service';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/hooks/useAuth';
import type {
  OrderDetail, OrderEditLineInput, OrderEditRequest,
  OrderLogEntry, OrderStatus, SalesChannel,
} from '@/types';
import type { ReturnLineCondition } from '@/services/order.service';

import {
  OrderDetailDialog, SendToPOSDialog, PackagingDialog, ReturnDialog, LogsDialog,
} from './OrderDialogs';
import { OrderMoveBackDialog, type MoveBackOrder } from './OrderMoveBackDialog';
import { getMissingStock, type MissingStockLine } from './orderStock';
import { orderStatusLabel } from './orderStatusBadges';
import { useBrandProducts } from './useBrandProducts';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

export interface OrderDetailControllerHandle {
  /** Open the detail popup on an order (acquires the working lock). */
  open: (id: number, options?: { edit?: boolean }) => void;
  /** Show an order's activity log WITHOUT opening (or locking) the detail. */
  openLogs: (id: number, orderNumber?: string) => void;
  /* Row shortcuts: each loads what it needs without opening/locking the detail. */
  /** Pick a POS location for a confirmed order. */
  openSendPOS: (id: number) => void;
  /** Send to the courier — with the same missing-stock review as the detail. */
  sendToDelivery: (id: number) => void;
  /** Classify each returned item. */
  openReturn: (order: number | OrderDetail) => void;
  /** Pack an order already sent to the courier. */
  openPackaging: (order: OrderDetail, warnings?: string[]) => void;
  /** Audited "Move back / Reopen" (manual_status_override). */
  openMoveBack: (order: MoveBackOrder) => void;
}

export interface OrderDetailControllerProps {
  /** Sales channels for brand lookups in edit/packaging product loads. */
  channels: SalesChannel[];
  /** Called after any mutation so the host list refreshes (silently). */
  onChanged?: () => void | Promise<void>;
  /** Called when the popup fully closes (lock already released). */
  onClose?: () => void;
  /** Manager hosts can clear an active customer search when a billing edit
   *  changes the customer identity (so the row doesn't vanish from a filter). */
  onCustomerIdentityChanged?: () => void;
  /** Optional: reports when the popup is open or busy, so the host can pause
   *  auto-refresh. Fires true while a mutation, load, or any sub-dialog is up. */
  onBusyChange?: (busy: boolean) => void;
}

/** Self-contained error → message extractor (no host coupling). */
function extractErrorMessage(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: unknown } } | null)?.response?.data;
  if (typeof data === 'string' && data) return data;
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    const direct = d.detail ?? d.message ?? d.error;
    if (typeof direct === 'string' && direct) return direct;
    for (const v of Object.values(d)) {
      if (typeof v === 'string' && v) return v;
      if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
    }
  }
  return error instanceof Error ? error.message : fallback;
}

const CONFIRMED_STAGE = ['confirmed', 'packaging', 'done'];

function OrderDetailControllerInner(
  { channels, onChanged, onClose, onCustomerIdentityChanged, onBusyChange }: OrderDetailControllerProps,
  ref: React.Ref<OrderDetailControllerHandle>,
) {
  const { t } = useTranslation(['orders', 'common']);
  const user = useAuthStore(s => s.user);

  /* ── detail / edit state ─── */
  const [viewOrder, setViewOrder] = useState<OrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editLockToken, setEditLockToken] = useState('');
  const [lockedByOther, setLockedByOther] = useState<{ user_name: string; user_id: number | null } | null>(null);
  const [takeoverInfo, setTakeoverInfo] = useState<{ orderId: number; userName: string } | null>(null);
  const lockRef = useRef<{ orderId: number; token: string } | null>(null);
  const [editForm, setEditForm] = useState<OrderEditRequest | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [mutatingOrder, setMutatingOrder] = useState(false);
  // Synchronous guard so a double click can never submit the same action twice.
  const busyRef = useRef(false);
  const [actionFailures, setActionFailures] = useState<Record<number, number>>({});
  const bumpActionFailure = (id: number) =>
    setActionFailures(prev => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
  const resetActionFailure = (id: number) =>
    setActionFailures(prev => (prev[id] ? { ...prev, [id]: 0 } : prev));
  const [stockWarn, setStockWarn] = useState<{ title: string; items: MissingStockLine[]; onProceed: () => void } | null>(null);
  const [logsDialog, setLogsDialog] = useState(false);
  const [logsOrderNumber, setLogsOrderNumber] = useState<string | undefined>(undefined);
  const [orderLogs, setOrderLogs] = useState<OrderLogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const logsRequestRef = useRef(0);
  const [sendPOSDialog, setSendPOSDialog] = useState(false);
  const [sendPOSOrder, setSendPOSOrder] = useState<OrderDetail | null>(null);
  const [selectedPOSChannel, setSelectedPOSChannel] = useState('');
  const [posDestinations, setPosDestinations] = useState<SalesChannel[]>([]);
  const [sendingPOS, setSendingPOS] = useState(false);
  const [packagingDialogOpen, setPackagingDialogOpen] = useState(false);
  const [packagingDialogOrder, setPackagingDialogOrder] = useState<OrderDetail | null>(null);
  const [packagingDialogWarnings, setPackagingDialogWarnings] = useState<string[]>([]);
  const [returnOrder, setReturnOrder] = useState<OrderDetail | null>(null);
  const [returnDialogOpen, setReturnDialogOpen] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [moveBackOrder, setMoveBackOrder] = useState<MoveBackOrder | null>(null);

  /* ── permissions (same codenames as Order Management; user-scoped) ─── */
  const canUpdateUnconfirmedOrders = hasPermission(user, 'update_unconfirmed_orders');
  const canUpdateConfirmedOrders = hasPermission(user, 'update_confirmed_orders');
  const canConfirmOrders = hasPermission(user, 'confirm_orders');
  const canDelayOrders = hasPermission(user, 'delay_orders');
  const canCancelOrders = hasPermission(user, 'cancel_orders_lifecycle');
  const canSendToPos = hasPermission(user, 'send_to_pos_orders');
  const canValidatePos = hasPermission(user, 'validate_pos_orders');
  const canSendToDelivery = hasPermission(user, 'send_to_delivery_orders');
  const canProcessReturn = hasPermission(user, 'process_return_orders');
  const canPackageOrders = canUpdateConfirmedOrders;
  const canSoftDelete = hasPermission(user, 'soft_delete_orders');
  const canRestoreDeleted = hasPermission(user, 'restore_soft_deleted_orders');
  const canManualOverride = hasPermission(user, 'manual_status_override');
  const canViewInvoices = hasPermission(user, 'view_invoices');
  const canEditInvoiceNumbers = hasPermission(user, 'edit_invoice_numbers');
  const canEditStatus = (status: string) =>
    (CONFIRMED_STAGE.includes(status) ? canUpdateConfirmedOrders : canUpdateUnconfirmedOrders);

  const notify = useCallback((msg: string) => { toast.success(msg); }, []);
  const fail = useCallback((err: unknown, fallback: string) => {
    toast.error(extractErrorMessage(err, fallback), { duration: 8000 });
  }, []);
  // Refresh the host list in the background — never blocks the popup.
  const refreshHost = useCallback(() => { void Promise.resolve(onChanged?.()).catch(() => undefined); }, [onChanged]);

  /** Run one mutation at a time; resolves false when another one is running. */
  const withBusy = useCallback(async (fn: () => Promise<boolean>): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setMutatingOrder(true);
    try {
      return await fn();
    } finally {
      busyRef.current = false;
      setMutatingOrder(false);
    }
  }, []);

  /* ── products (cached per brand) ─── */
  const brandOf = (order: OrderDetail | null) =>
    order ? (order.brand ?? channels.find(c => c.id === order.sales_channel)?.brand ?? null) : null;
  const detailBrandId = brandOf(viewOrder);
  const packagingProducts = useBrandProducts(detailBrandId, 'packaging', !!viewOrder);
  const editProducts = useBrandProducts(detailBrandId, 'sellable', editMode && !!viewOrder);
  const packagingDialogProducts = useBrandProducts(brandOf(packagingDialogOrder), 'packaging', packagingDialogOpen);

  /* ── edit form snapshot (pure) ─── */
  const buildEditForm = (detail: OrderDetail): OrderEditRequest => {
    const customerLines = detail.customer_lines ?? detail.lines.filter(line => line.product_type !== 'packaging_item');
    return {
      lines: customerLines.map((l): OrderEditLineInput => ({
        id: l.id, product: l.product, product_name: l.product_name,
        barcode: l.barcode, quantity: l.quantity, unit_price: l.unit_price,
      })),
      discount_type: detail.discount_type,
      discount_value: detail.discount_value,
      delivery_fee: parseFloat(detail.delivery_fee) > 0 ? detail.delivery_fee : detail.shipping_total,
      customer_note: detail.customer_note,
      internal_note: detail.internal_note,
      billing_first_name: detail.billing_first_name,
      billing_last_name: detail.billing_last_name,
      billing_company: detail.billing_company,
      billing_email: detail.billing_email,
      billing_phone: detail.billing_phone,
      billing_address_1: detail.billing_address_1,
      billing_address_2: detail.billing_address_2,
      billing_city: detail.billing_city,
      billing_state: detail.billing_state,
      billing_postcode: detail.billing_postcode,
      billing_country: detail.billing_country,
      shipping_first_name: detail.shipping_first_name,
      shipping_last_name: detail.shipping_last_name,
      shipping_phone: detail.shipping_phone,
      shipping_address_1: detail.shipping_address_1,
      shipping_city: detail.shipping_city,
      shipping_state: detail.shipping_state,
      shipping_postcode: detail.shipping_postcode,
      shipping_country: detail.shipping_country,
    };
  };

  /* ── open / lock ─── */
  const openDetail = useCallback(async (id: number, options: { edit?: boolean } = {}) => {
    setDetailLoading(true);
    // Release any lock we still hold on a DIFFERENT order before acquiring a new
    // one, so switching orders never abandons a lock until its 90s TTL. Read the
    // live lockRef (not this callback's captured state) to avoid a stale token.
    const prior = lockRef.current;
    if (prior && prior.orderId !== id) {
      orderService.releaseEditLock(prior.orderId, prior.token).catch(() => undefined);
    }
    try {
      let lockResult: Awaited<ReturnType<typeof orderService.acquireEditLock>> | null = null;
      let heldBy: { user_name?: string | null; user_id?: number | null } | null = null;
      try {
        lockResult = await orderService.acquireEditLock(id, false);
      } catch (err: unknown) {
        const response = (err as { response?: { status?: number; data?: { lock?: { user_name?: string | null; user_id?: number | null } } } }).response;
        if (response?.status === 409) {
          heldBy = response.data?.lock ?? null;
        }
      }
      const detail = lockResult?.order ?? await orderService.getById(id);
      setViewOrder(detail);
      setEditForm(buildEditForm(detail));
      // "Edit order" opens straight in edit mode when we hold the lock and may edit.
      setEditMode(!!(options.edit && lockResult && !detail.is_deleted && canEditStatus(detail.status)));
      if (lockResult) {
        setEditLockToken(lockResult.lock.token);
        setLockedByOther(null);
      } else {
        setEditLockToken('');
        setLockedByOther({ user_name: heldBy?.user_name || '', user_id: heldBy?.user_id ?? null });
      }
    } catch (err) {
      console.error('Failed to load order detail', err);
      fail(err, t('detail.loadFailed'));
    } finally {
      setDetailLoading(false);
    }
  }, [fail, t, canUpdateConfirmedOrders, canUpdateUnconfirmedOrders]);

  const closeDetail = useCallback(() => {
    if (viewOrder && editLockToken) {
      orderService.releaseEditLock(viewOrder.id, editLockToken).catch(() => undefined);
    }
    setEditLockToken('');
    setLockedByOther(null);
    setViewOrder(null);
    setDetailLoading(false);
    setEditMode(false);
    onClose?.();
  }, [viewOrder, editLockToken, onClose]);

  const loadLogs = useCallback(async (id: number, orderNumber?: string) => {
    const requestId = ++logsRequestRef.current;
    setLogsOrderNumber(orderNumber);
    setOrderLogs([]); // never show the previous order's history
    setLoadingLogs(true);
    setLogsDialog(true);
    try {
      const logs = await orderService.getLogs(id);
      if (requestId === logsRequestRef.current) setOrderLogs(logs);
    } catch (err) {
      if (requestId !== logsRequestRef.current) return;
      fail(err, t('detail.logsFailed'));
      setLogsDialog(false);
    } finally {
      if (requestId === logsRequestRef.current) setLoadingLogs(false);
    }
  }, [fail, t]);

  // Latest row-shortcut implementations (declared further down) for the handle.
  const shortcutsRef = useRef<Omit<OrderDetailControllerHandle, 'open' | 'openLogs'> | null>(null);

  useImperativeHandle(ref, () => ({
    open: (id: number, options?: { edit?: boolean }) => { void openDetail(id, options); },
    openLogs: (id: number, orderNumber?: string) => { void loadLogs(id, orderNumber); },
    openSendPOS: id => shortcutsRef.current?.openSendPOS(id),
    sendToDelivery: id => shortcutsRef.current?.sendToDelivery(id),
    openReturn: order => shortcutsRef.current?.openReturn(order),
    openPackaging: (order, warnings) => shortcutsRef.current?.openPackaging(order, warnings),
    openMoveBack: order => shortcutsRef.current?.openMoveBack(order),
  }), [openDetail, loadLogs]);

  const takeOverLock = async (id: number) => {
    try {
      const lockResult = await orderService.acquireEditLock(id, true);
      if (lockResult.order) {
        setViewOrder(lockResult.order);
        setEditForm(buildEditForm(lockResult.order));
      }
      setEditLockToken(lockResult.lock.token);
      setLockedByOther(null);
    } catch (err) {
      fail(err, t('detail.takeOverFailed'));
    }
  };

  const handleEditModeChange = (enabled: boolean) => {
    if (!viewOrder) return;
    setEditMode(enabled);
  };

  // Keep the lock alive while the popup is open; a genuine takeover by another
  // user drops us to read-only. Transient errors self-heal on the next tick.
  useEffect(() => {
    if (!viewOrder || !editLockToken) return undefined;
    const timer = window.setInterval(async () => {
      try {
        await orderService.heartbeatEditLock(viewOrder.id, editLockToken);
      } catch (err: unknown) {
        const response = (err as {
          response?: { status?: number; data?: { lock?: { user_id?: number | null; user_name?: string | null; locked?: boolean } } };
        }).response;
        const lock = response?.data?.lock;
        const takenOverByOther =
          response?.status === 409 && lock?.locked === true && lock?.user_id != null && lock.user_id !== user?.id;
        if (!takenOverByOther) return;
        setEditLockToken('');
        setEditMode(false);
        setLockedByOther({ user_name: lock?.user_name || '', user_id: lock?.user_id ?? null });
        toast.warning(t('detail.takenOver', { name: lock?.user_name || t('lock.anotherUser') }), { duration: 8000 });
      }
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [editLockToken, viewOrder?.id, user?.id, t]);

  useEffect(() => {
    lockRef.current = viewOrder && editLockToken ? { orderId: viewOrder.id, token: editLockToken } : null;
  }, [editLockToken, viewOrder?.id]);

  useEffect(() => {
    const release = () => {
      const l = lockRef.current;
      if (l) orderService.releaseEditLock(l.orderId, l.token).catch(() => undefined);
    };
    window.addEventListener('beforeunload', release);
    return () => {
      window.removeEventListener('beforeunload', release);
      release();
    };
  }, []);

  /* ── edit handlers ─── */
  const updateEditLine = useCallback((index: number, key: 'quantity' | 'unit_price', value: string) => {
    setEditForm(prev => {
      if (!prev) return prev;
      const lines = [...prev.lines];
      const cur = lines[index];
      if (!cur) return prev;
      if (key === 'quantity') {
        const qty = Number(value);
        lines[index] = { ...cur, quantity: Number.isFinite(qty) && qty > 0 ? qty : 1 };
      } else {
        lines[index] = { ...cur, unit_price: String(value || '0.00') };
      }
      return { ...prev, lines };
    });
  }, []);

  const editProductList = editProducts.products;
  const updateEditLineProduct = useCallback((index: number, selectedValue: string) => {
    setEditForm(prev => {
      if (!prev) return prev;
      const lines = [...prev.lines];
      const cur = lines[index];
      if (!cur) return prev;
      if (selectedValue === '__manual__') {
        lines[index] = {
          ...cur, product: null, product_name: cur.product_name ?? '',
          quantity: cur.quantity || 1, unit_price: cur.unit_price || '0.00', barcode: cur.barcode || '',
        };
        return { ...prev, lines };
      }
      const pid = Number(selectedValue);
      const selectedProduct = editProductList.find(x => x.id === pid);
      if (!selectedProduct) return prev;
      const dupIndex = lines.findIndex((l, i) => i !== index && l.product === selectedProduct.id);
      if (dupIndex !== -1) {
        const addQty = cur.quantity || 1;
        const merged = lines.map((l, i) => (i === dupIndex ? { ...l, quantity: (l.quantity || 1) + addQty } : l));
        merged.splice(index, 1);
        return { ...prev, lines: merged };
      }
      lines[index] = {
        ...cur, product: selectedProduct.id, product_name: selectedProduct.name,
        barcode: selectedProduct.barcode || cur.barcode || '', quantity: cur.quantity || 1,
        unit_price: String(selectedProduct.sales_price || cur.unit_price || '0.00'),
      };
      return { ...prev, lines };
    });
  }, [editProductList]);

  const handleAddLine = useCallback(() => {
    setEditForm(prev => prev ? {
      ...prev, lines: [...prev.lines, { product: null, product_name: '', barcode: '', quantity: 1, unit_price: '0.00' }],
    } : prev);
  }, []);

  const handleRemoveLine = useCallback((index: number) => {
    setEditForm(prev => {
      if (!prev || prev.lines.length <= 1) return prev;
      return { ...prev, lines: prev.lines.filter((_, i) => i !== index) };
    });
  }, []);

  const handleSaveEdit = async () => {
    if (!viewOrder || !editForm || savingEdit) return;
    if (editForm.lines.some(l => !l.product && !(l.product_name ?? '').trim())) {
      fail(null, t('detail.lineNeedsProduct'));
      return;
    }
    setSavingEdit(true);
    try {
      const payload: OrderEditRequest = {
        ...editForm,
        discount_type: editForm.discount_type ?? 'NONE',
        discount_value: editForm.discount_value ?? '0.00',
        lines: editForm.lines.map(l => ({
          id: l.id, product: l.product, product_name: l.product_name, barcode: l.barcode,
          quantity: Number(l.quantity) > 0 ? Number(l.quantity) : 1, unit_price: String(l.unit_price ?? '0'),
        })),
      };
      const customerIdentityChanged = (
        (payload.billing_first_name ?? '') !== (viewOrder.billing_first_name ?? '')
        || (payload.billing_last_name ?? '') !== (viewOrder.billing_last_name ?? '')
        || (payload.billing_email ?? '') !== (viewOrder.billing_email ?? '')
        || (payload.billing_phone ?? '') !== (viewOrder.billing_phone ?? '')
      );
      const updated = await orderService.editOrder(viewOrder.id, payload);
      setViewOrder(updated);
      setEditMode(false);
      if (customerIdentityChanged) {
        // A manager host clears its customer search so the row stays visible;
        // every host still refreshes its list so the edit shows immediately.
        onCustomerIdentityChanged?.();
      }
      refreshHost();
      notify(t('detail.updated'));
    } catch (err) {
      fail(err, t('detail.updateFailed'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSoftDelete = (reason: string) => withBusy(async () => {
    if (!viewOrder) return false;
    try {
      await orderService.softDelete(viewOrder.id, reason || 'Deleted from order detail');
      notify(t('detail.deleted', { number: viewOrder.order_number }));
      closeDetail(); // releases our lock
      refreshHost();
      return true;
    } catch (err) {
      fail(err, t('detail.deleteFailed'));
      return false;
    }
  });

  const handleRestoreOrder = () => withBusy(async () => {
    if (!viewOrder) return false;
    try {
      const restored = await orderService.restore(viewOrder.id);
      setViewOrder(restored);
      refreshHost();
      notify(t('detail.restored'));
      return true;
    } catch (err) {
      fail(err, t('detail.restoreFailed'));
      return false;
    }
  });

  const handleCreateInvoice = async () => {
    if (!viewOrder) return;
    setMutatingOrder(true);
    try {
      const updated = await orderService.createInvoice(viewOrder.id);
      setViewOrder(updated);
      refreshHost();
    } catch (err) {
      fail(err, t('detail.invoiceFailed'));
      throw err; // keeps the invoice preview closed; the dialog swallows it
    } finally {
      setMutatingOrder(false);
    }
  };

  const handleUpdateInvoice = async (payload: Parameters<typeof orderService.updateInvoice>[1]) => {
    if (!viewOrder) return;
    const updated = await orderService.updateInvoice(viewOrder.id, payload);
    setViewOrder(updated);
    refreshHost();
  };

  const handleOpenLogs = () => {
    if (!viewOrder) return;
    void loadLogs(viewOrder.id, viewOrder.order_number);
  };

  /* ── order outcome handlers ─── */
  const handleConfirmOrder = (id: number) => withBusy(async () => {
    try {
      const updated = await orderService.confirmOrder(id);
      setViewOrder(updated);
      resetActionFailure(id);
      refreshHost();
      notify(t('detail.confirmed'));
      return true;
    } catch (err) {
      bumpActionFailure(id);
      fail(err, t('detail.confirmFailed'));
      return false;
    }
  });

  const handleNotAnswered = (id: number) => withBusy(async () => {
    try {
      const updated = await orderService.markNotAnswered(id);
      setViewOrder(updated);
      refreshHost();
      const attempts = updated.not_answered_attempts ?? 0;
      notify(attempts >= 3
        ? t('detail.noAnswerLimit', { count: attempts })
        : t('detail.noAnswerRecorded', { count: attempts }));
      return true;
    } catch (err) {
      fail(err, t('detail.noAnswerFailed'));
      return false;
    }
  });

  const handleDelayOrder = (id: number, data: { delay_date: string; delay_reason: string; note?: string }) =>
    withBusy(async () => {
      try {
        const updated = await orderService.delayOrder(id, data);
        setViewOrder(updated);
        resetActionFailure(id);
        refreshHost();
        notify(t('detail.delayed'));
        return true;
      } catch (err) {
        bumpActionFailure(id);
        fail(err, t('detail.delayFailed'));
        return false;
      }
    });

  const handleRestoreDelayed = (id: number) => withBusy(async () => {
    try {
      const updated = await orderService.restoreDelayed(id);
      setViewOrder(updated);
      refreshHost();
      notify(t('detail.restoredDelayed'));
      return true;
    } catch (err) {
      fail(err, t('detail.restoreDelayedFailed'));
      return false;
    }
  });

  const handleCancelOrder = (id: number, data: { cancellation_reason: string; note?: string }) =>
    withBusy(async () => {
      try {
        const updated = await orderService.cancelOrder(id, data);
        setViewOrder(updated);
        refreshHost();
        notify(t('detail.cancelled'));
        return true;
      } catch (err) {
        fail(err, t('detail.cancelFailed'));
        return false;
      }
    });

  const runLifecycleAction = (
    action: () => Promise<unknown>,
    success: string,
    fallbackError?: string,
  ) => withBusy(async () => {
    try {
      const result = await action();
      if (result && typeof result === 'object' && 'id' in result) {
        const updated = result as OrderDetail;
        setViewOrder(current => (current && current.id === updated.id ? updated : current));
      }
      refreshHost();
      notify(success);
      return true;
    } catch (err) {
      fail(err, fallbackError ?? t('detail.actionFailed'));
      return false;
    }
  });

  const handleValidatePos = (id: number) =>
    runLifecycleAction(
      () => orderService.validatePOS(id),
      t('detail.posValidated'),
      t('detail.posValidateFailed'),
    );

  /* ── manager override: move back / reopen ─── */
  const handleMoveBack = async (order: MoveBackOrder, target: OrderStatus, reason: string) =>
    withBusy(async () => {
      try {
        const updated = await orderService.manualTransition(order.id, target, reason);
        setViewOrder(current => (current && current.id === updated.id ? updated : current));
        refreshHost();
        notify(t('detail.movedTo', { number: order.order_number, status: orderStatusLabel(updated.status) }));
        return true;
      } catch (err) {
        fail(err, t('detail.moveBackFailed'));
        return false;
      }
    });

  /* ── send to POS ─── */
  const openSendPOSDialog = async (order: OrderDetail) => {
    setSendingPOS(false);
    setSelectedPOSChannel('');
    setPosDestinations([]);
    setSendPOSOrder(order);
    setSendPOSDialog(true);
    try {
      // Offer every active same-brand channel as a destination (backend re-checks).
      const dests = await orderService.getPosDestinations(order.id);
      setPosDestinations(dests);
    } catch (err) {
      setSendPOSDialog(false);
      fail(err, t('detail.posLocationsFailed'));
    }
  };

  const handleSendPOS = async () => {
    if (!sendPOSOrder || !selectedPOSChannel || sendingPOS) return;
    setSendingPOS(true);
    try {
      const updated = await orderService.sendToPOS(sendPOSOrder.id, Number(selectedPOSChannel));
      const destination = posDestinations.find(c => String(c.id) === selectedPOSChannel)?.name;
      setSendPOSDialog(false);
      setSendPOSOrder(null);
      setSelectedPOSChannel('');
      if (viewOrder?.id === updated.id) setViewOrder(updated);
      refreshHost();
      notify(destination
        ? t('detail.sentToPos', { destination })
        : t('detail.sentToPosDefault'));
    } catch (err) {
      fail(err, t('detail.sendToPosFailed'));
    } finally {
      setSendingPOS(false);
    }
  };

  /* ── delivery + stock guard ─── */
  const handleSubmitDelivery = (id: number, force = false) => withBusy(async () => {
    try {
      await orderService.submitDelivery(id, { force });
      const detail = await orderService.getById(id);
      if (viewOrder?.id === id) setViewOrder(detail);
      refreshHost();
      if (canPackageOrders) {
        if (viewOrder?.id === id && editLockToken) {
          orderService.releaseEditLock(id, editLockToken).catch(() => undefined);
          setEditLockToken('');
        }
        setViewOrder(null);
        setDetailLoading(false);
        setEditMode(false);
        setPackagingDialogWarnings([]);
        setPackagingDialogOrder(detail);
        setPackagingDialogOpen(true);
        notify(t('detail.sentToDeliveryPackNow'));
      } else {
        notify(t('detail.sentToDelivery'));
      }
      return true;
    } catch (err) {
      fail(err, t('detail.sendToDeliveryFailed'));
      return false;
    }
  });

  const guardStock = (order: OrderDetail | null | undefined, title: string, run: (forced: boolean) => void) => {
    const missing = order ? getMissingStock(order) : [];
    if (missing.length > 0) {
      setStockWarn({ title, items: missing, onProceed: () => run(true) });
    } else {
      run(false);
    }
  };
  const submitDeliveryWithStockGuard = (id: number) =>
    guardStock(
      viewOrder?.id === id ? viewOrder : null,
      t('detail.stockWarn.title'),
      forced => { void handleSubmitDelivery(id, forced); },
    );

  /* ── packaging popup ─── */
  const handlePackageFromDialog = (
    items: Array<{ product_id: number; quantity: number }>,
    allowUpdate: boolean,
  ) => withBusy(async () => {
    if (!packagingDialogOrder) return false;
    const targetId = packagingDialogOrder.id;
    try {
      const updated = await orderService.packageOrder(targetId, { packaging_items: items, allow_update: allowUpdate });
      if (viewOrder?.id === targetId) setViewOrder(updated);
      refreshHost();
      setPackagingDialogOpen(false);
      setPackagingDialogOrder(null);
      setPackagingDialogWarnings([]);
      notify(t('detail.packagingSaved'));
      return true;
    } catch (err) {
      fail(err, t('detail.packagingFailed'));
      return false;
    }
  });

  const handleUnpackageFromDialog = () => {
    if (!packagingDialogOrder) return;
    if (!window.confirm(t('detail.confirmUnpackage'))) return;
    const targetId = packagingDialogOrder.id;
    void withBusy(async () => {
      try {
        const updated = await orderService.unpackageOrder(targetId);
        if (viewOrder?.id === targetId) setViewOrder(updated);
        setPackagingDialogOrder(updated);
        refreshHost();
        notify(t('detail.packagingReversed'));
        return true;
      } catch (err) {
        fail(err, t('detail.unpackageFailed'));
        return false;
      }
    });
  };

  /* ── return ─── */
  const handleProcessReturn = async (orderOrId: number | OrderDetail) => {
    const id = typeof orderOrId === 'number' ? orderOrId : orderOrId.id;
    let detail = typeof orderOrId === 'number'
      ? (viewOrder && viewOrder.id === id ? viewOrder : null)
      : orderOrId;
    if (!detail) {
      try {
        detail = await orderService.getById(id);
      } catch (err) {
        fail(err, t('detail.returnLoadFailed'));
        return;
      }
    }
    setReturnError(null);
    setReturnOrder(detail);
    setReturnDialogOpen(true);
  };

  const handleConfirmReturn = (payload: {
    returnReason: string;
    returnType: 'RETURNED' | 'EXCHANGED' | 'DAMAGED' | 'MISSING' | 'OTHER';
    lineConditions: ReturnLineCondition[];
  }) => {
    if (!returnOrder) return;
    const targetId = returnOrder.id;
    void withBusy(async () => {
      try {
        const updated = await orderService.processReturn(targetId, payload);
        setViewOrder(current => (current && current.id === updated.id ? updated : current));
        refreshHost();
        // Close only on success, so a failed save keeps every item's classification.
        setReturnDialogOpen(false);
        setReturnOrder(null);
        setReturnError(null);
        notify(t('detail.returnSaved'));
        return true;
      } catch (err) {
        setReturnError(extractErrorMessage(err, t('detail.returnFailed')));
        return false;
      }
    });
  };

  const handlePackageOrder = (
    id: number,
    items: Array<{ product_id: number; quantity: number }>,
    allowUpdate: boolean,
  ) => runLifecycleAction(
    () => orderService.packageOrder(id, { packaging_items: items, allow_update: allowUpdate }),
    t('detail.packagingSaved'),
  );

  const handleUnpackageOrder = (id: number) => {
    if (!window.confirm(t('detail.confirmUnpackage'))) return;
    void runLifecycleAction(
      () => orderService.unpackageOrder(id),
      t('detail.packagingReversed'),
    );
  };

  /* ── row shortcuts (exposed on the handle) ─── */
  /** Load an order for a row shortcut — no lock, nothing opened. */
  const loadForShortcut = async (id: number, failure: string) => {
    if (viewOrder?.id === id) return viewOrder;
    try {
      return await orderService.getById(id);
    } catch (err) {
      fail(err, failure);
      return null;
    }
  };
  shortcutsRef.current = {
    openSendPOS: (id) => {
      void loadForShortcut(id, t('detail.posShortcutLoadFailed'))
        .then(detail => { if (detail) void openSendPOSDialog(detail); });
    },
    sendToDelivery: (id) => {
      if (busyRef.current) return;
      void loadForShortcut(id, t('detail.deliveryShortcutLoadFailed')).then(detail => {
        if (!detail) return;
        const missing = getMissingStock(detail);
        const run = (forced: boolean) => { void handleSubmitDelivery(id, forced); };
        if (missing.length > 0) {
          setStockWarn({ title: t('detail.stockWarn.title'), items: missing, onProceed: () => run(true) });
        } else {
          run(false);
        }
      });
    },
    openReturn: (order) => { void handleProcessReturn(order); },
    openPackaging: (order, warnings = []) => {
      setPackagingDialogWarnings(warnings);
      setPackagingDialogOrder(order);
      setPackagingDialogOpen(true);
    },
    openMoveBack: (order) => setMoveBackOrder(order),
  };

  /* ── report busy/open so a host can pause auto-refresh ─── */
  const busy = !!viewOrder || detailLoading || mutatingOrder || savingEdit
    || sendPOSDialog || packagingDialogOpen || returnDialogOpen || logsDialog
    || !!stockWarn || !!takeoverInfo || !!moveBackOrder;
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);

  return (
    <>
      <OrderDetailDialog
        open={detailLoading || !!viewOrder}
        onOpenChange={(open) => { if (!open) closeDetail(); }}
        order={viewOrder}
        isDetailLoading={detailLoading}
        isEditMode={editMode}
        editForm={editForm}
        editProducts={editProducts.products}
        loadingEditProducts={editProducts.loading}
        packagingProducts={packagingProducts.products}
        loadingPackagingProducts={packagingProducts.loading}
        savingEdit={savingEdit}
        mutatingOrder={mutatingOrder}
        failedActionAttempts={viewOrder ? (actionFailures[viewOrder.id] ?? 0) : 0}
        isLockOwner={!!editLockToken}
        lockedByName={lockedByOther ? (lockedByOther.user_name || t('lock.anotherUser')) : null}
        onTakeOver={() => { if (viewOrder) setTakeoverInfo({ orderId: viewOrder.id, userName: lockedByOther?.user_name || '' }); }}
        onConfirmOrder={handleConfirmOrder}
        onNotAnswered={handleNotAnswered}
        onDelayOrder={handleDelayOrder}
        onRestoreDelayed={handleRestoreDelayed}
        onCancelOrder={handleCancelOrder}
        onOpenSendPOS={openSendPOSDialog}
        onSendDelivery={submitDeliveryWithStockGuard}
        onValidatePos={handleValidatePos}
        onOpenMoveBack={order => setMoveBackOrder(order)}
        onProcessReturn={handleProcessReturn}
        onPackageOrder={handlePackageOrder}
        onUnpackageOrder={handleUnpackageOrder}
        onEditModeChange={handleEditModeChange}
        onUpdateLine={updateEditLine}
        onUpdateLineProduct={updateEditLineProduct}
        onAddLine={handleAddLine}
        onRemoveLine={handleRemoveLine}
        onSaveEdit={handleSaveEdit}
        onChangeDiscount={(field, val) => {
          setEditForm(prev => prev ? { ...prev, [field === 'type' ? 'discount_type' : 'discount_value']: val } : prev);
        }}
        onChangeNote={(field, val) => {
          setEditForm(prev => prev ? { ...prev, [field === 'customer' ? 'customer_note' : 'internal_note']: val } : prev);
        }}
        onChangeBilling={(field, val) => {
          setEditForm(prev => prev ? { ...prev, [field]: val } : prev);
        }}
        onOpenLogs={handleOpenLogs}
        onDelete={handleSoftDelete}
        onRestore={handleRestoreOrder}
        onCreateInvoice={handleCreateInvoice}
        onUpdateInvoice={handleUpdateInvoice}
        permissions={{
          // Every mutating action also requires holding the working lock.
          edit: !!editLockToken && (viewOrder ? canEditStatus(viewOrder.status) : false),
          confirm: !!editLockToken && canConfirmOrders,
          noAnswer: !!editLockToken && canUpdateUnconfirmedOrders,
          delay: !!editLockToken && canDelayOrders,
          cancel: !!editLockToken && canCancelOrders,
          sendToPos: !!editLockToken && canSendToPos,
          validatePos: !!editLockToken && canValidatePos,
          sendToDelivery: !!editLockToken && canSendToDelivery,
          processReturn: !!editLockToken && canProcessReturn,
          packageOrder: !!editLockToken && canPackageOrders,
          delete: !!editLockToken && canSoftDelete,
          restore: !!editLockToken && canRestoreDeleted,
          manualOverride: !!editLockToken && canManualOverride,
          viewInvoice: canViewInvoices,
          editInvoice: canEditInvoiceNumbers,
        }}
      />

      <SendToPOSDialog
        open={sendPOSDialog}
        onOpenChange={(open) => {
          setSendPOSDialog(open);
          if (!open) { setSendPOSOrder(null); setSelectedPOSChannel(''); setPosDestinations([]); }
        }}
        order={sendPOSOrder}
        channels={posDestinations}
        selectedChannelId={selectedPOSChannel}
        onChannelChange={setSelectedPOSChannel}
        onSubmit={handleSendPOS}
        isLoading={sendingPOS || mutatingOrder}
      />

      <PackagingDialog
        open={packagingDialogOpen}
        onOpenChange={(open) => {
          setPackagingDialogOpen(open);
          if (!open) { setPackagingDialogOrder(null); setPackagingDialogWarnings([]); }
        }}
        order={packagingDialogOrder}
        packagingProducts={packagingDialogProducts.products}
        loadingPackagingProducts={packagingDialogProducts.loading}
        isLoading={mutatingOrder}
        canPackage={canPackageOrders}
        warnings={packagingDialogWarnings}
        onPackageOrder={(items, allowUpdate) => { void handlePackageFromDialog(items, allowUpdate); }}
        onUnpackageOrder={handleUnpackageFromDialog}
      />

      <ReturnDialog
        open={returnDialogOpen}
        onOpenChange={(open) => {
          if (!open && mutatingOrder) return; // never drop the classification mid-save
          setReturnDialogOpen(open);
          if (!open) { setReturnOrder(null); setReturnError(null); }
        }}
        order={returnOrder}
        onSubmit={handleConfirmReturn}
        isLoading={mutatingOrder}
        errorMessage={returnError}
      />

      <LogsDialog
        open={logsDialog} onOpenChange={setLogsDialog}
        orderNumber={logsOrderNumber} logs={orderLogs} isLoading={loadingLogs}
      />

      <OrderMoveBackDialog
        order={moveBackOrder}
        onOpenChange={open => { if (!open) setMoveBackOrder(null); }}
        onSubmit={handleMoveBack}
      />

      {/* Take-over confirmation shown when the order is locked by another user */}
      <Dialog open={!!takeoverInfo} onOpenChange={(open) => { if (!open) setTakeoverInfo(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('detail.takeover.title')}</DialogTitle>
            <DialogDescription>
              <Trans
                t={t}
                i18nKey="orders:detail.takeover.description"
                values={{ name: takeoverInfo?.userName || t('lock.anotherUser') }}
                components={{ b: <span className="font-semibold text-foreground" /> }}
              />
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setTakeoverInfo(null)}>{t('common:actions.cancel')}</Button>
            <Button
              onClick={() => {
                const id = takeoverInfo?.orderId;
                setTakeoverInfo(null);
                if (id != null) void takeOverLock(id);
              }}
            >
              {t('detail.takeover.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Missing-stock review — shown before Send-delivery proceeds. */}
      <Dialog open={!!stockWarn} onOpenChange={(open) => { if (!open) setStockWarn(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-700">
              <AlertTriangle className="size-5" /> {stockWarn?.title}
            </DialogTitle>
            <DialogDescription>
              {t('detail.stockWarn.description')}
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-60 space-y-1.5 overflow-y-auto rounded-lg border bg-muted/30 p-3 text-sm">
            {(stockWarn?.items ?? []).map(it => (
              <li key={it.name} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate font-medium">{it.name}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  <Trans
                    t={t}
                    i18nKey="orders:detail.stockWarn.line"
                    values={{ required: it.required, available: it.available }}
                    components={{
                      req: <span className="font-semibold text-foreground" />,
                      avail: <span className={`font-semibold ${it.available <= 0 ? 'text-rose-600' : 'text-amber-600'}`} />,
                    }}
                  />
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t('detail.stockWarn.question')}</p>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setStockWarn(null)}>{t('common:actions.cancel')}</Button>
            <Button
              className="bg-amber-600 hover:bg-amber-700"
              onClick={() => { const proceed = stockWarn?.onProceed; setStockWarn(null); proceed?.(); }}
            >
              {t('detail.stockWarn.proceed')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export const OrderDetailController = forwardRef(OrderDetailControllerInner);
