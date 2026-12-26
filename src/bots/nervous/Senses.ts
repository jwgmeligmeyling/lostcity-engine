import type Bot from '#/bots/Bot.js';
import { isPit } from '#/bots/lore/arena.js';
import { Stimulus } from '#/bots/nervous/Stimulus.js';
import { markPile } from '#/bots/social/piles.js';
import Npc from '#/engine/entity/Npc.js';
import Obj from '#/engine/entity/Obj.js';
import Player, { getLevelByExp } from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';
import Packet from '#/io/Packet.js';
import HintArrow from '#/network/game/server/model/HintArrow.js';
import IfSetNpcHead from '#/network/game/server/model/IfSetNpcHead.js';
import IfSetObject from '#/network/game/server/model/IfSetObject.js';
import IfSetText from '#/network/game/server/model/IfSetText.js';
import MessageGame from '#/network/game/server/model/MessageGame.js';
import MessagePrivate from '#/network/game/server/model/MessagePrivate.js';
import UnsetMapFlag from '#/network/game/server/model/UnsetMapFlag.js';
import UpdateFriendList from '#/network/game/server/model/UpdateFriendList.js';
import UpdateStat from '#/network/game/server/model/UpdateStat.js';
import ServerGameMessage from '#/network/game/server/ServerGameMessage.js';
import * as rsbuf from '#/network/rsbuf/index.js';
import { NpcInfoProt, PlayerInfoProt } from '#/network/rsbuf/index.js';
import { fromBase37, toDisplayName } from '#/util/JString.js';
import WordPack from '#/wordenc/WordPack.js';

const TRADE_REQUEST = ':tradereq:';
const DUEL_REQUEST = ':duelreq:';

/**
 * The afferent nerves. Raw signals come in from two sides while the world is processing its tick: the messages the
 * server sends to the client (`feel`) and the picture on the screen (`look`). Both are turned into {@link Stimulus}
 * objects, which the reflexes and the mind work through at the start of the next tick.
 */
export default class Senses {
    /** Everything noticed since the last thought. */
    private inbox: Stimulus[] = [];

    /** Text currently shown by interfaces, by component. This is how dialogues are read. */
    readonly texts: Map<number, string> = new Map();
    /** Items and npc heads shown by interfaces, by component. */
    readonly pictures: Map<number, { obj?: number; npc?: number }> = new Map();

    /** Tick at which a certain kind of thing last happened to us. */
    lastHurt: number = -1000;
    lastXp: number = -1000;
    /** The last skill that we got better at. Hitpoints come with everything. */
    trained: number = -1;
    /** Tick at which the server last refused or finished a walk/click. */
    lastMapFlag: number = -1000;
    /** The last lines of game text ("You can't reach that!"), most recent last. */
    private readonly messages: { at: number; text: string }[] = [];
    /** Yellow arrow the game is pointing us to, if any. */
    hint: HintArrow | null = null;
    /** An npc whose every move we follow, and the last animation it played. */
    studied: Npc | null = null;
    gesture: number = -1;

    private readonly xp: Int32Array = new Int32Array(21).fill(-1);
    private seenPlayers: Map<number, string> = new Map();
    private seenNpcs: Set<number> = new Set();
    private watchers: Set<Player | Npc> = new Set();
    private wasDead: boolean = false;

    constructor(private readonly bot: Bot) {}

    /** Hands over everything that was noticed and starts with a clean slate. */
    drain(): Stimulus[] {
        const noticed = this.inbox;
        this.inbox = [];
        return noticed;
    }

    private notice(stimulus: Stimulus): void {
        this.inbox.push(stimulus);
    }

    // ---- what the server tells us

