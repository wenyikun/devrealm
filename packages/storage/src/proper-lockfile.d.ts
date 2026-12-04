declare module 'proper-lockfile' {
  export function lock(path: string, options: {
    realpath: false;
    stale: number;
    retries: { retries: number; minTimeout: number; maxTimeout: number };
  }): Promise<() => Promise<void>>;
}
