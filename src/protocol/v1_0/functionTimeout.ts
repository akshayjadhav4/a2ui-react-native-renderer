const timers = globalThis as typeof globalThis & {
  setTimeout(callback: () => void, milliseconds: number): unknown;
  clearTimeout(handle: unknown): void;
};

export function startFunctionTimeout(
  milliseconds: number,
  callback: () => void,
): () => void {
  const handle = timers.setTimeout(callback, milliseconds);
  return () => {
    timers.clearTimeout(handle);
  };
}