    feel(message: ServerGameMessage): void {
        if (message instanceof MessageGame) {
            this.hear(message.msg);
        } else if (message instanceof MessagePrivate) {
            this.notice({ kind: 'whisper', from: toDisplayName(fromBase37(message.from)), text: guessCensored(message.msg.trim()) });
        } else if (message instanceof UpdateStat) {
            this.feelStat(message);
        } else if (message instanceof IfSetText) {
            this.texts.set(message.component, message.text);
        } else if (message instanceof IfSetObject) {
            this.pictures.set(message.component, { obj: message.obj });
        } else if (message instanceof IfSetNpcHead) {
            this.pictures.set(message.component, { npc: message.npc });
        } else if (message instanceof UnsetMapFlag) {
            this.lastMapFlag = World.currentTick;
        } else if (message instanceof UpdateFriendList) {
            this.notice({ kind: 'friend', name: toDisplayName(fromBase37(message.name)), online: message.nodeId !== 0 });
        } else if (message instanceof HintArrow) {
            this.hint = message.type === -1 ? null : message;
        }
    }

    private hear(text: string): void {
        if (text.endsWith(TRADE_REQUEST)) {
            this.notice({ kind: 'request', what: 'trade', from: text.slice(0, -TRADE_REQUEST.length) });
        } else if (text.endsWith(DUEL_REQUEST)) {
            this.notice({ kind: 'request', what: 'duel', from: text.slice(0, -DUEL_REQUEST.length) });
        } else {
            this.messages.push({ at: World.currentTick, text });
            if (this.messages.length > 12) {
                this.messages.shift();
            }
            this.notice({ kind: 'message', text });
        }
    }

    /** Whether the game told us something like this in the last few ticks. */
    wasTold(what: string | RegExp, within: number = 2): boolean {
        const since = World.currentTick - within;
        return this.messages.some(({ at, text }) => at >= since && (typeof what === 'string' ? text.toLowerCase().includes(what.toLowerCase()) : what.test(text)));
    }

    private feelStat(message: UpdateStat): void {
        const before = this.xp[message.stat];
        this.xp[message.stat] = message.exp;
        if (before === -1 || message.exp <= before) {
            return;
        }

        this.lastXp = World.currentTick;
        if (message.stat !== PlayerStat.HITPOINTS) {
            this.trained = message.stat;
        }
        this.notice({ kind: 'xp', stat: message.stat, amount: (message.exp - before) / 10 });

        const level = getLevelByExp(message.exp);
        if (level > getLevelByExp(before)) {
            this.notice({ kind: 'level', stat: message.stat, level });
        }
    }

    // ---- what is on the screen

    look(): void {
        const me = this.bot.player;

        if (me.masks & (PlayerInfoProt.DAMAGE | PlayerInfoProt.DAMAGE2)) {
            const damage = Math.max(0, me.hitmarkDamage) + Math.max(0, me.hitmark2Damage);
            this.lastHurt = World.currentTick;
            this.notice({ kind: 'hurt', damage });
        }

        // losing a duel is a different matter
        const dead = me.levels[PlayerStat.HITPOINTS] === 0 && !isPit(me);
        if (dead && !this.wasDead) {
            markPile(me);
            this.notice({ kind: 'death' });
        }
        this.wasDead = dead;

        this.watchPlayers(me);
        this.watchNpcs(me);
    }

    private watchPlayers(me: Player): void {
        const visible: Map<number, string> = new Map();
        const watching: Set<Player | Npc> = new Set();

        for (const slot of rsbuf.visiblePlayers(me.slot)) {
            const other = World.getPlayer(slot);
            if (!other || other === me) {
                continue;
            }

            visible.set(slot, other.username);
            if (this.seenPlayers.get(slot) !== other.username) {
                this.notice({ kind: 'arrival', who: other });
            }

            if (other.masks & PlayerInfoProt.CHAT && other.chatMessage) {
                this.notice({ kind: 'chat', from: other, text: guessCensored(unpackChat(other.chatMessage).trim()), distance: this.bot.eyes.distanceTo(other) });
            }

            if (other.masks & PlayerInfoProt.SPOT_ANIM && this.bot.lore.levelUpSpotanims.has(other.spotanimId)) {
                this.notice({ kind: 'sight', who: other, what: 'level', value: other.spotanimId });
            }

            if (other.masks & PlayerInfoProt.ANIM && this.bot.lore.emoteByAnim.has(other.animId)) {
                this.notice({ kind: 'sight', who: other, what: 'emote', value: other.animId });
            }

            if (other.masks & (PlayerInfoProt.DAMAGE | PlayerInfoProt.DAMAGE2) && other.levels[PlayerStat.HITPOINTS] === 0) {
                // the bones speak for themselves, also to those who do not look up from their work
                markPile(other);
                this.notice({ kind: 'sight', who: other, what: 'death', value: 0 });
            }

            if (other.faceEntity === me.slot + 32768) {
                watching.add(other);
            }
        }

        for (const [slot, name] of this.seenPlayers) {
            if (visible.get(slot) !== name) {
                this.notice({ kind: 'departure', slot, name });
            }
        }

        this.seenPlayers = visible;
        this.updateWatchers(watching, Player);
    }

