import { expect, it } from 'vitest';
import { LIVE_DEMO_ID as SERVER } from '@mca/shared';
import { LIVE_DEMO_ID } from './livePhone';

it('Hub và máy chủ cùng một merchant điện thoại thật', () => expect(LIVE_DEMO_ID).toBe(SERVER));
