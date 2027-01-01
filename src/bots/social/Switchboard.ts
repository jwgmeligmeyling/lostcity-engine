import { read, write } from '#/bots/files.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';
import MessagePrivate from '#/network/game/server/model/MessagePrivate.js';
import UpdateFriendList from '#/network/game/server/model/UpdateFriendList.js';
import UpdateIgnoreList from '#/network/game/server/model/UpdateIgnoreList.js';
import Environment from '#/util/Environment.js';
import { fromBase37, toBase37 } from '#/util/JString.js';

interface Lists {
    friends: string[];
    ignored: string[];
}

export const ChatMode = { ON: 0, FRIENDS: 1, OFF: 2 } as const;

/**
 * Friends lists and private messages between everybody in this world.
 *
 * The friend server connects several worlds and keeps its administration in the database, where bots do not exist. The
 * switchboard takes care of every conversation that involves a bot, and of all conversations when the friend server is
 * not used at all.
 */
export default class Switchboard {
    private static readonly MAX_FRIENDS: number = 200;
    private static readonly MAX_IGNORED: number = 100;

    private readonly lists: Map<string, Lists>;
    private messages: number = 0;
    private dirty: boolean = false;

    constructor(
        private readonly path: string,
        private readonly isBot: (username: string) => boolean
    ) {
        this.lists = read(path, (lists: Record<string, Lists>) => new Map(Object.entries(lists))) ?? new Map();
    }

    save(): void {
        if (this.dirty) {
            this.dirty = !write(this.path, JSON.stringify(Object.fromEntries(this.lists)));
        }
    }

    /** Whether this is a line the friend server does not know about. */
    private handles(player: Player, target: string): boolean {
        return !Environment.friend.enabled || this.isBot(player.username) || this.isBot(target);
    }

    private listsOf(username: string): Lists {
        let lists = this.lists.get(username);
        if (!lists) {
            lists = { friends: [], ignored: [] };
            this.lists.set(username, lists);
        }
        return lists;
    }

    isFriend(username: string, other: string): boolean {
        return this.lists.get(username)?.friends.includes(other) ?? false;
    }

    /** Puts two people on each other's list, as if they had been friends for ages. They do not need to be online. */
    introduce(username: string, other: string): void {
        for (const [one, another] of [
            [username, other],
            [other, username]
        ]) {
            const { friends } = this.listsOf(one);
            if (!friends.includes(another) && friends.length < Switchboard.MAX_FRIENDS) {
                friends.push(another);
                this.dirty = true;
            }
        }
    }

    /** Whether somebody shows up as online to somebody else. */
    private canSee(viewer: string, target: Player | undefined): boolean {
        if (!target || target.slot === -1 || target.loggingOut || this.lists.get(target.username)?.ignored.includes(viewer)) {
            return false;
        }
        return target.privateChat === ChatMode.ON || (target.privateChat === ChatMode.FRIENDS && this.isFriend(target.username, viewer));
    }

    private show(viewer: Player, name: string): void {
        const world = this.canSee(viewer.username, World.getPlayerByUsername(name)) ? Environment.node.id : 0;
        viewer.write(new UpdateFriendList(toBase37(name), world));
    }

    /** Lets somebody who has this player on their list know whether they still show up as online, after a change that is about the two of them. */
    private refresh(player: Player, name: string): void {
        const other = World.getPlayerByUsername(name);
        if (other && this.isFriend(name, player.username)) {
            this.show(other, player.username);
        }
    }

    /** Lets everybody who is friends with this player know that something about them changed. */
    private announce(player: Player, online: boolean): void {
        for (const other of World.playerLoop.all()) {
            if (other !== player && this.handles(other, player.username) && this.isFriend(other.username, player.username)) {
                const world = online && this.canSee(other.username, player) ? Environment.node.id : 0;
                other.write(new UpdateFriendList(player.username37, world));
            }
        }
    }

    login(player: Player): void {
        const lists = this.lists.get(player.username);
        if (lists) {
            for (const name of lists.friends) {
                if (this.handles(player, name)) {
                    this.show(player, name);
                }
            }
            if (lists.ignored.length > 0 && !Environment.friend.enabled) {
                player.write(new UpdateIgnoreList(lists.ignored.map(toBase37)));
            }
        }
        this.announce(player, true);
    }

    logout(player: Player): void {
        this.announce(player, false);
    }

    chatMode(player: Player): void {
        this.announce(player, true);
    }

    addFriend(player: Player, target37: bigint): boolean {
        const target = fromBase37(target37);
        if (!this.handles(player, target)) {
            return false;
        }
        const { friends } = this.listsOf(player.username);
        if (!friends.includes(target) && friends.length < Switchboard.MAX_FRIENDS) {
            friends.push(target);
            this.dirty = true;
        }
        this.show(player, target);
        this.refresh(player, target);
        return true;
    }

    removeFriend(player: Player, target37: bigint): boolean {
        const target = fromBase37(target37);
        if (!this.handles(player, target)) {
            return false;
        }
        const lists = this.listsOf(player.username);
        lists.friends = lists.friends.filter(name => name !== target);
        this.dirty = true;
        this.refresh(player, target);
        return true;
    }

    addIgnore(player: Player, target37: bigint): boolean {
        const target = fromBase37(target37);
        if (!this.handles(player, target)) {
            return false;
        }
        const { ignored } = this.listsOf(player.username);
        if (!ignored.includes(target) && ignored.length < Switchboard.MAX_IGNORED) {
            ignored.push(target);
            this.dirty = true;
        }
        this.refresh(player, target);
        return true;
    }

    /**
     * Completes the ignore list that the friend server has of somebody with the bots on it, as far as there is room for them.
     * A client only knows the last list it got, so whoever is left out can be heard again.
     */
    completeIgnoreList({ username }: Player, others: bigint[]): bigint[] {
        const bots = this.lists.get(username)?.ignored.filter(name => this.isBot(name)) ?? [];
        return [...others, ...bots.map(toBase37)].slice(0, Switchboard.MAX_IGNORED);
    }

    removeIgnore(player: Player, target37: bigint): boolean {
        const target = fromBase37(target37);
        if (!this.handles(player, target)) {
            return false;
        }
        const lists = this.listsOf(player.username);
        lists.ignored = lists.ignored.filter(name => name !== target);
        this.dirty = true;
        this.refresh(player, target);
        return true;
    }

    message(player: Player, target37: bigint, text: string): boolean {
        const name = fromBase37(target37);
        if (!this.handles(player, name)) {
            return false;
        }
        const target = World.getPlayerByUsername(name);
        if (target && this.canSee(player.username, target)) {
            // the client drops messages with an id it has already seen
            const id = (Environment.node.id << 24) + (Math.floor(Math.random() * 0xff) << 16) + (this.messages++ & 0xffff);
            target.write(new MessagePrivate(player.username37, id, player.staffModLevel, text));
        }
        return true;
    }
}
