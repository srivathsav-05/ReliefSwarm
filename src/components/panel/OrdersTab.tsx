import { memo } from 'react';
import type { ReliefOrder } from '../../types/domain';
import { OrderRow } from './OrderRow';

export const OrdersTab = memo(function OrdersTab({
  orders,
  isLiveMode = false,
}: {
  orders: ReliefOrder[];
  isLiveMode?: boolean;
}) {
  return (
    <section className="space-y-1.5">
      {orders.length === 0 ? (
        <div className="rounded bg-surface border border-outline p-grid-2 text-body-sm text-on-surface-muted">
          {isLiveMode
            ? 'Live monitoring standby: 0 simulated orders. Report a field need in Operations or inject a flood to test dispatch under current weather.'
            : 'No relief orders yet. Press Start or report a need above.'}
        </div>
      ) : (
        orders.map((ord) => <OrderRow key={ord.id} order={ord} />)
      )}
    </section>
  );
});
