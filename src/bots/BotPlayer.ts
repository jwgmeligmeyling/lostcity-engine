import type Bot from '#/bots/Bot.js';
import { NetworkPlayer } from '#/engine/entity/NetworkPlayer.js';
import World from '#/engine/World.js';
import * as rsbuf from '#/network/rsbuf/index.js';
import ServerGameMessage from '#/network/game/server/ServerGameMessage.js';
import ClientSocket from '#/server/ClientSocket.js';
import { LoggerEventType } from '#/server/logger/LoggerEventType.js';

/**
 * A player whose client is a brain instead of an applet.
 *
 * It goes through exactly the same phases of the game cycle as a human player. The only two differences are where its
 * input comes from (`decodeIn` lets the brain think instead of reading packets) and where its output goes (`writeInner`
 * hands the message to the senses instead of encoding it).
 */
export default class BotPlayer extends NetworkPlayer {
    bot!: Bot;

    constructor(username: string, username37: bigint, hash64: bigint, client: ClientSocket) {
        super(username, username37, hash64, client);
        this.members = true;
    }

    /** Efferent side: once per tick, before the world moves, the bot decides what to click and say. */
    override decodeIn(): boolean {
        this.userPath = [];
        this.opcalled = false;
        this.lastConnected = World.currentTick;
        this.lastResponse = World.currentTick;

        this.bot.think();

        // bots talk a lot, there is no need to moderate them
        this.logMessage = null;
        return true;
    }

    /** Afferent side: everything the server tells this player ends up at the senses, as a typed message. */
    override writeInner(message: ServerGameMessage): void {
        this.bot.senses.feel(message);
    }

    override updatePlayers(): void {
        rsbuf.playerInfo(this.client.out.pos, this.slot, Math.abs(this.lastTickX - this.x), Math.abs(this.lastTickZ - this.z), this.lastLevel !== this.level);
    }

    override updateNpcs(): void {
        rsbuf.npcInfo(this.client.out.pos, this.slot, Math.abs(this.lastTickX - this.x), Math.abs(this.lastTickZ - this.z), this.lastLevel !== this.level);

        // the screen is now up to date: this is the moment a human would see the tick happen
        this.bot.senses.look();
    }

    /** Only what lands on the ground matters to a bot, the scenery is looked up when it needs it. */
    override updateZones(): void {
        this.bot.senses.scanGround();
    }

    override onLogin(): void {
        super.onLogin();
        this.bot.onLogin();
    }

    override logout(): void {
        this.bot.onLogout();
    }

    override terminate(): void {
        // nothing to hang up
    }

    override addSessionLog(_type: LoggerEventType, _message: string, ..._args: string[]): void {
        // the session log is a moderation tool for real accounts
    }
}
