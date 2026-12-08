/** Show the post-call pop for this call? Once per call id: the polled call view hands back a new result object on every poll. */
export const shouldPop = (seen: ReadonlySet<string>, key: string | undefined, finished: unknown) => !!key && !!finished && !seen.has(key);
