import type Bot from '#/bots/Bot.js';
import { comId } from '#/bots/ids.js';
import { Flow, until } from '#/bots/nervous/Flow.js';
import Component from '#/cache/config/Component.js';
import LocType from '#/cache/config/LocType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import Loc from '#/engine/entity/Loc.js';
import Npc from '#/engine/entity/Npc.js';
import Obj from '#/engine/entity/Obj.js';
import Player from '#/engine/entity/Player.js';
import { findPath, findPathToEntity, findPathToLoc } from '#/engine/GameMap.js';
import ScriptState from '#/engine/script/ScriptState.js';
import World from '#/engine/World.js';
import ClientGameMessage from '#/network/game/client/ClientGameMessage.js';
import ClientGameProt from '#/network/game/client/ClientGameProt.js';
import ClientGameProtRepository from '#/network/game/client/ClientGameProtRepository.js';
import CloseModal from '#/network/game/client/model/CloseModal.js';
import IfButton from '#/network/game/client/model/IfButton.js';
import InvButton from '#/network/game/client/model/InvButton.js';
import InvButtonD from '#/network/game/client/model/InvButtonD.js';
import MoveClick from '#/network/game/client/model/MoveClick.js';
import OpHeld from '#/network/game/client/model/OpHeld.js';
import OpHeldT from '#/network/game/client/model/OpHeldT.js';
import OpHeldU from '#/network/game/client/model/OpHeldU.js';
import OpLoc from '#/network/game/client/model/OpLoc.js';
import OpLocT from '#/network/game/client/model/OpLocT.js';
import OpLocU from '#/network/game/client/model/OpLocU.js';
import OpNpc from '#/network/game/client/model/OpNpc.js';
import OpNpcT from '#/network/game/client/model/OpNpcT.js';
import OpNpcU from '#/network/game/client/model/OpNpcU.js';
import OpObj from '#/network/game/client/model/OpObj.js';
import OpObjT from '#/network/game/client/model/OpObjT.js';
import OpPlayer from '#/network/game/client/model/OpPlayer.js';
import OpPlayerT from '#/network/game/client/model/OpPlayerT.js';
import OpPlayerU from '#/network/game/client/model/OpPlayerU.js';
import ResumePauseButton from '#/network/game/client/model/ResumePauseButton.js';
import ResumePCountDialog from '#/network/game/client/model/ResumePCountDialog.js';

/** Right-click options on other players, as set up by the login script. */
export const PlayerOption = {
    /** Only at the duel arena. */
    CHALLENGE: 1,
    ATTACK: 2,
    FOLLOW: 3,
    TRADE: 4
} as const;

/**
 * The efferent nerves: every way a bot can touch the world.
 *
 * Each method is one click and builds the message the applet would have sent for it, which is then judged by the very
 * same handler that judges human input. A click on something that is gone, out of sight or not visible on the interface
 * is refused, and a bot gets no more clicks per tick than the packet limits allow a human.
 *
 * All methods return whether the click was accepted. Accepted does not mean that it will work out: walking there, the
 * level requirement, a full inventory... that all still has to happen.
 */
export default class Hands {
    /** What the server allows per tick for real clients. */
    private static readonly CLICKS_PER_TICK: number = 5;

    private tick: number = -1;
    private clicks: number = 0;

    /** Tick of the last accepted click. */
    lastClick: number = -1000;

    constructor(private readonly bot: Bot) {}

    private get me() {
        return this.bot.player;
    }

    /**
     * Waits until the body listens to us again. Many actions (picking something up, eating, teleporting) hold the
     * character for a tick or two, in which every click is refused.
     */
    *free(timeout: number = 10): Flow<boolean> {
        if (this.me.delayed) {
            yield* until(() => !this.me.delayed, timeout);
        }
        return !this.me.delayed;
    }

    private send(prot: ClientGameProt, message: ClientGameMessage): boolean {
        this.bot.spend();

        if (this.tick !== World.currentTick) {
            this.tick = World.currentTick;
            this.clicks = 0;
        }
        if (this.clicks >= Hands.CLICKS_PER_TICK) {
            return false;
        }
        this.clicks++;

        const accepted = ClientGameProtRepository.getHandler(prot)?.handle(message, this.me) ?? false;
        if (accepted) {
            this.lastClick = World.currentTick;
        }
        return accepted;
    }

    // ---- walking

    /** Walks along a list of packed coordinates. Only the corners matter, like in the applet. */
    walkPath(path: ArrayLike<number>, opClick: boolean = false): boolean {
        if (path.length === 0) {
            return false;
        }

        const steps: { x: number; z: number }[] = [];
        for (let i = 0; i < path.length && steps.length < 25; i++) {
            const { x, z } = CoordGrid.unpackCoord(path[i]);
            steps.push({ x, z });
        }
        return this.send(opClick ? ClientGameProt.MOVE_OPCLICK : ClientGameProt.MOVE_GAMECLICK, new MoveClick(steps, 0, opClick));
    }

