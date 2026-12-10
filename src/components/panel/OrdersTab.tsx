import { memo } from 'react';
import type { ReliefOrder } from '../../types/domain';
import { OrderRow } from './OrderRow';

export const OrdersTab = memo(function OrdersTab({ orders }: { orders: ReliefOrder[] }) {
  return (
    <section className="space-y-1.5">
      {orders.length === 0 ? (
        <div className="rounded bg-surface border border-outline p-grid-2 text-body-sm text-on-surface-muted">
          No relief orders yet. Press Start or report a need above.
        </div>
      ) : (
        orders.map((ord) => <OrderRow key={ord.id} order={ord} />)
      )}
    </section>
  );
});
