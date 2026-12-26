import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { talk } from '#/bots/body/dialogue.js';
import { objId } from '#/bots/ids.js';
import { isInMaze } from '#/bots/life/events/maze.js';
import { isOnStage } from '#/bots/life/events/mime.js';
import { isPit } from '#/bots/lore/arena.js';
import { worth } from '#/bots/lore/prices.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { nearestBank } from '#/bots/skills/bank.js';
import { goSell } from '#/bots/skills/shop.js';
import LocType from '#/cache/config/LocType.js';
import type Loc from '#/engine/entity/Loc.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

/** Ticks after which nobody is still reading what is on the screen. */
const READING_TIME = 30;
/** Where the game puts everybody who does not know where to go. */
const LUMBRIDGE: Place = { x: 3222, z: 3218, level: 0 };
/** What the sailors ask. */
const FARE = 30;

/** Places that let go of us by themselves when the time has come: the arena, castle wars and what old men do to people. */
const isLockedUp = (player: Player): boolean => isPit(player) || isInMaze(player) || isOnStage(player) || (player.x >> 6 === 37 && (player.z >> 6 === 48 || player.z >> 6 === 148));

/** Notices that we are not getting anywhere: behind an interface that nobody closes, or in a place without a way out. */
export default class Stuck {
    private screen: number = -1;
    private screenSince: number = 0;
    private last: Place | null = null;
    private nextCheck: number = World.currentTick + 50;

    constructor(private readonly bot: Bot) {}

    reset(): void {
        this.last = null;
        this.nextCheck = World.currentTick + 50;
    }

    tick(): void {
        this.watchScreen();
        this.watchPlace();
    }

    // ---- interfaces

    private watchScreen(): void {
        const { bot } = this;
        const { player, hands, mind } = bot;
        const now = World.currentTick;
        const screen = player.modalMain === -1 && player.modalChat === -1 && !hands.canCount ? -1 : player.modalMain * 65536 + player.modalChat;
        if (screen !== this.screen) {
            this.screen = screen;
            this.screenSince = now;
        }
        // a trade takes as long as the other one needs, and the stage is no place to walk away from
        if (screen === -1 || player.delayed || mind.focus?.priority === Priority.TRADE || isOnStage(player)) {
            return;
        }
        if (now - Math.max(this.screenSince, hands.lastClick) > READING_TIME) {
            bot.trace('event', 'closed an interface that nobody was looking at');
            hands.closeInterface();
            mind.disturb();
        }
    }

    // ---- places

    private watchPlace(): void {
        const { bot } = this;
        const { player, legs, mind } = bot;
        const now = World.currentTick;
        const here = legs.here;
        if (this.last && (here.level !== this.last.level || distance(here, this.last) > 20)) {
            // boats, ladders and spells know where they bring you, angry genies do not
            this.nextCheck = Math.min(this.nextCheck, now + 25);
        }
        this.last = here;
        if (now < this.nextCheck || mind.has('marooned')) {
            return;
        }
        this.nextCheck = now + 1500 + bot.between(0, 300);
        if (player.delayed || mind.rank >= Priority.EVENT || isLockedUp(player) || bot.life.activity?.tags.includes('minigame') || nearestBank(bot)) {
            return;
        }
        mind.interrupt({ name: 'marooned', priority: Priority.CURIOSITY, flow: () => this.getOut() });
    }

    /** There is no way to a bank from here. Tries what a player would try. */
    private *getOut(): Flow<void> {
        const { bot } = this;
        const { cortex } = bot;
        const freed = () => nearestBank(bot) !== null;
        bot.trace('event', 'marooned');
        cortex.journal.add('you do not know how to get away from here');

        const tried: Set<Loc> = new Set();
        for (let attempt = 0; attempt < 8 && !freed(); attempt++) {
            const exit = bot.eyes.nearest(bot.eyes.locs(loc => !tried.has(loc) && /^(open|climb|enter|exit|go-|squeeze|push|leave)/i.test(LocType.get(loc.type).op?.[0] ?? ''), 12));
            if (!exit) {
                break;
            }
            tried.add(exit);
            yield* bot.hands.free();
            if (bot.hands.useLoc(exit, 1)) {
                yield* until(() => bot.hands.canContinue, 8);
                yield* talk(bot, ['yes', 'up', 'down', 'ok'], 30);
                yield* rest(2);
            }
        }

        if (!freed() && bot.pack.coins < FARE) {
            // the captain takes everybody who can pay
            const coins = objId('coins');
            const goods = bot.pack.items(type => type.id !== coins && type.tradeable).sort((a, b) => worth(a.id, a.count) - worth(b.id, b.count));
            for (const item of goods.slice(-4)) {
                if (bot.pack.coins < FARE) {
                    yield* goSell(bot, item.id);
                }
            }
        }

        // rather not in front of an audience
        yield* until(() => freed() || bot.eyes.players().length === 0, 500);
        if (!freed()) {
            cortex.journal.add('you were stuck without a way out, and the server put you back in Lumbridge');
            yield* bot.hands.free();
            bot.player.teleport(LUMBRIDGE.x, LUMBRIDGE.z, LUMBRIDGE.level);
            yield* rest(2);
        }
        bot.life.stop();
    }
}
