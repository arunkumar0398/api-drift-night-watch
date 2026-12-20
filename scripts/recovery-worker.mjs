import { runWorkflow } from '../src/workflow.mjs';
const live = process.env.RECOVERY_LIVE === '1';
try {
  await runWorkflow({
    root: process.env.RECOVERY_ROOT, id: 'recovery',
    investigator: live ? 'local' : 'scripted', repair: live ? 'tirion' : 'baseline',
    onCheckpoint: async phase => {
      if (phase === 'investigated' && process.env.RECOVERY_PAUSE === '1') {
        process.send({ phase });
        await new Promise(() => setInterval(() => {}, 1000));
      }
    }
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
