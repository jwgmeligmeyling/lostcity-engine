import Component from '#/cache/config/Component.js';
import InvType from '#/cache/config/InvType.js';
import LocType from '#/cache/config/LocType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import SeqType from '#/cache/config/SeqType.js';
import VarBitType from '#/cache/config/VarBitType.js';
import VarPlayerType from '#/cache/config/VarPlayerType.js';
import { printWarning } from '#/util/Logger.js';

/**
 * Bots refer to content by its debug name ("bronze_axe", "bank_main:inv"), so that they survive a repack.
 * A name that does not exist in the running content is reported once and resolves to -1.
 */
const reported: Set<string> = new Set();

function lookup(kind: string, name: string, id: number): number {
    if (id === -1 && !reported.has(`${kind}:${name}`)) {
        reported.add(`${kind}:${name}`);
        printWarning(`[Bots] Unknown ${kind} '${name}'`);
    }
    return id;
}

export const objId = (name: string): number => lookup('obj', name, ObjType.getId(name));
export const npcId = (name: string): number => lookup('npc', name, NpcType.getId(name));
export const locId = (name: string): number => lookup('loc', name, LocType.getId(name));
export const comId = (name: string): number => lookup('interface', name, Component.getId(name));
export const invId = (name: string): number => lookup('inv', name, InvType.getId(name));
export const varpId = (name: string): number => lookup('varp', name, VarPlayerType.getId(name));
export const varbitId = (name: string): number => lookup('varbit', name, VarBitType.getId(name));
export const seqId = (name: string): number => lookup('seq', name, SeqType.getId(name));

export const objName = (id: number): string => ObjType.get(id)?.name ?? 'item';
export const objDebugName = (id: number): string => ObjType.get(id)?.debugname ?? `obj_${id}`;
export const npcName = (type: number): string => NpcType.get(type)?.name ?? 'monster';
export const npcDebugName = (type: number): string => NpcType.get(type)?.debugname ?? `npc_${type}`;
export const locName = (type: number): string => LocType.get(type)?.name ?? 'thing';
export const locDebugName = (type: number): string => LocType.get(type)?.debugname ?? `loc_${type}`;

/** Unknown names encountered so far, used by the self test. */
export const unknownNames = (): string[] => [...reported];
