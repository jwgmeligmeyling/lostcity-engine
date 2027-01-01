import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { isHuman } from '#/bots/cortex/people.js';
import { itemName, placeName, whereabouts } from '#/bots/cortex/situation.js';
import { npcDebugName } from '#/bots/ids.js';
import { Activity } from '#/bots/life/Activity.js';
import { foods } from '#/bots/Lore.js';
import { Slot } from '#/bots/lore/equipment.js';
import { QUARRIES, Quarry } from '#/bots/lore/monsters.js';
import { worth } from '#/bots/lore/prices.js';
import Faculty from '#/bots/nervous/Faculty.js';
import { asLongAs, Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { Stimulus } from '#/bots/nervous/Stimulus.js';
import { anotherOne, fightPlayer, Foe, isClaimed, healthOf, isDown, isMulti, isOccupied, nameOf, objection, opponentOf, pursuers, threat, wildernessLevel } from '#/bots/party/assist.js';
import { armUp, baggage, bankAt, bankedRations, Chore, choreOf, follow, goAfter, handOver, isHungry, isUnarmed, linger, portion, stockUp, workAlong } from '#/bots/party/company.js';
import { gearFor, lacksShield, quarryIn } from '#/bots/party/plan.js';
import Team from '#/bots/party/Team.js';
import { dealingWith } from '#/bots/skills/deals.js';
import { attackers, fight, health, isInCombat, rations, take, wants } from '#/bots/skills/fight.js';
import { eatUp } from '#/bots/skills/provisions.js';
import { nearestBank } from '#/bots/skills/bank.js';
import { askForShield, DRAGON_SHIELD } from '#/bots/skills/shield.js';
import { plainOf, trade } from '#/bots/skills/trade.js';
import Npc from '#/engine/entity/Npc.js';
import Obj from '#/engine/entity/Obj.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

/** Names of the flows, also what the language model gets to see when one of them has the body. */
const COMPANY = 'company';
const HELPING = 'fighting';
const WAITING = 'waiting for a friend';
const PREPARING = 'getting food and gear';
const RETURNING = 'going back to a friend';

/** Ticks without a sign of life after which we stop waiting for somebody. */
const PATIENCE = { loggedOut: 250, serverDown: 1500, lost: 500, idle: 300, asleep: 1500, errand: 1000, corpse: 300, loot: Obj.REVEAL };
/** Ticks that we have for a human who wants to do something together, no matter how late it is: an hour. */
const EVENING = 6000;

/** What we know about somebody in the team. */
interface Trail extends Place {
    name: string;
    movedAt: number;
    /** When we went on without them, after waiting for a while. */
    leftAt: number;
    /** Last sign of life: walking, fighting, working, talking. */
    aliveAt: number;
    seenAt: number;
    /** Tick at which they left the game, or -1. */
    goneAt: number;
    /** How long we wait for them to come back. */
    patience: number;
    down: boolean;
    human: boolean;
}

/** Somewhere to stay instead of going along. */
interface Post extends Place {
    name: string;
    since: number;
    /** Go along again as soon as they show up. Otherwise we stay until we decide to move. */
    meet: boolean;
    /** Do not stay longer than this. */
    until: number;
    reached: boolean;
}

/** What it takes to find each other again after the server was down. */
export interface TeamContext {
    /** Everybody else. */
    members: { username: string; name: string; human: boolean }[];
    /** Username of the one we go along with, if that is not us. */
    leader: string | null;
    joins: boolean;
    plan: string | null;
    post: (Place & { name: string; meet: boolean; patience: number | null }) | null;
    /** Whether we are doing something by ourselves first. */
    errand: boolean;
}

/** One of the things to do in company. The first one on the list that is due has the body. */
interface Duty {
    /** To follow "you are". */
    name: () => string;
    /** Everything less important than this has to wait. */
    rank: number;
    due: () => unknown;
    flow: () => Flow<unknown>;
    /** How far we can be from the one we follow in the meantime. */
    leash?: number;
}

/**
 * Doing things together with other players.
 *
 * The language model decides whom to go along with, and when that is over. Everything in between is far too fast for
 * thoughts that take seconds: staying close, helping in a fight, running when it goes wrong, sharing food. That is what
 * happens here, every tick. The other way around, whatever is worth talking about is reported to the cortex.
 *
 * Whoever goes along with somebody has a {@link leader}, and spends its time on the first of its {@link duties} that is
 * due. Whoever is followed itself lives its own life, but looks out for the others.
 */
export default class Party implements Faculty {
    /** Username of the one we go along with. Null when the others come along with us. */
    private leader: string | null = null;
    /** Whether we do what they do and help in fights, as opposed to just walking along. */
    private joins: boolean = true;
    private since: number = 0;
    /** What we are going to do together, in words: "hunt blue dragons". */
    private plan: string | null = null;

    private readonly trails: Map<string, Trail> = new Map();
    private post: Post | null = null;
    /** Something to do by ourselves before going back to the others. */
    private errand: { activity: Activity; since: number; begun: boolean } | null = null;

    private foe: Foe | null = null;
    /** Something to fight because we said so. */
    private orders: Foe | null = null;
    /** What killed the one we follow, while we were fighting it. */
    private grudge: Foe | null = null;
    /** What the others are killing one by one, in places where everybody needs their own. */
    private quarry: { kind: string; until: number } | null = null;
    /** Things that turned out to be out of reach or taken, until when. */
    private readonly shunned: Map<Foe, number> = new Map();
    private spotted: { at: number; foe: Foe | null } = { at: -1, foe: null };
    private readonly judged: Map<Npc, { at: number; verdict: string | null }> = new Map();

    private duty: Duty | null = null;
    private chore: { chore: Chore; until: number } | null = null;
    private armed: boolean = false;
    /** The last tick we were in a fight together. */
    foughtAt: number = -1;
    private needsSupplies: boolean = false;
    /** Until when we stay out of harm's way after a narrow escape. */
    private mendingUntil: number = -1;
    private bankedAt: number = -1000;
    /** Whether we left the ones who come along with us alone for a moment, and have to go back to them. */
    private wentOff: boolean = false;
    /** Drops of what we killed last that we take no matter what they are worth. */
    private treats: ReadonlySet<string> = new Set();
    private lootUntil: number = -1;
    /** What we could not get to. */
    private unreachable: WeakSet<Obj> = new WeakSet();
    /** Somebody who is about to give us something. */
    private giver: { name: string; until: number } | null = null;
    private readonly sharedAt: Map<string, number> = new Map();
    /** While this lasts there is something between us and the others that the follow option can not deal with. */
    private blockedUntil: number = -1;
    private noWayUntil: number = -1;
    private deadEnds: number = 0;
    private readonly remarks: Map<string, number> = new Map();

    constructor(private readonly bot: Bot) {}

    // ---- who

    private get team(): Team | null {
        return Team.of(this.bot.player.username);
    }

    /** Usernames of everybody we are with, except for ourselves. */
    get members(): ReadonlySet<string> {
        const others = new Set(this.team?.members);
        others.delete(this.bot.player.username);
        return others;
    }

    isMember(player: Player): boolean {
        return player !== this.bot.player && !!this.team?.members.has(player.username);
    }

    /** Whether we go wherever somebody else goes, at the moment. */
    get isFollowing(): boolean {
        return this.leader !== null && this.errand === null;
    }

    /** Whether others go wherever we go. */
    get isLeading(): boolean {
        return this.leader === null && this.members.size > 0;
    }

    /** Whether this is the one we go along with. */
    isLeader(player: Player): boolean {
        return this.leader === player.username;
    }

    private get leaderPlayer(): Player | null {
        return this.leader === null ? null : this.find(this.leader);
    }

    private find(username: string): Player | null {
        const player = World.getPlayerByUsername(username);
        return player && player.slot !== -1 ? player : null;
    }

    /** Everybody else in the team who is in the game. */
    private get others(): Player[] {
        return [...this.members].map(name => this.find(name)).filter(player => player !== null);
    }

    /** Everybody in the team that we can see. */
    private get friends(): Player[] {
        return this.bot.eyes.players(other => this.isMember(other) && !isDown(other));
    }

    /** Name of a human among the people we are with, if there is one. */
    get human(): string | null {
        const username = [...this.members].find(name => this.isHumanName(name));
        return username === undefined ? null : this.nameOf(username);
    }

    get hasHuman(): boolean {
        return this.human !== null;
    }

    /** The humans among those who are with us and can hear us. */
    get humansNearby(): Player[] {
        return this.friends.filter(isHuman);
    }

    private get humanAround(): boolean {
        return this.bot.cortex.hasAudience || this.hasHuman;
    }

    private isHumanName(username: string): boolean {
        const player = this.find(username);
        return player ? isHuman(player) : (this.trails.get(username)?.human ?? this.bot.memory.recall(this.nameOf(username))?.human ?? false);
    }

    private nameOf(username: string): string {
        return this.trails.get(username)?.name ?? World.getPlayerByUsername(username)?.displayName ?? username;
    }

    private get leaderName(): string {
        return this.leader === null ? 'the others' : this.nameOf(this.leader);
    }

    // ---- in words

    /** What we are doing because of the others, to follow "you are". Null when we are living our own life. */
    get doing(): string | null {
        if (!this.isFollowing) {
            return null;
        }
        if (this.post) {
            return `waiting for ${this.leaderName} at ${this.post.name}`;
        }
        return this.duty?.name() ?? `going along with ${this.leaderName}`;
    }

    /** How the team is doing, written to the bot. */
    describe(): string {
        const { bot } = this;
        const lines: string[] = [];
        if (this.plan) {
            lines.push(`What you agreed to do together: ${this.plan}.`);
        }
        if (this.leader === null) {
            lines.push('They come along with you, so you decide where to go. You help them when they are attacked.');
        } else if (this.errand) {
            lines.push(`You are doing something by yourself first and go back to ${this.leaderName} by yourself when that is done.`);
        } else if (this.post) {
            lines.push(`You stay here${this.post.meet ? ` until ${this.leaderName} shows up` : `. Use follow or team_up to go along with ${this.leaderName} again`}.`);
        } else {
            lines.push(this.joins ? `You go wherever ${this.leaderName} goes and do what they do: fight, work, use the bank. That goes by itself.` : `You are just walking along with ${this.leaderName}.`);
        }
        for (const name of this.members) {
            const player = this.find(name);
            if (!player) {
                lines.push(`${this.nameOf(name)} is not in the game.`);
            } else if (!bot.eyes.sees(player)) {
                lines.push(`${player.displayName} is ${this.whereIs(player)}.`);
            } else {
                const opponent = opponentOf(player);
                lines.push(`${player.displayName} has ${player.levels[PlayerStat.HITPOINTS]} of ${player.baseLevels[PlayerStat.HITPOINTS]} hitpoints${opponent ? ` and is fighting ${nameOf(opponent)}` : ''}.`);
            }
        }
        lines.push(`You have ${bot.pack.items(type => foods.has(type.id)).length || 'no'} pieces of food with you.`);
        return lines.join(' ');
    }

    private whereIs(player: Player): string {
        const { player: me } = this.bot;
        if (distance(me, player) <= 25 && me.level !== player.level) {
            return player.level > me.level ? 'upstairs' : 'downstairs';
        }
        const surface = { x: player.x, z: player.z % 6400 };
        return placeName(player).endsWith('nowhere') && player.z > surface.z ? `under the ground ${whereabouts(surface)}` : whereabouts(player);
    }

    /** Something worth talking about. Goes in the journal and, if urgent enough, to the language model. */
    private remark(topic: string, text: string, urgency: number = Urgency.BANTER, cooldown: number = 300): void {
        const now = World.currentTick;
        if (now < (this.remarks.get(topic) ?? -1)) {
            return;
        }
        this.remarks.set(topic, now + cooldown);
        this.bot.cortex.journal.add(text);
        this.bot.trace('party', text);
        if (urgency > 0 && this.humanAround) {
            this.bot.cortex.ponder(`${text[0].toUpperCase()}${text.slice(1)}.`, urgency);
        }
    }

    // ---- joining and leaving

    /** Teams up with somebody: we go along with them, or they come along with us. */
    join(player: Player, options: { lead?: boolean; joins?: boolean; plan?: string } = {}): void {
        const { bot } = this;
        const me = bot.player.username;
        if (this.team && this.leader !== null && !this.isMember(player)) {
            this.leave();
        }
        const isNew = !this.isMember(player);
        Team.unite(player.username, me);

        // two people who follow each other get nowhere
        this.leader = options.lead || this.isFollowedBy(player) ? null : player.username;
        this.joins = options.joins ?? true;
        this.goAlong();
        if (isNew) {
            this.plan = null;
            this.armed = false;
            this.since = World.currentTick;
            this.remarks.clear();
        }
        if (options.plan) {
            this.agreeOn(options.plan);
        }
        if (!isNew) {
            return;
        }
        // walking is no longer something to stop for when somebody talks
        bot.mind.cancel('going somewhere');
        bot.mind.cancel('talking');
        bot.memory.meet(player.displayName).human ||= isHuman(player);
        bot.memory.feel(player.displayName, 0.05);
        if (isHuman(player)) {
            World.bots?.treasure(bot, player.username);
            bot.bedtime = Math.max(bot.bedtime, this.since + EVENING);
        } else {
            this.companion(player.username)?.welcome(bot.player, this.leader !== null);
        }
    }

    /** Decides what to do together, and gets what that takes before anything else. */
    private agreeOn(plan: string): void {
        this.plan = plan;
        this.armed = false;
        this.needsSupplies ||= this.joins && this.quarryOfPlan !== null && (lacksShield(this.bot, this.quarryOfPlan) || isUnarmed(this.bot) || (isHungry(this.bot) && bankedRations(this.bot) > 0));
    }

    /** What we are out to kill, if that is what we agreed on. */
    private get quarryOfPlan(): Quarry | null {
        return this.plan ? quarryIn(this.plan) : null;
    }

    private isFollowedBy(player: Player): boolean {
        const seen: Set<string> = new Set();
        for (let name: string | null = player.username; name !== null && !seen.has(name);) {
            seen.add(name);
            name = this.companion(name)?.leader ?? null;
            if (name === this.bot.player.username) {
                return true;
            }
        }
        return false;
    }

    /** Another bot has decided to team up with us. Whether we like that is for the language model. */
    private welcome(player: Player, follows: boolean): void {
        this.since = World.currentTick;
        this.remark(`welcome ${player.username}`, follows ? `${player.displayName} teamed up with you and comes along with you` : `${player.displayName} wants you to come along, use team_up if you agree`);
    }

    /** Goes along again after staying behind or doing something else. */
    goAlong(): void {
        this.post = null;
        this.errand = null;
        this.noWayUntil = -1;
        this.mendingUntil = -1;
    }

    /** Stays here while the others go on. */
    hold(): void {
        this.settle({ ...this.bot.legs.here, name: placeName(this.bot.player), meet: false });
    }

    /** Goes somewhere ahead of the others and waits for them there. */
    goAhead(place: Place & { name: string }): void {
        this.errand = null;
        this.settle({ x: place.x, z: place.z, level: place.level, name: place.name, meet: true });
    }

    private settle(post: Omit<Post, 'since' | 'until' | 'reached'>, patience: number = Infinity): void {
        const now = World.currentTick;
        this.post = { ...post, since: now, until: now + patience, reached: false };
    }

    /** Does something by ourselves first, see {@link Life.start}. */
    goOnErrand(activity: Activity): void {
        if (this.leader !== null) {
            this.goAlong();
            this.errand = { activity, since: World.currentTick, begun: false };
            this.bot.mind.cancel(COMPANY);
        }
    }

    /** Goes our own way again. */
    leave(): void {
        const { bot, team } = this;
        if (!team) {
            return;
        }
        const minutes = Math.round((World.currentTick - this.since) / 100);
        if (minutes >= 5) {
            // also when they are the ones who left, in which case they are no longer in the team
            const names = [...this.trails.values()].map(({ name }) => name);
            for (const name of names) {
                bot.memory.feel(name, 0.1);
                bot.memory.note(name, `you teamed up with them before${this.plan ? `, to ${this.plan}` : ''}`);
            }
            bot.memory.record(`went around with ${names.join(' and ')} for ${minutes} minutes${this.plan ? `, to ${this.plan}` : ''}`);
            // whatever we were doing before that is long forgotten
            bot.life.stop();
        }
        team.remove(bot.player.username);
        if (![...team.members].some(name => !this.isHumanName(name))) {
            team.disband();
        }
        this.forget();
        for (const name of [COMPANY, HELPING, WAITING, PREPARING, RETURNING]) {
            bot.mind.cancel(name);
        }
    }

    private forget(): void {
        this.leader = null;
        this.joins = true;
        this.plan = null;
        this.goAlong();
        this.foe = null;
        this.orders = null;
        this.grudge = null;
        this.quarry = null;
        this.duty = null;
        this.chore = null;
        this.needsSupplies = false;
        this.trails.clear();
        this.shunned.clear();
        this.judged.clear();
        this.unreachable = new WeakSet();
        this.sharedAt.clear();
    }

    /** It is over, not because we decided so. */
    private finish(reason: string): void {
        this.leave();
        this.remarks.clear();
        this.remark('over', `${reason}, so you are on your own again`, Urgency.OVERHEARD);
    }

    /** Somebody is no longer in the team. */
    private partWith(username: string): void {
        const name = this.nameOf(username);
        const others = [...this.members];
        const successor = others.find(other => this.isHumanName(other) && this.find(other));
        if (others.length === 0 || (this.leader === username && !successor)) {
            this.finish(`${name} is no longer with you`);
            return;
        }
        this.trails.delete(username);
        if (this.leader === username) {
            this.leader = successor!;
            this.remark(`left ${username}`, `${name} is no longer with you, you carry on with ${this.leaderName}`);
        } else {
            this.remark(`left ${username}`, `${name} is no longer with you`);
        }
    }

    /** Somebody we are with turns on us, after which nobody wants them around anymore. How to deal with it is up to `Trouble`. */
    private fallOutWith(player: Player): void {
        const { username, displayName } = player;
        this.bot.memory.note(displayName, 'attacked you while you were teamed up');
        this.bot.memory.feel(displayName, -0.3);
        this.remark(`traitor ${username}`, `${displayName}, who you are teamed up with, attacks you`, Urgency.ALARM);
        this.team?.remove(username);
        this.partWith(username);
    }

    /** Everything worth going on with after the server was down. Only when there is a human who might come back to it. */
    snapshot(): TeamContext | null {
        const { leader, joins, plan, post, errand } = this;
        // some of them may have been sent away already
        const members = new Set([...this.trails.keys(), ...this.members]);
        if (!this.team || ![...members].some(username => this.isHumanName(username))) {
            return null;
        }
        return {
            members: [...members].map(username => ({ username, name: this.nameOf(username), human: this.isHumanName(username) })),
            leader,
            joins,
            plan,
            post: post && { x: post.x, z: post.z, level: post.level, name: post.name, meet: post.meet, patience: post.until === Infinity ? null : Math.max(0, post.until - World.currentTick) },
            errand: errand !== null
        };
    }

    /**
     * Goes on with the team we were in when we were last here, after what we were doing by ourselves if there was
     * something. The others may need a while to get back in.
     */
    resume(context: TeamContext, errand: Activity | null): void {
        const { bot } = this;
        const now = World.currentTick;
        for (const { username, name, human } of context.members) {
            Team.unite(username, bot.player.username);
            this.trails.set(username, { x: -1, z: -1, level: 0, name, movedAt: now, leftAt: now, aliveAt: now, seenAt: now, goneAt: now, patience: PATIENCE.serverDown, down: false, human });
        }
        this.leader = context.leader;
        this.joins = context.joins;
        this.since = now;
        if (context.plan) {
            this.agreeOn(context.plan);
        }
        if (context.post) {
            this.settle(context.post, context.post.patience ?? Infinity);
        }
        if (context.errand && errand) {
            this.goOnErrand(errand);
        }
        bot.bedtime = Math.max(bot.bedtime, now + EVENING);
    }

    reset(): void {
        if (!this.bot.numb) {
            this.leave();
        }
        this.forget();
        this.remarks.clear();
    }

    // ---- every tick

    perceive(stimulus: Stimulus): boolean | void {
        const { bot } = this;
        if (stimulus.kind === 'hurt') {
            // people who hit each other anywhere else have agreed to do so
            const traitor = wildernessLevel(bot.player) > 0 && attackers(bot).find(foe => foe instanceof Player && this.isMember(foe));
            if (traitor) {
                this.fallOutWith(traitor as Player);
            } else {
                this.takeInStride();
            }
        } else if (stimulus.kind === 'death') {
            this.armed = false;
            this.post = null;
            this.foe = null;
            this.grudge = null;
            this.needsSupplies = this.team !== null;
        } else if (stimulus.kind === 'chat') {
            const trail = this.trails.get(stimulus.from.username);
            if (trail) {
                trail.aliveAt = World.currentTick;
            }
        } else if (stimulus.kind === 'request' && stimulus.what === 'trade' && this.giver?.name === stimulus.from && World.currentTick < this.giver.until) {
            const giver = bot.eyes.player(stimulus.from);
            if (giver) {
                bot.mind.interrupt({ name: 'accepting a gift', priority: Priority.TRADE, ttl: 10, flow: () => trade(bot, giver, { give: [], fair: theirs => theirs.length > 0, patience: 30 }) });
                return true;
            }
        }
    }

    /**
     * When we go out to fight together it is no surprise that something hits us: that is dealt with here, see
     * {@link brawl} and {@link run}. Unless we are all by ourselves at the moment.
     */
    private takeInStride(): void {
        const { bot } = this;
        const leader = this.leaderPlayer;
        const together = this.foe !== null || (leader !== null && bot.eyes.sees(leader));
        const event = bot.eyes.npcs(npc => npc.target === bot.player && npcDebugName(npc.type).startsWith('macro_')).length > 0;
        if (this.isFollowing && this.joins && together && !event && bot.mind.focus?.name !== 'trouble') {
            bot.mind.cancel('trouble');
        }
    }

    tick(): void {
        const { bot } = this;
        if (!this.team) {
            return;
        }
        if (this.isFollowing) {
            // whoever took us here knows the way out
            bot.mind.cancel('marooned');
        }
        this.observe();
        if (!this.team || this.goesToBed()) {
            return;
        }
        this.supervise();
        if (this.isFollowing) {
            bot.mind.interrupt({ name: COMPANY, priority: Priority.COMPANY, ttl: 5, flow: () => this.accompany() });
        }
        if (!this.isFollowing || this.isTradingInTeam) {
            this.lookAfterOthers();
        }
    }

    /** Keeps track of where everybody is and what they are up to. */
    private observe(): void {
        const { bot } = this;
        const now = World.currentTick;
        for (const username of [...this.trails.keys()]) {
            if (this.team && !this.team.members.has(username)) {
                this.partWith(username);
            }
        }
        if (this.leader !== null && !this.team?.members.has(this.leader)) {
            // left again before we got to see them
            this.partWith(this.leader);
        }
        for (const username of this.members) {
            const player = this.find(username);
            const trail = this.trails.get(username) ?? {
                x: -1,
                z: -1,
                level: 0,
                name: this.nameOf(username),
                movedAt: now,
                leftAt: now,
                aliveAt: now,
                seenAt: now,
                goneAt: -1,
                patience: PATIENCE.loggedOut,
                down: false,
                human: this.isHumanName(username)
            };
            this.trails.set(username, trail);
            if (!player) {
                this.miss(username, trail);
                continue;
            }
            if (trail.goneAt !== -1) {
                trail.goneAt = -1;
                trail.patience = PATIENCE.loggedOut;
                trail.aliveAt = now;
                trail.seenAt = now;
                // they may be back at the other side of the world
                this.wentOff ||= this.leader === null;
                this.remark(`back ${username}`, `${trail.name} is back in the game${this.plan ? `, and you were going to ${this.plan} together` : ''}`, isHuman(player) ? Urgency.OVERHEARD : Urgency.BANTER);
            }
            if (player.x !== trail.x || player.z !== trail.z || player.level !== trail.level) {
                trail.movedAt = now;
            }
            if (trail.movedAt === now || player.target !== null) {
                trail.aliveAt = now;
            }
            if (bot.eyes.sees(player)) {
                trail.seenAt = now;
            }
            if (isDown(player) && !trail.down) {
                this.mourn(player, trail);
            } else if (!isDown(player) && healthOf(player) < 0.35 && bot.eyes.sees(player)) {
                this.remark(`hurt ${username}`, `${trail.name} has only ${player.levels[PlayerStat.HITPOINTS]} hitpoints left`, Urgency.BANTER, 300);
            }
            trail.down = isDown(player);
            trail.x = player.x;
            trail.z = player.z;
            trail.level = player.level;
        }

        const leader = this.leaderPlayer;
        if (leader) {
            this.watchLeader(leader, this.trails.get(leader.username)!);
        }
    }

    private miss(username: string, trail: Trail): void {
        const now = World.currentTick;
        if (trail.goneAt === -1) {
            trail.goneAt = now;
            this.remark(`gone ${username}`, `${trail.name} left the game, maybe they come right back`, Urgency.BANTER, 50);
        } else if (now - trail.goneAt > trail.patience && !this.friendsWaitingFor(username)) {
            this.team?.remove(username);
            this.partWith(username);
        }
    }

    /** Whether others in the team have not given up on somebody yet. */
    private friendsWaitingFor(username: string): boolean {
        return [...this.members].some(name => {
            const trail = this.companion(name)?.trails.get(username);
            return trail && trail.goneAt !== -1 && World.currentTick - trail.goneAt <= trail.patience;
        });
    }

    /** The side of this story of another bot in the team. */
    private companion(username: string): Party | null {
        const player = this.find(username);
        return player && !isHuman(player) ? (player as Player & { bot: Bot }).bot.party : null;
    }

    private mourn(player: Player, trail: Trail): void {
        const { bot } = this;
        if (!bot.eyes.sees(player)) {
            this.remark(`dead ${player.username}`, `${trail.name} died`, Urgency.ALARM, 50);
            return;
        }
        this.remark(`dead ${player.username}`, `${trail.name} died right next to you. What they dropped is theirs, so you leave it alone`, Urgency.ALARM, 50);
        if (this.isLeader(player) && this.isFollowing) {
            this.grudge = this.foe;
            // they will come back for their things
            this.settle({ ...bot.legs.here, name: placeName(bot.player), meet: true }, PATIENCE.corpse);
        }
    }

    private watchLeader(leader: Player, trail: Trail): void {
        const { bot } = this;
        const now = World.currentTick;
        const chore = choreOf(leader);
        if (chore) {
            this.chore = { chore, until: now + 15 };
        } else if (this.chore && now > this.chore.until) {
            this.chore = null;
        }

        const opponent = opponentOf(leader);
        if (opponent instanceof Npc) {
            this.quarry = { kind: nameOf(opponent), until: now + 25 };
        } else if (this.quarry && now > this.quarry.until) {
            this.quarry = null;
        }

        const idle = now - trail.aliveAt;
        if (idle > PATIENCE.asleep) {
            this.finish(`${trail.name} has not moved for a quarter of an hour`);
            return;
        }
        if (idle > PATIENCE.idle) {
            this.remark('idle', `${trail.name} has been standing still for ${Math.round(idle / 100)} minutes without saying anything`, Urgency.BANTER, 1000);
        }
        if (this.isFollowing && !this.post && !this.needsSupplies && !this.isMending && now - trail.seenAt === 4) {
            const far = bot.legs.distanceTo(leader);
            this.remark('out of sight', `you lost sight of ${trail.name}, who is ${this.whereIs(leader)} now. You go after them${far > 150 ? ', but it is a long walk' : ''}`, far > 150 ? Urgency.OVERHEARD : 0, 20);
        }
        if (this.isFollowing && wildernessLevel(leader) > 0 && wildernessLevel(bot.player) === 0 && bot.eyes.sees(leader)) {
            this.remark('wilderness', `${trail.name} walks into the wilderness, where other players can attack you and you can lose your things. You go along, unless you call stop or leave_team`, Urgency.ALARM, 1000);
        }
    }

    /** Checks whether it is time to stop waiting, or to go back to the others. */
    private supervise(): void {
        const { bot, post, errand } = this;
        const now = World.currentTick;
        const leader = this.leaderPlayer;
        if (post) {
            const together = leader && bot.eyes.sees(leader) && bot.eyes.distanceTo(leader) <= 8 && !isDown(leader);
            if (now > post.until || (post.meet && post.reached && together)) {
                this.post = null;
            } else if (now - post.since > 600 && !together) {
                this.remark('waiting', `you have been waiting for ${this.leaderName} at ${post.name} for ${Math.round((now - post.since) / 100)} minutes`, Urgency.BANTER, 600);
            }
        }
        if (errand) {
            // it can be over before we get to see it
            errand.begun ||= bot.life.since >= errand.since;
            const alone = now - (this.trails.get(this.leader!)?.seenAt ?? now);
            if (errand.begun ? bot.life.activity !== errand.activity : now - errand.since > 400) {
                this.errand = null;
                this.remark('errand', `you are done with ${errand.activity.name} and go back to ${this.leaderName}`, Urgency.BANTER, 10);
            } else if (alone > PATIENCE.errand && now - errand.since > PATIENCE.errand) {
                bot.life.stop();
            }
        }
    }

    /** Whether we have something that belongs to a human who is with us. */
    private get owesHuman(): boolean {
        return this.humansNearby.some(({ username }) => this.bot.memory.haul.dueTo(username) > 100);
    }

    /** At the end of the day we say goodbye before we go. */
    private goesToBed(): boolean {
        const { bot } = this;
        const now = World.currentTick;
        if (now < bot.bedtime - 60) {
            return false;
        }
        this.remark('bedtime', `it is getting late and you have to go in a minute. Say goodbye to the others${this.owesHuman ? ', and give them their share of the loot' : ''}`, Urgency.ALARM, 10000);
        if (now > bot.bedtime + 40 && (!bot.cortex.inConversation || now > bot.bedtime + 200) && !isInCombat(bot)) {
            this.leave();
            bot.life.stop();
        }
        return this.team === null;
    }

    // ---- going along with somebody

    private readonly duties: readonly Duty[] = [
        { name: () => 'running for your life', rank: Priority.DANGER, due: () => this.isLosing, flow: () => this.run() },
        { name: () => 'getting food and gear from the bank', rank: Priority.PARTY, due: () => this.needsSupplies && !isInCombat(this.bot), flow: () => this.resupply() },
        { name: () => 'getting your breath back', rank: Priority.COMPANY, due: () => this.isMending, flow: () => this.mend() },
        { name: () => 'picking up what you got', rank: Priority.COMPANY, due: () => this.pickings, flow: () => this.collect(), leash: 10 },
        { name: () => (this.foe ? `fighting ${nameOf(this.foe)} together with ${this.leaderName}` : 'fighting'), rank: Priority.PARTY, due: () => this.spotFoe(), flow: () => this.brawl(), leash: 10 },
        { name: () => `going after ${this.leaderName}`, rank: Priority.COMPANY, due: () => this.isBehind, flow: () => this.catchUp() },
        { name: () => 'sharing your food', rank: Priority.TRADE, due: () => this.needy(), flow: () => this.share(), leash: 10 },
        { name: () => `using the bank together with ${this.leaderName}`, rank: Priority.TRADE, due: () => this.couldBank, flow: () => this.useBank(), leash: 14 },
        { name: () => `${this.chore?.chore.name ?? 'working'} next to ${this.leaderName}`, rank: Priority.COMPANY, due: () => this.canJoinIn, flow: () => this.joinIn(), leash: 10 },
        { name: () => `hanging around with ${this.leaderName}`, rank: Priority.COMPANY, due: () => true, flow: () => this.hangAround() }
    ];

    /** What the body does for as long as we go along with somebody. */
    private *accompany(): Flow<void> {
        const { bot } = this;
        yield* rest(bot.between(1, 3));
        while (this.isFollowing) {
            const { player, hands } = bot;
            if (isDown(player)) {
                yield* rest(1);
                continue;
            }
            if (player.containsModalInterface() && !hands.canContinue) {
                // a warning, or something somebody else left open
                hands.closeInterface();
                yield* rest(1);
                continue;
            }
            const started = World.currentTick;
            const index = this.duties.findIndex(duty => duty.due());
            const urgent = this.duties.slice(0, index);
            this.duty = this.duties[index];
            yield* bot.mind.shielded(
                this.duty.rank,
                asLongAs(() => this.isFollowing && !urgent.some(duty => duty.due()), this.duty.flow())
            );
            if (World.currentTick === started) {
                yield* rest(1);
            }
        }
    }

    /** Whether the one we follow is getting too far away. */
    private get isBehind(): boolean {
        const { bot, post } = this;
        const now = World.currentTick;
        if (now < this.noWayUntil) {
            return false;
        }
        if (post) {
            return !post.reached || !bot.eyes.at(post, 4);
        }
        const leader = this.leaderPlayer;
        const trail = this.leader && this.trails.get(this.leader);
        if (!leader || !trail || isDown(leader)) {
            return false;
        }
        const away = leader.level === bot.player.level ? bot.eyes.distanceTo(leader) : Infinity;
        return away > (this.duty?.leash ?? (now - trail.movedAt <= 1 ? 1 : 3));
    }

    private *catchUp(): Flow<void> {
        const { bot, post } = this;
        const { eyes } = bot;
        if (post) {
            if (yield* bot.legs.goTo(post, { radius: post.meet ? 3 : 1 })) {
                post.reached = true;
            } else if (this.post === post) {
                this.post = null;
                this.remark('no way', `you can not get to ${post.name}`, Urgency.OVERHEARD, 50);
            }
            return;
        }
        const leader = this.leaderPlayer;
        const trail = this.leader && this.trails.get(this.leader);
        if (!leader || !trail) {
            return;
        }

        const inTouch = () => World.currentTick >= this.blockedUntil && eyes.sees(leader) && leader.level === bot.player.level && eyes.distanceTo(leader) <= 9 && eyes.canSee(leader);
        if (inTouch()) {
            const arrived = () => (World.currentTick - trail.movedAt > 1 && eyes.distanceTo(leader) <= 2) || !inTouch();
            if (!(yield* follow(bot, this.guide(leader), arrived)) || !inTouch()) {
                this.blockedUntil = World.currentTick + 12;
            }
        } else if (yield* goAfter(bot, leader, () => inTouch() || (eyes.at(leader, 2) && eyes.canSee(leader)))) {
            this.blockedUntil = -1;
            this.deadEnds = 0;
        } else if (++this.deadEnds <= 3) {
            // they, or we, are just in the middle of something: a gate, a web, a flight of stairs
            const { x, z } = bot.player;
            bot.hands.walk(x + bot.between(-2, 2), z + bot.between(-2, 2));
            yield* rest(bot.between(2, 4));
        } else {
            this.deadEnds = 0;
            this.noWayUntil = World.currentTick + 40;
            this.remark('no way', `you can not get to where ${trail.name} is (${this.whereIs(leader)}), so you wait for them here`, Urgency.OVERHEARD);
        }
    }

    /** Whom to walk behind. When there are more of us we walk in a line instead of all on the same tile. */
    private guide(leader: Player): Player {
        const { bot } = this;
        const line = bot.eyes
            .players(other => other !== leader && this.isMember(other) && this.companion(other.username)?.isLeader(leader) === true && distance(other, leader) <= 4)
            .filter(other => other.username < bot.player.username)
            .sort((a, b) => (a.username < b.username ? 1 : -1));
        return line[0] ?? leader;
    }

    private *hangAround(): Flow<void> {
        const leader = this.leaderPlayer;
        if (leader && !this.post && this.bot.eyes.sees(leader)) {
            yield* linger(this.bot, leader);
        } else {
            yield* rest(this.bot.between(2, 5));
        }
    }

    // ---- fighting

    /** What to fight right now, if anything. */
    private spotFoe(): Foe | null {
        const now = World.currentTick;
        if (this.spotted.at !== now) {
            this.spotted = { at: now, foe: this.lookForFoe() };
        }
        return this.spotted.foe;
    }

    private lookForFoe(): Foe | null {
        const { bot, team } = this;
        if (this.orders && !this.isThere(this.orders)) {
            this.orders = null;
        }
        if (team?.target instanceof Npc ? !bot.eyes.isAlive(team.target) : team?.target && isDown(team.target)) {
            team!.target = null;
        }
        for (const target of [this.orders, team?.target ?? null]) {
            if (target && this.canTake(target, true)) {
                return target;
            }
        }
        if (this.isTradingInTeam) {
            // we do not start anything new, but there is no trading either while something is after one of us
            const partner = this.find(dealingWith(bot)!);
            return [...pursuers(bot, bot.player), ...(partner && this.joins ? pursuers(bot, partner) : [])].find(foe => this.canTake(foe)) ?? null;
        }
        if (this.grudge && (!this.isThere(this.grudge) || !this.post || distance(this.grudge, this.post) > 12)) {
            this.grudge = null;
        }
        if (this.grudge && this.canTake(this.grudge)) {
            return this.grudge;
        }
        if (!this.isFollowing && opponentOf(bot.player) !== null && this.foe === null && !this.friends.some(friend => healthOf(friend) < 0.5)) {
            // they can take care of themselves while we finish this
            return null;
        }
        const friends = this.joins ? this.friends : [];
        const leader = friends.find(friend => this.isLeader(friend)) ?? null;
        if (this.isFollowing) {
            const trail = this.leader && this.trails.get(this.leader);
            if (!leader || !trail || bot.eyes.distanceTo(leader) > (this.foe ? 13 : 10)) {
                return null;
            }
            friends.sort((a, b) => Number(b === leader) - Number(a === leader));
        }

        const candidates: Foe[] = [];
        for (const friend of friends) {
            const opponent = opponentOf(friend);
            candidates.push(...(opponent ? [opponent] : []), ...pursuers(bot, friend));
        }
        if (this.isFollowing && (this.foe !== null || World.currentTick - this.trails.get(this.leader!)!.movedAt > 2)) {
            // only when we are not on our way to somewhere
            const own = pursuers(bot, bot.player);
            candidates.splice(leader && candidates.length > 0 && isMulti(bot.player) ? 1 : 0, 0, ...own);
        }
        // finish what we started, unless the one we follow goes for something else
        const usable = candidates.filter(foe => this.canTake(foe));
        const shared = leader && opponentOf(leader);
        if (this.foe && usable.includes(this.foe) && !(shared && usable.includes(shared))) {
            return this.foe;
        }
        return usable[0] ?? (leader && this.lookForAnother(leader));
    }

    private get isTradingInTeam(): boolean {
        const partner = dealingWith(this.bot);
        return partner !== null && this.members.has(partner);
    }

    /** Whether something is still around and alive. */
    private isThere(foe: Foe): boolean {
        return this.bot.eyes.sees(foe) && (foe instanceof Player ? !isDown(foe) : this.bot.eyes.isAlive(foe));
    }

    /** Where everybody has to have their own, we take the next one of what the others are killing. */
    private lookForAnother(leader: Player): Npc | null {
        const { bot, quarry, foe } = this;
        if (!quarry || !this.isFollowing) {
            return null;
        }
        if (foe instanceof Npc && nameOf(foe) === quarry.kind && this.canTake(foe) && distance(foe, leader) <= 14) {
            return foe;
        }
        if (health(bot) < 0.4 && rations(bot) === 0) {
            return null;
        }
        const npc = anotherOne(bot, quarry.kind, leader, 10, candidate => (this.shunned.get(candidate) ?? 0) > World.currentTick || isClaimed(bot, candidate));
        return npc && !isMulti(npc) && this.judge(npc) === null ? npc : null;
    }

    /** Whether we can and want to fight something. */
    private canTake(foe: Foe, ordered: boolean = false): boolean {
        const { bot } = this;
        if (!bot.eyes.sees(foe) || (this.shunned.get(foe) ?? 0) > World.currentTick) {
            return false;
        }
        if (foe instanceof Player) {
            if (isDown(foe) || objection(bot, foe) !== null) {
                return false;
            }
            const occupied = isOccupied(bot, foe);
            if (occupied) {
                this.remark('one on one', `you would help against ${foe.displayName}, but it is one against one here`, Urgency.ALARM, 100);
            }
            return !occupied;
        }
        if (!bot.eyes.isAlive(foe) || (!isMulti(foe) && isClaimed(bot, foe))) {
            return false;
        }
        if (ordered || foe.target === bot.player) {
            return true;
        }
        const problem = this.judge(foe);
        if (problem) {
            this.remark('danger', `${problem}, so you stay out of the fight`, Urgency.BANTER, 500);
        }
        return problem === null;
    }

    /** Whether something is out of our league. Looked at again every now and then. */
    private judge(npc: Npc): string | null {
        const now = World.currentTick;
        const known = this.judged.get(npc);
        if (known && now - known.at < 20) {
            return known.verdict;
        }
        const verdict = threat(this.bot, npc, this.friends);
        this.judged.set(npc, { at: now, verdict });
        return verdict;
    }

    private *brawl(): Flow<void> {
        const { bot } = this;
        const foe = this.spotFoe();
        if (!foe) {
            return;
        }
        this.foe = foe;
        const ordered = this.orders === foe;
        try {
            if (!this.armed) {
                this.armed = true;
                yield* armUp(bot, this.gear);
            }
            yield* rest(bot.between(1, 2));
            const stop = () => this.spotFoe() !== foe;
            const result = foe instanceof Npc ? yield* fight(bot, foe, { unless: stop, patience: 25 }) : yield* fightPlayer(bot, foe, stop);
            const now = World.currentTick;
            if (result === 'won') {
                this.lootUntil = now + PATIENCE.loot;
                this.treats = new Set(foe instanceof Npc ? QUARRIES.find(({ npcs }) => npcs.includes(npcDebugName(foe.type)))?.keep : []);
            } else if (result !== 'stopped') {
                this.shunned.set(foe, now + (result === 'taken' ? 10 : 40));
            }
            if (ordered && result !== 'stopped') {
                this.orders = null;
                bot.cortex.journal.add(result === 'won' ? `you killed ${nameOf(foe)}` : `you could not get to fight ${nameOf(foe)}${result === 'taken' ? ', somebody else was first' : ''}`);
            }
            if (this.grudge === foe && result !== 'stopped') {
                this.grudge = null;
            }
            if (this.team?.target === foe && result === 'won') {
                this.team.target = null;
            }
            if (isHungry(bot) && now - bot.senses.lastHurt < 100) {
                const pieces = bot.pack.items(type => foods.has(type.id)).length;
                this.remark('food', pieces === 0 ? 'you have no food left' : `you are running out of food, you have ${pieces} left`, Urgency.BANTER, 600);
            }
            if (result === 'won') {
                // it takes a moment to fall over
                yield* until(() => this.spoils() || pursuers(bot, bot.player).length > 0, 5);
            }
        } finally {
            this.foe = null;
            this.foughtAt = World.currentTick;
        }
    }

    /** Goes for something or somebody, because we said so. In places where more people can hit it, the others in the team join in. */
    attack(foe: Foe): void {
        const { bot, team } = this;
        this.shunned.delete(foe);
        this.orders = foe;
        if (team && isMulti(foe)) {
            team.target = foe;
        }
        if (!this.isFollowing) {
            bot.mind.interrupt({ name: HELPING, priority: Priority.PARTY, ttl: 20, flow: () => this.help() });
        }
    }

    /** Forgets about what we wanted to attack. */
    standDown(): void {
        if (this.team && this.orders !== null && this.team.target === this.orders) {
            this.team.target = null;
        }
        this.orders = null;
        this.grudge = null;
        this.bot.mind.cancel(HELPING);
    }

    /** Fights and takes what comes out of it, for as long as there is something to fight. */
    private *help(): Flow<void> {
        while (this.spotFoe()) {
            yield* this.brawl();
            while (this.pickings) {
                yield* this.collect();
            }
        }
        this.bot.hands.stop();
    }

    // ---- when it goes wrong

    /** Whether we are about to die and have nothing left to do about it. */
    private get isLosing(): boolean {
        const { bot } = this;
        const foes = isInCombat(bot) ? pursuers(bot, bot.player) : [];
        if (foes.length === 0) {
            return false;
        }
        const starving = rations(bot) === 0 && bot.player.levels[PlayerStat.HITPOINTS] <= bot.reflexes.panicLevel;
        return starving || (health(bot) < 0.5 && foes.some(foe => foe instanceof Npc && this.judge(foe) !== null));
    }

    private *run(): Flow<void> {
        const { bot } = this;
        this.needsSupplies = true;
        this.remark('run', `you have ${bot.player.levels[PlayerStat.HITPOINTS]} hitpoints left and ${rations(bot) === 0 ? 'nothing to eat' : 'it hits too hard'}, so you run for it`, Urgency.ALARM, 100);
        const bank = nearestBank(bot);
        if (bank) {
            yield* asLongAs(() => isInCombat(bot), bot.legs.goTo(bank, { radius: 3 }));
        } else {
            yield* rest(1);
        }
    }

    /** Gets whatever the bank has to get back into the fight, for example after dying. */
    private *resupply(): Flow<void> {
        const { bot } = this;
        if (lacksShield(bot, this.quarryOfPlan) && bot.pack.owned(DRAGON_SHIELD) === 0) {
            this.remark('shield', `you ask the Duke of Lumbridge for a shield against dragons before you go back to ${this.leaderName}`, 0, 100);
            if (!(yield* askForShield(bot, () => this.team === null))) {
                this.remark('no shield', 'you did not get a shield against dragons from the Duke of Lumbridge', Urgency.OVERHEARD, 1000);
                this.needsSupplies = false;
                return;
            }
        }
        const isExposed = lacksShield(bot, this.quarryOfPlan) && !bot.pack.has(DRAGON_SHIELD);
        if (!isUnarmed(bot) && !isExposed && (!isHungry(bot) || bankedRations(bot) === 0)) {
            // nothing to be had there
            this.needsSupplies = false;
            yield* armUp(bot, this.gear);
            if (rations(bot) === 0 && health(bot) < 0.5) {
                this.mendingUntil = World.currentTick + 500;
                this.remark('mending', `you have ${bot.player.levels[PlayerStat.HITPOINTS]} hitpoints left and no food, also not in the bank, so you stay out of harm's way for a while. Somebody could bring you some`, Urgency.ALARM, 500);
            }
            return;
        }
        this.remark('supplies', `you get ${isUnarmed(bot) || isExposed ? 'your gear' : 'food'} from the bank before you go back to ${this.leaderName}`, 0, 100);
        if (yield* stockUp(bot, nearestBank(bot), this.gear)) {
            this.armed = true;
            yield* eatUp(bot, 0.8);
        }
        this.needsSupplies = false;
    }

    /** What we have to wear for what we agreed on, whatever else we have. */
    private get gear(): readonly string[] {
        return gearFor(this.quarryOfPlan);
    }

    /** Whether going back to the others would be the end of us. */
    private get isMending(): boolean {
        return World.currentTick < this.mendingUntil && health(this.bot) < 0.5;
    }

    /** Waits at a bank, where nothing is after us, until we are ourselves again or somebody gives us something to eat. */
    private *mend(): Flow<void> {
        const { bot } = this;
        const bank = nearestBank(bot);
        if (rations(bot) > 0) {
            yield* eatUp(bot, 0.8);
        } else if (bank && !bot.eyes.at(bank, 5)) {
            yield* bot.legs.goTo(bank, { radius: 3 });
        }
        yield* until(() => rations(bot) > 0 || !this.isMending, 50);
    }

    // ---- being good company

    /** Something on the ground that is ours: from what we killed, never from the others. */
    private spoils(): Obj | null {
        const { bot } = this;
        const { player, eyes, pack } = bot;
        if (World.currentTick > this.lootUntil || isDown(player)) {
            return null;
        }
        // nobody runs to the feet of a monster for an arrow, that can wait until it is dead
        const quiver = this.foe === null ? (pack.worn.get(Slot.QUIVER)?.id ?? -1) : -1;
        return eyes.obj(obj => obj.receiver64 === player.hash64 && !this.unreachable.has(obj) && (!pack.isFull || pack.count(obj.type) > 1) && (obj.type === quiver || wants(bot, obj, this.treats)), 8);
    }

    /** The same, as long as nothing more important is going on. The next one to fight can wait, or we would never get to it. */
    private get pickings(): Obj | null {
        const obj = this.spoils();
        const isBusy = () => this.orders !== null || pursuers(this.bot, this.bot.player).length > 0 || this.friends.some(friend => healthOf(friend) < 0.5 && pursuers(this.bot, friend).length > 0);
        return obj && !isBusy() ? obj : null;
    }

    /** We picked up something that came out of a fight. When others were there it is not only ours. */
    gained(id: number, count: number): void {
        const { bot } = this;
        const present = this.friends.map(friend => friend.username);
        if (present.length === 0 || id === bot.pack.worn.get(Slot.QUIVER)?.id) {
            return;
        }
        bot.memory.haul.add(plainOf(id), count, present);
        for (const username of present) {
            if (this.isHumanName(username)) {
                World.bots?.treasure(bot, username);
            }
        }
    }

    private *collect(): Flow<void> {
        const { bot } = this;
        const obj = this.spoils();
        if (!obj) {
            return;
        }
        const { count } = obj;
        const name = itemName(obj.type, count);
        const value = worth(obj.type, count);
        yield* rest(1);
        if (!(yield* take(bot, obj))) {
            this.unreachable.add(obj);
            return;
        }
        this.gained(obj.type, count);
        if (value >= Math.max(200, bot.pack.wealth * 0.02)) {
            this.remark(`drop ${obj.type}`, `you got ${name} from a kill`, Urgency.BANTER, 50);
        }
    }

    /** Somebody in the team who is hurt and has nothing to eat, while we do. */
    private needy(): Player | null {
        const { bot } = this;
        const now = World.currentTick;
        if (!this.joins || health(bot) < 0.4 || isInCombat(bot) || bot.pack.items(type => foods.has(type.id)).length < 2) {
            return null;
        }
        return (
            this.friends.find(
                friend =>
                    now > (this.sharedAt.get(friend.username) ?? -1) &&
                    healthOf(friend) < 0.5 &&
                    bot.eyes.distanceTo(friend) <= 8 &&
                    opponentOf(friend) === null &&
                    pursuers(bot, friend).length === 0 &&
                    !friend.invs.get(bot.pack.inventory.type)?.items.some(item => item && foods.has(item.id))
            ) ?? null
        );
    }

    private *share(): Flow<void> {
        const { bot } = this;
        const friend = this.needy();
        const gift = friend ? portion(bot, friend) : [];
        if (!friend || gift.length === 0) {
            return;
        }
        this.sharedAt.set(friend.username, World.currentTick + 200);
        const what = gift.map(({ item, count }) => itemName(item, count)).join(' and ');
        this.remark(`share ${friend.username}`, `${friend.displayName} has only ${friend.levels[PlayerStat.HITPOINTS]} hitpoints left and nothing to eat, so you ask them for a trade to give them ${what}`, Urgency.ALARM, 50);
        const companion = this.companion(friend.username);
        if (companion) {
            companion.giver = { name: bot.name, until: World.currentTick + 60 };
        }
        const outcome = yield* handOver(bot, friend, gift);
        if (outcome === 'given') {
            bot.memory.feel(friend.displayName, 0.05);
            this.remark(`shared ${friend.username}`, `you gave ${what} to ${friend.displayName}`, 0, 1);
        } else if (outcome === 'dropped') {
            this.remark(`shared ${friend.username}`, `${friend.displayName} did not trade, so you dropped ${what} next to them. They will see it in a minute`, Urgency.OVERHEARD, 1);
        }
    }

    /** Whether the others are at a bank and there is something for us to do there as well. */
    private get couldBank(): boolean {
        const { bot } = this;
        const now = World.currentTick;
        const leader = this.leaderPlayer;
        const trail = this.leader && this.trails.get(this.leader);
        if (!leader || !trail || this.post || now - this.bankedAt < 300 || now - trail.movedAt < 3 || isInCombat(bot)) {
            return false;
        }
        return (baggage(bot) >= 5 || (this.joins && ((isHungry(bot) && bankedRations(bot) > 0) || isUnarmed(bot)))) && bankAt(leader) !== null;
    }

    private *useBank(): Flow<void> {
        const leader = this.leaderPlayer;
        // when the others move on halfway we try again at the next occasion
        this.bankedAt = World.currentTick - 250;
        if (leader && (yield* stockUp(this.bot, bankAt(leader), this.gear))) {
            this.bankedAt = World.currentTick;
            this.bot.cortex.journal.add('you put your things in the bank and took what you need');
        }
    }

    private get canJoinIn(): boolean {
        const { bot, chore } = this;
        if (!chore || !this.joins || this.post || World.currentTick < (this.remarks.get(`no ${chore.chore.name}`) ?? -1)) {
            return false;
        }
        const lacks = chore.chore.lacks(bot);
        if (lacks) {
            this.remark(`no ${chore.chore.name}`, `${this.leaderName} is ${chore.chore.name}. You would join in, but you have no ${lacks} with you`, Urgency.BANTER, 1000);
        }
        return lacks === null;
    }

    private *joinIn(): Flow<void> {
        const leader = this.leaderPlayer;
        const { bot, chore } = this;
        if (!leader || !chore) {
            return;
        }
        const problem = yield* workAlong(bot, leader, chore.chore);
        if (problem) {
            this.remark(`no ${chore.chore.name}`, `you can not go on ${chore.chore.name} next to ${this.leaderName}: ${problem}`, Urgency.BANTER, 300);
        }
    }

    // ---- when others come along with us, or while we do something by ourselves

    private lookAfterOthers(): void {
        const { bot } = this;
        const foe = this.spotFoe();
        if (foe && bot.player.target !== foe) {
            bot.mind.interrupt({ name: HELPING, priority: Priority.PARTY, ttl: 3, flow: () => this.help() });
        } else if (this.leader === null && !foe) {
            if (this.needsSupplies && !isInCombat(bot)) {
                bot.mind.interrupt({ name: PREPARING, priority: Priority.PARTY, ttl: 3, flow: () => this.resupply() });
                this.leaveBehind();
            } else {
                this.waitForOthers();
            }
        }
    }

    /** We are on some business of our own, and the others do not need to come along for that. They did not get lost, we left them there. */
    private leaveBehind(wentOff: boolean = true): void {
        for (const trail of this.trails.values()) {
            trail.seenAt = World.currentTick;
        }
        this.wentOff = wentOff;
    }

    /** Goes to somebody who comes along with us, also when they do not stay where they are. */
    private *rejoin(player: Player): Flow<void> {
        const { bot } = this;
        const isNear = () => bot.eyes.sees(player) && bot.eyes.distanceTo(player) <= 4;
        for (let failures = 0; failures < 3 && !isNear() && this.isMember(player) && this.find(player.username) === player;) {
            failures = (yield* goAfter(bot, player, isNear)) ? 0 : failures + 1;
            yield* rest(1);
        }
    }

    /** Whoever catches up is worth waiting for the next time as well. Somebody who stays where they are has something else to do. */
    private *waitUntil(near: () => boolean, username: string, trail: Trail): Flow<void> {
        this.bot.hands.stop();
        yield* until(near, 60);
        trail.leftAt = World.currentTick;
        if (near()) {
            this.remarks.set(`wait ${username}`, World.currentTick + 10);
        }
    }

    /** Humans who come along with us need to be able to keep up. */
    private waitForOthers(): void {
        const { bot } = this;
        const now = World.currentTick;
        const { focus } = bot.mind;
        if (focus && focus.priority >= Priority.TRADE && focus.name !== WAITING) {
            // getting something for them from the bank, for example
            this.leaveBehind(focus.name !== RETURNING);
            return;
        }
        if (this.wentOff) {
            this.wentOff = false;
            const behind = this.others.find(player => isHuman(player) && (!bot.eyes.sees(player) || bot.eyes.distanceTo(player) > 8));
            if (behind) {
                bot.mind.interrupt({ name: RETURNING, priority: Priority.PARTY, ttl: 20, flow: () => this.rejoin(behind) });
                return;
            }
        }
        for (const [username, trail] of this.trails) {
            const player = this.find(username);
            if (!player && trail.patience === PATIENCE.serverDown && now - trail.goneAt < PATIENCE.idle) {
                // they are probably on their way, and would not find us if we went on without them
                bot.mind.interrupt({ name: WAITING, priority: Priority.PARTY, ttl: 3, flow: () => until(() => this.find(username), 50) });
                return;
            }
            if (!player || !isHuman(player)) {
                continue;
            }
            if (now - trail.seenAt > PATIENCE.lost) {
                this.remark(`lost ${username}`, `you lost ${trail.name} on the way`, Urgency.OVERHEARD);
                this.team?.remove(username);
                this.partWith(username);
                return;
            }
            const near = () => bot.eyes.sees(player) && bot.eyes.distanceTo(player) <= 4;
            const waited = this.remarks.get(`wait ${username}`) ?? -1;
            const isComing = trail.movedAt > trail.leftAt && !bot.eyes.sees(player);
            if (bot.legs.isTravelling && (now > waited || isComing) && bot.eyes.distanceTo(player) > 8 && !isInCombat(bot)) {
                this.remarks.set(`wait ${username}`, now + 100);
                bot.mind.interrupt({
                    name: WAITING,
                    priority: Priority.PARTY,
                    ttl: 3,
                    flow: () => this.waitUntil(near, username, trail)
                });
                return;
            }
        }
    }
}
