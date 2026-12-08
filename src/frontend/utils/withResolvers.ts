// Promise.withResolvers() for browsers without it (Safari before 17.4, #22): the team page's connection depends on it,
// and iPads stuck on iPadOS 16.4–17.3 are above the out-of-date notice's floor, so it must work there.
export function withResolvers<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}
