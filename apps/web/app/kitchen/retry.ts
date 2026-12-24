// Only board reads are scheduled here. Never replay a stage change.
export function retryDelay(error: unknown, failures: number) {
  const code = error instanceof Error ? Number(error.message) : NaN;
  if (code === 429) return 60000 + Math.random() * 1500;
  if (code >= 400 && code < 500 && code !== 408) return 15000;
  return Math.min(
    15000,
    1000 * 2 ** Math.min(failures, 4) + Math.random() * 500,
  );
}
