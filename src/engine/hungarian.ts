// Deterministic O(n^3) Hungarian (Munkres) minimum-cost bipartite matching.
// Returns matched [rowIndex, colIndex] pairs for finite-cost assignments.

const INFEASIBLE_COST = 1e9;
const DUMMY_COST = 1e6;

export interface HungarianAssignment {
  row: number;
  col: number;
  cost: number;
}

function buildPaddedCostMatrix(costMatrix: number[][], dim: number): number[][] | null {
  const numRows = costMatrix.length;
  const numCols = costMatrix[0]?.length ?? 0;
  let minFinite = Infinity;
  let maxFinite = -Infinity;
  for (let r = 0; r < numRows; r += 1) {
    for (let c = 0; c < numCols; c += 1) {
      const val = costMatrix[r][c];
      if (!Number.isFinite(val)) continue;
      if (val < minFinite) minFinite = val;
      if (val > maxFinite) maxFinite = val;
    }
  }
  if (!Number.isFinite(minFinite)) return null;
  const shift = minFinite < 0 ? -minFinite : 0;
  const dummyVal = maxFinite + shift + DUMMY_COST;
  const infVal = maxFinite + shift + INFEASIBLE_COST;
  const a: number[][] = Array.from({ length: dim + 1 }, () =>
    Array.from({ length: dim + 1 }, () => dummyVal)
  );
  for (let r = 0; r < numRows; r += 1) {
    for (let c = 0; c < numCols; c += 1) {
      const raw = costMatrix[r][c];
      a[r + 1][c + 1] = Number.isFinite(raw) ? raw + shift : infVal;
    }
  }
  return a;
}

function runAugmentingPath(
  a: number[][],
  u: Float64Array,
  v: Float64Array,
  p: Int32Array,
  way: Int32Array,
  dim: number,
  startRow: number
): void {
  p[0] = startRow;
  let j0 = 0;
  const minv = new Float64Array(dim + 1).fill(Infinity);
  const used = new Uint8Array(dim + 1);

  do {
    used[j0] = 1;
    const i0 = p[j0];
    let delta = Infinity;
    let j1 = 0;
    for (let j = 1; j <= dim; j += 1) {
      if (used[j]) continue;
      const cur = a[i0][j] - u[i0] - v[j];
      if (cur < minv[j]) {
        minv[j] = cur;
        way[j] = j0;
      }
      if (minv[j] < delta) {
        delta = minv[j];
        j1 = j;
      }
    }
    for (let j = 0; j <= dim; j += 1) {
      if (used[j]) {
        u[p[j]] += delta;
        v[j] -= delta;
      } else {
        minv[j] -= delta;
      }
    }
    j0 = j1;
  } while (p[j0] !== 0);

  do {
    const j1 = way[j0];
    p[j0] = p[j1];
    j0 = j1;
  } while (j0 !== 0);
}

/** Solves minimum-cost bipartite matching in O(n^3) over finite-cost matrix entries. */
export function solveHungarian(costMatrix: number[][]): HungarianAssignment[] {
  const numRows = costMatrix.length;
  const numCols = costMatrix[0]?.length ?? 0;
  if (numRows === 0 || numCols === 0) return [];

  const dim = Math.max(numRows, numCols);
  const a = buildPaddedCostMatrix(costMatrix, dim);
  if (!a) return [];

  const u = new Float64Array(dim + 1);
  const v = new Float64Array(dim + 1);
  const p = new Int32Array(dim + 1);
  const way = new Int32Array(dim + 1);

  for (let i = 1; i <= dim; i += 1) {
    runAugmentingPath(a, u, v, p, way, dim, i);
  }

  const assignments: HungarianAssignment[] = [];
  for (let j = 1; j <= numCols; j += 1) {
    const r = p[j] - 1;
    const c = j - 1;
    if (r >= 0 && r < numRows && c >= 0 && c < numCols) {
      const originalCost = costMatrix[r][c];
      if (Number.isFinite(originalCost)) assignments.push({ row: r, col: c, cost: originalCost });
    }
  }
  assignments.sort((x, y) => x.row - y.row);
  return assignments;
}
