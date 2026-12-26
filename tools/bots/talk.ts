/**
 * Plays out a conversation between a human and a bot with the real language model, to judge how it talks.
 *
 *   BOTS_LLM_BASE_URL=http://localhost:11434/v1 BOTS_LLM_MODEL=qwen3:4b-instruct npx tsx tools/bots/talk.ts "hey wat lvl r u?" "wanna go kill cows"
 *
 * Instead of something to say, a line can be /restart, which stops the server and starts it again two hours later, or
 * /loot, which has the bot pick up something from a fight that both were in.
 */
import Environment from '#/util/Environment.js';
import type { Setup } from '#tools/bots/harness.js';
import { Lab } from '#tools/bots/harness.js';

const { llm } = Environment.bots;
llm.provider = process.env.BOTS_LLM_PROVIDER ?? (llm.provider === 'none' ? 'openai' : llm.provider);
llm.baseUrl = process.env.BOTS_LLM_BASE_URL ?? llm.baseUrl;
llm.model = process.env.BOTS_LLM_MODEL ?? llm.model;
llm.extra = process.env.BOTS_LLM_EXTRA ?? llm.extra;

const lines = process.argv.slice(2);
if (lines.length === 0) {
    lines.push('hey wat lvl r u?', 'nice sword, where did u get it?', 'wanna come kill cows with me?', 'are you a bot?');
}

const { invId, objId } = await import('#/bots/ids.js');
const lab = await Lab.open({ tickRate: 600 });
lab.trace('say', 'whisper', 'decide', 'outcome', 'activity');

console.log('waiting for the language model to wake up');
while (!lab.manager.tank.isAvailable) {
    await new Promise(resolve => setTimeout(resolve, 500));
}
let bot = await lab.spawn({
    name: 'Mithblade9',
    persona: { chatty: 0.8, story: 'You have been playing for half a year. You like fighting more than skilling and you want full rune.', voice: 'You type in lower case, without punctuation, and cut words short.' },
    at: [3222, 3218],
    stats: { attack: 42, strength: 45, defence: 38, hitpoints: 43, woodcutting: 31, fishing: 25 },
    worn: ['mithril_scimitar', 'steel_platebody', 'steel_platelegs', 'mithril_full_helm'],
    inv: ['lobster:5', 'coins:2300']
});
const puppet: Setup = {
    puppet: true,
    script: function* (self) {
        while (true) {
            if (self.eyes.distanceTo(bot.player) > 4) {
                yield* self.legs.goTo(bot.player, { radius: 2 });
            }
            yield { ticks: 2 };
        }
    }
};
let human = await lab.spawn({ ...puppet, name: 'Grandpa Axe', at: [3223, 3219], stats: { attack: 20 }, worn: ['bronze_sword'] });
await lab.run(3);

for (const line of lines) {
    if (line === '/restart') {
        await lab.restart(120);
        bot = await lab.welcomeBack(bot.name);
        human = await lab.welcomeBack('Grandpa Axe', puppet);
        await lab.run(20);
        continue;
    }
    if (line === '/loot') {
        for (const [item, count] of [
            ['cow_hide', 6],
            ['coins', 400]
        ] as const) {
            bot.player.invAdd(invId('inv'), objId(item), count);
            bot.party.gained(objId(item), count);
        }
        continue;
    }
    human.mouth.say(line);
    const before = lab.manager.tank.stats.thoughts;
    await lab.until(() => lab.manager.tank.stats.thoughts > before, 200);
    await lab.until(() => !bot.mouth.isBusy, 40);
    await lab.run(6);
}
if (process.env.SHOW_PROMPT) {
    const { describeSituation } = await import('#/bots/cortex/situation.js');
    console.log(describeSituation(bot, '...', { isDeciding: true, about: human.name }));
}
console.log(String(lab.manager.tank));
lab.close();
