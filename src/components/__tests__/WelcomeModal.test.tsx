// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { WelcomeModal } from '../WelcomeModal';
import { OrdersTab } from '../panel/OrdersTab';

describe('WelcomeModal 4-step walkthrough', () => {
  it('steps through 1 to 4 via Next/Back without Skip or Close, and triggers actions on Step 4', async () => {
    const onExplore = vi.fn();
    const onDemo = vi.fn();
    const { container } = render(
      <WelcomeModal open={true} onExploreManually={onExplore} onStartGuidedDemo={onDemo} />
    );

    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);

    expect(screen.queryByRole('button', { name: /skip/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /close/i })).toBeNull();
    expect(screen.getByText('Step 1 of 4')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(screen.getByText('Step 2 of 4')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(screen.getByText('Step 1 of 4')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(screen.getByText('Step 4 of 4')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /explore manually/i }));
    expect(onExplore).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /start guided demo/i }));
    expect(onDemo).toHaveBeenCalledTimes(1);
  });
});

describe('OrdersTab Live monitoring standby', () => {
  it('shows honest monitoring standby message in Live mode with 0 orders', () => {
    render(<OrdersTab orders={[]} isLiveMode={true} />);
    expect(screen.getByText(/Live monitoring standby: 0 simulated orders/i)).toBeTruthy();
  });
});
