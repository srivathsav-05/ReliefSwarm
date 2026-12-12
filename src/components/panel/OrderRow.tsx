import type { OrderStatus, ReliefOrder } from '../../types/domain';
import { formatOrderLabel } from '../../ui/labels';

const ORDER_STATUS_STYLES: Record<OrderStatus, string> = {
  created: 'bg-warning-container text-on-warning-container',
  reserved: 'bg-primary-container text-on-primary-container',
  picked_up: 'bg-surface-elevated text-primary border border-primary/40',
  partially_delivered: 'bg-warning-container text-on-warning-container border border-warning/40',
  blocked: 'bg-danger-container text-on-danger-container border border-danger/50',
  delivered: 'bg-success-container text-on-success-container',
};

export function OrderRow({ order }: { order: ReliefOrder }) {
  return (
    <div className="rounded bg-surface border border-outline px-2.5 py-2 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono text-mono-sm text-on-surface-muted whitespace-nowrap shrink-0">
            {formatOrderLabel(order.id)}
          </span>
          <span
            title={order.siteName}
            className="font-title text-title-sm text-on-surface truncate"
          >
            {order.siteName}
          </span>
        </div>
        <span
          className={`font-mono text-[10px] px-1.5 py-0.5 rounded-sm uppercase shrink-0 ${ORDER_STATUS_STYLES[order.status]}`}
        >
          {order.status.replace('_', ' ')}
        </span>
      </div>
      <div className="flex items-center justify-between text-body-sm text-on-surface-muted">
        <span>
          {order.orderKind === 'supplier_transfer' ? 'Transfer' : order.siteTier} | {order.item}:{' '}
          {order.fulfilledQuantity}/{order.quantity}
          {order.reservedQuantity > 0 ? ` (${order.reservedQuantity} in flight)` : ''}
        </span>
        <span className="font-mono text-mono-sm text-on-surface">
          {order.assignedTruckId
            ? order.assignedTruckId.replace(/^n?trk_/, 'Truck ')
            : 'Unassigned'}
        </span>
      </div>
      {order.status === 'blocked' && order.blockedReason && (
        <div className="font-mono text-[11px] text-danger">Blocked: {order.blockedReason}</div>
      )}
    </div>
  );
}
