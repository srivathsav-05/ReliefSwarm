import type { CommanderRequest } from '../../types/domain';

/** Explains in one line why the 20 s timeout picks this request's safest action. */
export function explainSafestAction(req: CommanderRequest): string {
  const risk = req.primaryOption.riskPenaltyMinutes;
  if (req.safestAction === 'approve') {
    return `No high-risk zone crossed (risk +${risk} min)`;
  }
  if (req.safestAction === 'reroute') {
    return 'Primary route crosses a high-risk zone; safer detour available';
  }
  return 'Primary route crosses a high-risk zone; no safe detour';
}