    /** Clicks a tile on the screen or minimap. Walks as close as it can get. */
    walk(x: number, z: number): boolean {
        return this.walkPath(findPath(this.me.level, this.me.x, this.me.z, x, z));
    }

    stop(): void {
        this.walkPath([CoordGrid.packCoord(this.me.level, this.me.x, this.me.z)]);
    }

    /** Walks up to somebody, either as part of a click on them or by clicking on the ground next to them. */
    approachEntity(entity: Npc | Player, opClick: boolean = true): void {
        if (!this.bot.eyes.beside(entity)) {
            this.walkPath(findPathToEntity(this.me.level, this.me.x, this.me.z, entity.x, entity.z, 1, entity.width, entity.length), opClick);
        }
    }

    private approachObj(obj: Obj): void {
        // items are picked up from the tile they are on, being next to it is not enough
        if (this.me.x !== obj.x || this.me.z !== obj.z) {
            this.walkPath(findPath(this.me.level, this.me.x, this.me.z, obj.x, obj.z), true);
        }
    }

    private approachLoc(loc: Loc): void {
        if (!this.bot.eyes.besideLoc(loc)) {
            const type = LocType.get(loc.type);
            this.walkPath(findPathToLoc(this.me.level, this.me.x, this.me.z, loc.x, loc.z, 1, loc.width, loc.length, loc.angle, loc.shape, type.forceapproach), true);
        }
    }

    // ---- scenery

    /** Uses an option ("Chop down", "Mine", "Open") of a piece of scenery. */
    useLoc(loc: Loc, option: string | number): boolean {
        const op = typeof option === 'number' ? option : this.bot.eyes.locOption(loc, option);
        if (op < 1 || !loc.isValid()) {
            return false;
        }
        this.approachLoc(loc);
        return this.send(LOC_OPS[op], new OpLoc(op, loc.x, loc.z, loc.type));
    }

    /** Uses an inventory item on a piece of scenery. */
    useItemOnLoc(slot: number, loc: Loc): boolean {
        const item = this.bot.pack.at(slot);
        if (!item || !loc.isValid()) {
            return false;
        }
        this.approachLoc(loc);
        return this.send(ClientGameProt.OPLOCU, new OpLocU(loc.x, loc.z, loc.type, item.id, slot, this.inventoryCom));
    }

    castOnLoc(spell: string, loc: Loc): boolean {
        return this.send(ClientGameProt.OPLOCT, new OpLocT(loc.x, loc.z, loc.type, comId(spell)));
    }

    // ---- npcs

    useNpc(npc: Npc, option: string | number): boolean {
        const op = typeof option === 'number' ? option : this.bot.eyes.npcOption(npc, option);
        if (op < 1 || !npc.isActive || !NpcType.get(npc.type).op) {
            return false;
        }
        this.approachEntity(npc);
        return this.send(NPC_OPS[op], new OpNpc(op, npc.nid));
    }

    useItemOnNpc(slot: number, npc: Npc): boolean {
        const item = this.bot.pack.at(slot);
        if (!item) {
            return false;
        }
        this.approachEntity(npc);
        return this.send(ClientGameProt.OPNPCU, new OpNpcU(npc.nid, item.id, slot, this.inventoryCom));
    }

    castOnNpc(spell: string, npc: Npc): boolean {
        return this.send(ClientGameProt.OPNPCT, new OpNpcT(npc.nid, comId(spell)));
    }

    // ---- players

    usePlayer(other: Player, option: number): boolean {
        this.approachEntity(other);
        return this.send(PLAYER_OPS[option], new OpPlayer(option, other.slot));
    }

    useItemOnPlayer(slot: number, other: Player): boolean {
        const item = this.bot.pack.at(slot);
        if (!item) {
            return false;
        }
        this.approachEntity(other);
        return this.send(ClientGameProt.OPPLAYERU, new OpPlayerU(other.slot, item.id, slot, this.inventoryCom));
    }

    castOnPlayer(spell: string, other: Player): boolean {
        return this.send(ClientGameProt.OPPLAYERT, new OpPlayerT(other.slot, comId(spell)));
    }

    // ---- ground items

    take(obj: Obj): boolean {
        this.approachObj(obj);
        return this.send(ClientGameProt.OPOBJ3, new OpObj(3, obj.x, obj.z, obj.type));
    }

    castOnObj(spell: string, obj: Obj): boolean {
        return this.send(ClientGameProt.OPOBJT, new OpObjT(obj.x, obj.z, obj.type, comId(spell)));
    }

    // ---- inventory

    get inventoryCom(): number {
        return comId('inventory:inv');
    }

