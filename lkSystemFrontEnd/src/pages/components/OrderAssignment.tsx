/**
 * Order assignment UI — reused by the Orders page (managers) and elsewhere.
 *
 *   • EmployeeAvatar               — initials bubble.
 *   • AssignmentBadge              — compact "assigned to …" chip (table/cards).
 *   • AssignEmployeeDialog         — pick / change / clear an order's employee.
 *   • AutoAssignmentSettingsDialog — toggle which employees are in the
 *                                    auto-assignment pool.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Loader2, UserCheck, UserPlus, Users, UserX, Wand2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { AppDialog } from '@/components/common/AppDialog';
import { ListLoading, ListMessage } from '@/components/common/ListMessage';
import { SearchInput } from '@/components/common/SearchInput';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { orderService } from '@/services/order.service';
import type { AssignableEmployee, OrderDetail, OrderListItem } from '@/types';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

function EmployeeAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full bg-primary/10 font-semibold text-primary ${className ?? 'size-7 text-[11px]'}`}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

/** Compact assignee chip for table cells / mobile cards. Clickable for managers. */
export function AssignmentBadge({
  order, canAssign, onClick,
}: {
  order: Pick<OrderListItem, 'assigned_agent' | 'assigned_agent_name' | 'assignment_type'>;
  canAssign?: boolean;
  onClick?: () => void;
}) {
  const { t } = useTranslation('orders');
  const interactive = !!(canAssign && onClick);
  const common = 'inline-flex items-center gap-1.5 rounded-full text-xs transition';

  if (!order.assigned_agent) {
    return (
      <button
        type="button"
        disabled={!interactive}
        onClick={interactive ? onClick : undefined}
        className={`${common} border border-dashed px-2 py-1 text-muted-foreground ${interactive ? 'cursor-pointer hover:border-primary/50 hover:text-foreground' : 'cursor-default'}`}
      >
        <UserPlus className="size-3.5" />
        {interactive ? t('assignment.assign') : t('assignment.unassigned')}
      </button>
    );
  }

  const name = order.assigned_agent_name?.trim() || `#${order.assigned_agent}`;
  return (
    <button
      type="button"
      disabled={!interactive}
      onClick={interactive ? onClick : undefined}
      title={order.assignment_type === 'auto' ? t('assignment.autoAssigned') : t('assignment.manuallyAssigned')}
      className={`${common} border bg-card px-1.5 py-0.5 ${interactive ? 'cursor-pointer hover:border-primary/50' : 'cursor-default'}`}
    >
      <EmployeeAvatar name={name} className="size-5 text-[9px]" />
      <span className="max-w-[8rem] truncate font-medium">{name}</span>
      {order.assignment_type === 'auto' && <Wand2 className="size-3 shrink-0 text-muted-foreground" />}
    </button>
  );
}

/** Who the employee is and how many orders they are working on. */
function EmployeeSummary({ employee }: { employee: AssignableEmployee }) {
  const { t } = useTranslation('orders');
  return (
    <>
      <EmployeeAvatar name={employee.name} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{employee.name}</div>
        <div className="truncate text-xs text-muted-foreground">
          {t('assignment.employeeMeta', { role: employee.role || employee.matricule, count: employee.open_orders })}
        </div>
      </div>
    </>
  );
}

/** Searchable list of employees; the caller draws each row. */
function EmployeeList({ employees, loading, children }: {
  employees: AssignableEmployee[];
  loading?: boolean;
  children: (employee: AssignableEmployee) => ReactNode;
}) {
  const { t } = useTranslation('orders');
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(e =>
      [e.name, e.matricule, e.email ?? ''].some(text => text.toLowerCase().includes(q)));
  }, [employees, search]);

  return (
    <div className="space-y-3">
      <SearchInput value={search} onChange={setSearch} placeholder={t('assignment.searchEmployees')} />
      {loading ? <ListLoading title={t('assignment.loadingEmployees')} /> : filtered.length === 0 ? (
        <ListMessage icon={Users} title={t('assignment.noEmployees')} />
      ) : (
        <div className="space-y-1.5">{filtered.map(children)}</div>
      )}
    </div>
  );
}

