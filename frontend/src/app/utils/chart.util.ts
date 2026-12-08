const TICKS = 4;

// Pas « rond » (1, 2, 2,5 ou 5 × 10ⁿ) pour des graduations lisibles.
export function niceStep(range: number): number {
  const raw = range / TICKS;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((f) => f * power >= raw) ?? 10;
  return step * power;
}
