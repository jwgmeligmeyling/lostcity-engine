import { Tool } from '#/bots/cortex/Tool.js';
import commerce from '#/bots/cortex/tools/commerce.js';
import duels from '#/bots/cortex/tools/duels.js';
import knowledge from '#/bots/cortex/tools/knowledge.js';
import memory from '#/bots/cortex/tools/memory.js';
import plans from '#/bots/cortex/tools/plans.js';
import speech from '#/bots/cortex/tools/speech.js';
import team from '#/bots/cortex/tools/team.js';

/** Everything the language model can do. The order never changes, so that providers can cache it. */
export const tools: readonly Tool[] = [...speech, ...plans, ...team, ...commerce, ...duels, ...memory, ...knowledge];
