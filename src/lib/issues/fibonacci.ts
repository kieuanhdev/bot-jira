export const FIBONACCI_POINTS = [1, 2, 3, 5, 8, 13] as const;

export type FibonacciPoint = (typeof FIBONACCI_POINTS)[number];

export function isFibonacciPoint(value: number): value is FibonacciPoint {
  return (FIBONACCI_POINTS as readonly number[]).includes(value);
}

export function fibonacciPointError(value: number | null | undefined): string | null {
  if (value == null) return null;
  if (!Number.isInteger(value) || !isFibonacciPoint(value)) {
    return "Story point chỉ nhận 1, 2, 3, 5, 8 hoặc 13.";
  }
  return null;
}