    /** Uses an option ("Eat", "Wield", "Bury", "Drop") of an item we carry. */
    useItem(slot: number, option: string | number): boolean {
        const item = this.bot.pack.at(slot);
        if (!item) {
            return false;
        }
        const wanted = typeof option === 'string' ? option.toLowerCase() : null;
        const op = wanted === null ? (option as number) : ObjType.get(item.id).iop.findIndex(iop => iop?.toLowerCase() === wanted) + 1;
        if (op < 1) {
            return false;
        }
        return this.send(HELD_OPS[op], new OpHeld(op, item.id, slot, this.inventoryCom));
    }

    /** Uses one item on another. */
    combine(slot: number, target: number): boolean {
        const item = this.bot.pack.at(slot);
        const other = this.bot.pack.at(target);
        if (!item || !other) {
            return false;
        }
        return this.send(ClientGameProt.OPHELDU, new OpHeldU(other.id, target, this.inventoryCom, item.id, slot, this.inventoryCom));
    }

    castOnItem(spell: string, slot: number): boolean {
        const item = this.bot.pack.at(slot);
        if (!item) {
            return false;
        }
        return this.send(ClientGameProt.OPHELDT, new OpHeldT(item.id, slot, this.inventoryCom, comId(spell)));
    }

    // ---- interfaces

    /** Clicks a button by its component name, for example `controls:com_4`. */
    press(component: string | number): boolean {
        const com = typeof component === 'number' ? component : comId(component);
        return com !== -1 && this.send(ClientGameProt.IF_BUTTON, new IfButton(com));
    }

    /** Uses an option of an item shown by an interface, for example in the bank or a shop. */
    pressItem(component: string | number, slot: number, op: number): boolean {
        const com = typeof component === 'number' ? component : comId(component);
        const listener = this.me.invListeners.find(l => l.com === com);
        const item = this.me.getInventoryFromListener(listener)?.get(slot);
        if (com === -1 || !item || op < 1 || op > 5) {
            return false;
        }
        return this.send(INV_BUTTONS[op], new InvButton(op, item.id, slot, com));
    }

    dragItem(component: string | number, slot: number, target: number, insert: boolean = false): boolean {
        const com = typeof component === 'number' ? component : comId(component);
        return com !== -1 && this.send(ClientGameProt.INV_BUTTOND, new InvButtonD(com, slot, target, insert ? 1 : 0));
    }

    /** Whether the game is waiting for "Click here to continue". */
    get canContinue(): boolean {
        return this.me.activeScript?.execution === ScriptState.PAUSEBUTTON;
    }

    /** Whether the game is asking for an amount. */
    get canCount(): boolean {
        return this.me.activeScript?.execution === ScriptState.COUNTDIALOG;
    }

    continueDialogue(): boolean {
        return this.canContinue && this.send(ClientGameProt.RESUME_PAUSEBUTTON, new ResumePauseButton());
    }

    enterAmount(amount: number): boolean {
        return this.canCount && this.send(ClientGameProt.RESUME_P_COUNTDIALOG, new ResumePCountDialog(amount));
    }

    closeInterface(): boolean {
        return this.send(ClientGameProt.CLOSE_MODAL, new CloseModal());
    }

    /** Whether a given interface is open in the main viewport, the chatbox or the sidebar. */
    isOpen(interfaceName: string): boolean {
        const root = Component.getId(interfaceName);
        return root !== -1 && (this.me.modalMain === root || this.me.modalChat === root || this.me.modalSide === root);
    }
}

const LOC_OPS = [ClientGameProt.OPLOC1, ClientGameProt.OPLOC1, ClientGameProt.OPLOC2, ClientGameProt.OPLOC3, ClientGameProt.OPLOC4, ClientGameProt.OPLOC5];
const NPC_OPS = [ClientGameProt.OPNPC1, ClientGameProt.OPNPC1, ClientGameProt.OPNPC2, ClientGameProt.OPNPC3, ClientGameProt.OPNPC4, ClientGameProt.OPNPC5];
const PLAYER_OPS = [ClientGameProt.OPPLAYER1, ClientGameProt.OPPLAYER1, ClientGameProt.OPPLAYER2, ClientGameProt.OPPLAYER3, ClientGameProt.OPPLAYER4, ClientGameProt.OPPLAYER5];
const HELD_OPS = [ClientGameProt.OPHELD1, ClientGameProt.OPHELD1, ClientGameProt.OPHELD2, ClientGameProt.OPHELD3, ClientGameProt.OPHELD4, ClientGameProt.OPHELD5];
const INV_BUTTONS = [ClientGameProt.INV_BUTTON1, ClientGameProt.INV_BUTTON1, ClientGameProt.INV_BUTTON2, ClientGameProt.INV_BUTTON3, ClientGameProt.INV_BUTTON4, ClientGameProt.INV_BUTTON5];
