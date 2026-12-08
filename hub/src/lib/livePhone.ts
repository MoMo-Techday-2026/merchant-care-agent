/** The merchant whose calls ring the real phone (/phone). The Hub imports only types from @mca/shared, so the id is repeated here; livePhone.test.ts keeps it equal. */
export const LIVE_DEMO_ID = 'M-H00005';
export const isLiveDemo = (merchantId: string) => merchantId === LIVE_DEMO_ID;