/** Pick / change / clear the employee responsible for an order. */
export function AssignEmployeeDialog({
  open, onOpenChange, order, employees, loadingEmployees, onAssigned,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  order: OrderListItem | null;
  employees: AssignableEmployee[];
  loadingEmployees?: boolean;
  onAssigned: (updated: OrderDetail) => void;
}) {
  const { t } = useTranslation('orders');
  const [saving, setSaving] = useState<number | 'clear' | null>(null);

  async function doAssign(employeeId: number | null) {
    if (!order) return;
    try {
      setSaving(employeeId ?? 'clear');
      const updated = await orderService.assign(order.id, employeeId);
      toast.success(employeeId ? t('assignment.assigned') : t('assignment.cleared'));
      onAssigned(updated);
      onOpenChange(false);
    } catch {
      toast.error(t('assignment.updateFailed'));
    } finally {
      setSaving(null);
    }
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      busy={saving !== null}
      title={order ? t('assignment.dialogTitleFor', { number: order.order_number }) : t('assignment.dialogTitle')}
      description={t('assignment.dialogDescription')}
      footer={order?.assigned_agent && (
        <Button variant="outline" icon={UserX} loading={saving === 'clear'} disabled={saving !== null} onClick={() => doAssign(null)}>
          <span className="truncate">
            {order.assigned_agent_name
              ? t('assignment.unassignCurrent', { name: order.assigned_agent_name })
              : t('assignment.unassign')}
          </span>
        </Button>
      )}
    >
      <EmployeeList employees={employees} loading={loadingEmployees}>
        {emp => {
          const current = emp.id === order?.assigned_agent;
          return (
            <button
              key={emp.id}
              type="button"
              disabled={saving !== null}
              onClick={() => doAssign(emp.id)}
              className={`flex w-full items-center gap-3 rounded-lg border p-2.5 text-left transition-colors disabled:opacity-60 ${
                current ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
              }`}
            >
              <EmployeeSummary employee={emp} />
              {saving === emp.id ? (
                <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
              ) : current ? (
                <UserCheck className="size-4 shrink-0 text-primary" />
              ) : null}
            </button>
          );
        }}
      </EmployeeList>
    </AppDialog>
  );
}

/** Toggle which employees are eligible for automatic assignment. */
export function AutoAssignmentSettingsDialog({
  open, onOpenChange, employees, loading, onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  employees: AssignableEmployee[];
  loading?: boolean;
  onSaved: (employees: AssignableEmployee[]) => void;
}) {
  const { t } = useTranslation(['orders', 'common']);
  const [enabled, setEnabled] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setEnabled(new Set(employees.filter(e => e.enabled).map(e => e.id)));
  }, [open, employees]);

  function toggle(id: number, on: boolean) {
    setEnabled(prev => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function save() {
    try {
      setSaving(true);
      const res = await orderService.updateAssignmentSettings([...enabled]);
      toast.success(t('assignment.poolUpdated'));
      onSaved(res.employees);
      onOpenChange(false);
    } catch {
      toast.error(t('assignment.saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      busy={saving}
      title={t('assignment.settingsTitle')}
      description={t('assignment.settingsDescription')}
      footer={
        <>
          <span className="text-sm text-muted-foreground tabular-nums max-sm:w-full sm:mr-auto">
            {t('assignment.poolCount', { count: enabled.size })}
          </span>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t('common:actions.cancel')}
          </Button>
          <Button onClick={save} loading={saving} disabled={saving || loading}>
            {t('common:actions.save')}
          </Button>
        </>
      }
    >
      <EmployeeList employees={employees} loading={loading}>
        {emp => (
          <label
            key={emp.id}
            className="flex cursor-pointer items-center gap-3 rounded-lg border p-2.5 hover:bg-muted/40"
          >
            <EmployeeSummary employee={emp} />
            <Switch checked={enabled.has(emp.id)} onCheckedChange={v => toggle(emp.id, Boolean(v))} />
          </label>
        )}
      </EmployeeList>
    </AppDialog>
  );
}
