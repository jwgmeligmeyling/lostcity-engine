import { Tool } from '#/bots/cortex/Tool.js';
import commerce from '#/bots/cortex/tools/commerce.js';
import duels from '#/bots/cortex/tools/duels.js';
import knowledge from '#/bots/cortex/tools/knowledge.js';
import memory from '#/bots/cortex/tools/memory.js';
import plans from '#/bots/cortex/tools/plans.js';
import speech from '#/bots/cortex/tools/speech.js';
import team from '#/bots/cortex/tools/team.js';
import type { ToolSpec } from '#/bots/llm/Model.js';

/** Everything the language model can do. The order never changes, so that providers can cache it. */
export const tools: readonly Tool[] = [...team, ...commerce, ...plans, ...duels, ...knowledge, ...speech, ...memory];

/** What we tell the language model about them. Every word of this is read before the first thought of the day. */
export function toolbox(): readonly ToolSpec[] {
    offered ??= tools.filter(({ hidden }) => !hidden).map(({ name, description, parameters }) => ({ name, description, parameters }));
    return offered;
}

let offered: readonly ToolSpec[] | null = null;
