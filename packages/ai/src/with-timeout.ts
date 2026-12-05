export async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  {signal: parent, ms, error}: {signal?: AbortSignal; ms: number; error: Error},
): Promise<T> {
  parent?.throwIfAborted();
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const listener = new AbortController();
  const interrupted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true, signal:listener.signal});
  });
  const timer = setTimeout(() => controller.abort(error), ms);
  try {
    const work = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return run(signal);
    });
    const result = await Promise.race([work, interrupted]);
    signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    listener.abort();
  }
}
