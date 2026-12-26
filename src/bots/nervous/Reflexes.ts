import type Bot from '#/bots/Bot.js';
import { varpId } from '#/bots/ids.js';
import { bonus } from '#/bots/lore/equipment.js';
import { foods } from '#/bots/Lore.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { Stimulus } from '#/bots/nervous/Stimulus.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

/**
 * The peripheral nervous system: things the body does by itself, without thinking and without losing its place in
 * whatever it was doing. A reflex takes at most one click and does not go through the mind's interrupt stack.
 */
export default class Reflexes {
    /** Biggest hits we took recently, to know when it is time to eat. */
    private worstHit: number = 0;
    private worstHitAt: number = -1000;
    private nextEat: number = 0;
    private dialogueSince: number = -1;
    private nextRunCheck: number = 0;
    private nextCure: number = 0;

    constructor(private readonly bot: Bot) {}

    /** Fires on raw stimuli, before the mind even knows about them. */
    perceive(stimulus: Stimulus): void {
        if (stimulus.kind === 'hurt') {
            const now = World.currentTick;
            if (stimulus.damage >= this.worstHit || now - this.worstHitAt > 100) {
                this.worstHit = stimulus.damage;
                this.worstHitAt = now;
            }
            this.bot.attention.awaken(0.4);
        } else if (stimulus.kind === 'death') {
            this.bot.mouth.hush();
        }
    }

    /** Returns true if a reflex used the hands this tick. */
    tick(): boolean {
        return this.eat() || this.cure() || this.dismiss() || this.run();
    }

    /** Hitpoints below which we want to eat. */
    get panicLevel(): number {
        const { player, persona } = this.bot;
        const max = player.baseLevels[PlayerStat.HITPOINTS];
        const expected = World.currentTick - this.worstHitAt < 100 ? this.worstHit : 0;
        return Math.min(max - 1, Math.max(Math.ceil(max * (0.2 + 0.25 * (1 - persona.bravery))), Math.ceil(expected * 1.5) + 1));
    }

    private eat(): boolean {
        const { player, pack, senses, hands } = this.bot;
        const now = World.currentTick;
        const hitpoints = player.levels[PlayerStat.HITPOINTS];

        if (hitpoints === 0 || now < this.nextEat || hitpoints > this.panicLevel || now - senses.lastHurt > 20) {
            return false;
        }

        // the biggest bite that is not a complete waste, anything when it gets really tight
        const missing = player.baseLevels[PlayerStat.HITPOINTS] - hitpoints;
        const edible = pack.items(type => foods.has(type.id)).sort((a, b) => foods.get(b.id)! - foods.get(a.id)!);
        const bite = edible.find(item => foods.get(item.id)! <= missing + 2) ?? edible[edible.length - 1];
        if (!bite || !hands.useItem(bite.slot, 'eat')) {
            return false;
        }

        this.nextEat = now + 3;
        this.bot.trace('reflex', `eat ${bite.type.debugname} at ${hitpoints} hp`);
        return true;
    }

    /** Takes an antidote once we notice the green hitsplats. */
    private cure(): boolean {
        const { player, pack, hands } = this.bot;
        const now = World.currentTick;

        if (now < this.nextCure) {
            return false;
        }
        this.nextCure = now + 5;
        if ((player.getVar(varpId('poison')) as number) <= 0 || player.levels[PlayerStat.HITPOINTS] === 0) {
            return false;
        }
        // potions, and the fruit of strange plants
        const slot = pack.find(type => bonus(type, 'cures_poison') > 0);
        return slot !== -1 && hands.useItem(slot, 1);
    }

    /** Clicks away the dialogues nobody asked for: level ups, "you can now...", a full inventory. */
    private dismiss(): boolean {
        const { player, hands } = this.bot;
        const now = World.currentTick;

        if (!hands.canContinue || player.resumeButtons.length > 0 || this.bot.inDialogue) {
            this.dialogueSince = -1;
            return false;
        }

        if (this.dialogueSince === -1) {
            // admire the fireworks for a moment
            this.dialogueSince = now + 1 + Math.floor(this.bot.random() * 4);
            return false;
        }
        return now >= this.dialogueSince && hands.continueDialogue();
    }

    /** Turns running back on when there is energy for it. */
    private run(): boolean {
        const { player, hands, persona } = this.bot;
        const now = World.currentTick;

        if (now < this.nextRunCheck || player.run || !player.hasWaypoints() || player.busy()) {
            return false;
        }
        this.nextRunCheck = now + 5;

        // nobody saves energy when something is after them
        const reserve = this.bot.mind.rank >= Priority.DANGER ? 0.01 : persona.runThreshold;
        if (player.runenergy < 10000 * reserve) {
            return false;
        }
        return hands.press('controls:com_5');
    }

    reset(): void {
        this.worstHit = 0;
        this.nextEat = 0;
        this.nextCure = 0;
        this.dialogueSince = -1;
    }
}
