/** 容差判等：IEEE 754 下 0.1 + 0.2 !== 0.3，判等必须带容差。 */
export function close(a: number, b: number): boolean {
  return Math.abs(a - b) < Number.EPSILON;
}
