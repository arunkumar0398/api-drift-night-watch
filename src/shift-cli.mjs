import { runShift } from './night-shift.mjs';
const id = process.argv[2] || 'night-shift';
const controller = new AbortController();
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => controller.abort());
try {
  const state = await runShift({ id, live: process.env.SHIFT_MODE === 'live', signal: controller.signal });
  console.log(JSON.stringify(state, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