    private watchNpcs(me: Player): void {
        const visible: Set<number> = new Set();
        const watching: Set<Player | Npc> = new Set();

        for (const nid of rsbuf.visibleNpcs(me.slot)) {
            const npc = World.getNpc(nid);
            if (!npc) {
                continue;
            }

            visible.add(nid);
            if (npc === this.studied && npc.masks & NpcInfoProt.ANIM && npc.animId !== -1) {
                this.gesture = npc.animId;
            }
            if (!this.seenNpcs.has(nid)) {
                this.notice({ kind: 'npc', npc });
            }

            if (npc.faceEntity === me.slot + 32768) {
                watching.add(npc);
            }
        }

        this.seenNpcs = visible;
        this.updateWatchers(watching, Npc);
    }

    private updateWatchers(watching: Set<Player | Npc>, type: typeof Player | typeof Npc): void {
        for (const other of watching) {
            if (!this.watchers.has(other)) {
                this.watchers.add(other);
                this.notice({ kind: 'attention', from: other });
            }
        }
        for (const other of this.watchers) {
            if (other instanceof type && !watching.has(other)) {
                this.watchers.delete(other);
            }
        }
    }

    /** Everyone and everything that is currently facing us. */
    watching(): (Player | Npc)[] {
        return [...this.watchers];
    }

    /** Looks for items that hit the ground this tick in the zones around us. */
    scanGround(): void {
        const me = this.bot.player;
        for (const zone of World.zonesTracking) {
            if (zone.level !== me.level || zone.totalObjs === 0 || Math.abs((zone.x << 3) - me.x) > 16 || Math.abs((zone.z << 3) - me.z) > 16) {
                continue;
            }
            for (const obj of zone.getAllObjsSafe()) {
                const fresh = obj.lastLifecycleTick === World.currentTick;
                if (fresh && (obj.receiver64 === Obj.NO_RECEIVER || obj.receiver64 === me.hash64)) {
                    this.notice({ kind: 'loot', obj: obj.type, count: obj.count, x: obj.x, z: obj.z, mine: obj.receiver64 !== Obj.NO_RECEIVER });
                }
            }
        }
    }

    /** Forget what we saw, after a logout. */
    reset(): void {
        this.inbox = [];
        this.messages.length = 0;
        this.texts.clear();
        this.pictures.clear();
        this.seenPlayers.clear();
        this.seenNpcs.clear();
        this.watchers.clear();
        this.hint = null;
        this.studied = null;
        this.xp.fill(-1);
    }
}

/** "im a ****": everybody knows that this was "noob", which is on the list of bad words of the game. Most of the other ones are not about people. */
export const guessCensored = (text: string): string => text.replace(/\b((?<!give )an?|im|i'm|am|new|total|poor|fellow|little) \*{4}(s?)(?![*\w])/gi, '$1 noob$2');

function unpackChat(packed: Uint8Array): string {
    const buf = Packet.alloc(0);
    buf.pdata(packed, 0, packed.length);
    buf.pos = 0;
    const text = WordPack.unpack(buf, packed.length);
    buf.release();
    return text;
}
