import DoorMap, { DIRS } from '#/bots/nav/DoorMap.js';
import { Link, buildLinks } from '#/bots/nav/links.js';
import { Place } from '#/bots/body/Eyes.js';
import HuntType from '#/cache/config/HuntType.js';
import NpcType from '#/cache/config/NpcType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import { HuntModeType } from '#/engine/entity/hunt/HuntModeType.js';
import { canTravel, isMapBlocked, isZoneAllocated } from '#/engine/GameMap.js';
import { CollisionFlag, CollisionType } from '#/engine/routefinder/index.js';
import World from '#/engine/World.js';
import ZoneMap from '#/engine/zone/ZoneMap.js';
import { printInfo } from '#/util/Logger.js';

/** What a traveller is willing and able to do on the way. */
export interface Traveller {
    combatLevel: number;
    /** Whether a ladder, boat, toll gate, ... can be used. */
    canUse(link: Link): boolean;
    /** Going through the wilderness is fine. */
    fearless?: boolean;
}

/** One leg of a journey: walk through these areas, then use this link (if any). */
export interface Leg {
    nodes: number[];
    link: Link | null;
}

interface Edge {
    to: number;
    cost: number;
    link: Link | null;
}

const DOOR_COST = 6;
const STEP = 8;

/**
 * Knows how to get anywhere.
 *
 * The world is divided into areas: the parts of each 8x8 zone that can be walked without leaving it. Areas are
 * connected when you can step from one into the other, possibly through a door, or when a ladder, staircase, boat and
 * so on links them. A journey is planned over areas, which is cheap enough to do for hundreds of travellers, and
 * worked out tile by tile only for the stretch directly ahead.
 */
class WorldNav {
    /** Area number (1-based, 0 = blocked) per tile, by zone. */
    private readonly zones: Map<number, Uint8Array> = new Map();
    /** Node id of the first area of a zone. */
    private readonly firstNode: Map<number, number> = new Map();

    private readonly nodeX: number[] = [];
    private readonly nodeZ: number[] = [];
    private readonly nodeLevel: number[] = [];
    private readonly nodeDanger: number[] = [];
    private readonly edges: (Edge[] | null)[] = [];
    private readonly linkEdges: Map<number, Edge[]> = new Map();

    /** Highest level of the aggressive npcs that live in a zone. */
    private readonly danger: Map<number, number> = new Map();

    private readonly plans: Map<string, Leg[] | null> = new Map();

    links: Link[] = [];
    ready: boolean = false;

    // scratch space for planning, reused between searches
    private cost: Float64Array = new Float64Array(0);
    private cameFrom: Int32Array = new Int32Array(0);
    private cameBy: (Link | null)[] = [];
    private stamp: Int32Array = new Int32Array(0);
    private closed: Int32Array = new Int32Array(0);
    private search: number = 0;

    /** Surveys the world. Needs the maps to be loaded and all doors to be in their original state. */
    init(): void {
        if (this.ready) {
            return;
        }
        const start = performance.now();

        DoorMap.init();
        this.surveyDanger();

        // the surface and the dungeons; other floors are surveyed when somebody goes there
        for (let mx = 0; mx < 128; mx++) {
            for (let mz = 0; mz < 256; mz++) {
                if (!isZoneAllocated(0, mx << 6, mz << 6)) {
                    continue;
                }
                for (let zx = 0; zx < 8; zx++) {
                    for (let zz = 0; zz < 8; zz++) {
                        this.survey(ZoneMap.zoneIndex((mx << 6) + (zx << 3), (mz << 6) + (zz << 3), 0));
                    }
                }
            }
        }

        this.links = buildLinks();
        for (const link of this.links) {
            this.connect(link);
        }

        // edges are worked out up front as well, while the doors are still closed
        for (let node = 0; node < this.edges.length; node++) {
            this.edgesOf(node);
        }

        this.ready = true;
        printInfo(`[Bots] Surveyed the world in ${Math.round(performance.now() - start)}ms: ${this.nodeX.length} areas, ${DoorMap.size} doors, ${this.links.length} ladders, stairs and other links`);
    }

    // ---- survey

    private surveyDanger(): void {
        for (const npc of World.npcs) {
            const type = NpcType.get(npc.type);
            if (type.huntmode === -1 || type.vislevel <= 0 || HuntType.get(type.huntmode)?.type !== HuntModeType.PLAYER) {
                continue;
            }
            const radius = Math.max(1, type.huntrange) + type.wanderrange;
            for (let x = npc.startX - radius; x <= npc.startX + radius + 7; x += 8) {
                for (let z = npc.startZ - radius; z <= npc.startZ + radius + 7; z += 8) {
                    const zone = ZoneMap.zoneIndex(x, z, npc.startLevel);
                    this.danger.set(zone, Math.max(this.danger.get(zone) ?? 0, type.vislevel));
                }
            }
        }
    }

    /** Level of the strongest monster that may attack here without being provoked. */
    dangerAt(x: number, z: number, level: number): number {
        return this.danger.get(ZoneMap.zoneIndex(x, z, level)) ?? 0;
    }

    private survey(zoneIndex: number): Uint8Array {
        const known = this.zones.get(zoneIndex);
        if (known) {
            return known;
        }

        const { x: baseX, z: baseZ, level } = ZoneMap.unpackIndex(zoneIndex);
        const tiles = new Uint8Array(64);
        this.zones.set(zoneIndex, tiles);
        this.firstNode.set(zoneIndex, this.nodeX.length);

        if (!isZoneAllocated(level, baseX, baseZ)) {
            return tiles;
        }

        const queue: number[] = [];
        let areas = 0;
        for (let start = 0; start < 64; start++) {
            if (tiles[start] !== 0 || areas === 255 || isMapBlocked(baseX + (start & 7), baseZ + (start >> 3), level)) {
                continue;
            }

            areas++;
            tiles[start] = areas;
            queue.length = 0;
            queue.push(start);
            let sumX = 0;
            let sumZ = 0;
            for (let i = 0; i < queue.length; i++) {
                const x = queue[i] & 7;
                const z = queue[i] >> 3;
                sumX += x;
                sumZ += z;
                for (const [dx, dz] of DIRS) {
                    const nx = x + dx;
                    const nz = z + dz;
                    if (nx < 0 || nz < 0 || nx > 7 || nz > 7 || tiles[nx | (nz << 3)] !== 0) {
                        continue;
                    }
                    if (this.canStep(baseX + x, baseZ + z, level, dx, dz)) {
                        tiles[nx | (nz << 3)] = areas;
                        queue.push(nx | (nz << 3));
                    }
                }
            }

            this.nodeX.push(baseX + Math.round(sumX / queue.length));
            this.nodeZ.push(baseZ + Math.round(sumZ / queue.length));
            this.nodeLevel.push(level);
            this.nodeDanger.push(this.danger.get(zoneIndex) ?? 0);
            this.edges.push(null);
        }
        return tiles;
    }

    private canStep(x: number, z: number, level: number, dx: number, dz: number): boolean {
        return canTravel(level, x, z, dx, dz, 1, 0, CollisionType.NORMAL);
    }

    /** The area a tile belongs to, or -1 if nobody can stand there. */
    nodeAt(x: number, z: number, level: number): number {
        const zone = ZoneMap.zoneIndex(x, z, level);
        const area = this.survey(zone)[(x & 7) | ((z & 7) << 3)];
        return area === 0 ? -1 : this.firstNode.get(zone)! + area - 1;
    }

    private edgesOf(node: number): Edge[] {
        const known = this.edges[node];
        if (known) {
            return known;
        }

        const level = this.nodeLevel[node];
        const zone = ZoneMap.zoneIndex(this.nodeX[node], this.nodeZ[node], level);
        const { x: baseX, z: baseZ } = ZoneMap.unpackIndex(zone);
        const tiles = this.survey(zone);
        const area = node - this.firstNode.get(zone)! + 1;

        const found: Map<number, number> = new Map();
        for (let tile = 0; tile < 64; tile++) {
            if (tiles[tile] !== area) {
                continue;
            }
            const x = baseX + (tile & 7);
            const z = baseZ + (tile >> 3);
            for (let dir = 0; dir < 4; dir++) {
                const [dx, dz] = DIRS[dir];
                const outside = (x + dx) >> 3 !== x >> 3 || (z + dz) >> 3 !== z >> 3;
                const door = DoorMap.at(x, z, level, dir);
                if (!outside && !door) {
                    continue;
                }

                let cost = Infinity;
                if (outside && this.canStep(x, z, level, dx, dz)) {
                    cost = 0;
                } else if (door && !isMapBlocked(x + dx, z + dz, level)) {
                    cost = DOOR_COST;
                }
                if (cost === Infinity) {
                    continue;
                }

                const other = this.nodeAt(x + dx, z + dz, level);
                if (other !== -1 && other !== node && cost < (found.get(other) ?? Infinity)) {
                    found.set(other, cost);
                }
            }
        }

        const edges: Edge[] = [...found].map(([to, extra]) => ({ to, cost: this.span(node, to) + extra, link: null }));
        this.edges[node] = edges;
        return edges;
    }

    private span(a: number, b: number): number {
        return Math.max(1, Math.abs(this.nodeX[a] - this.nodeX[b]), Math.abs(this.nodeZ[a] - this.nodeZ[b]));
    }

    private connect(link: Link): void {
        const to = this.standableNear(link.to);
        if (to === -1) {
            return;
        }
        for (const from of this.nodesBeside(link)) {
            const edges = this.linkEdges.get(from);
            if (edges?.some(edge => edge.to === to && edge.link!.option === link.option && edge.link!.loc?.[0] === link.loc?.[0])) {
                // the other side of the same ladder
                continue;
            }
            const edge: Edge = { to, cost: link.cost, link };
            if (edges) {
                edges.push(edge);
            } else {
                this.linkEdges.set(from, [edge]);
            }
        }
    }

    /** The areas from which a link can be used. */
    private nodesBeside(link: Link): Set<number> {
        const nodes: Set<number> = new Set();
        const { x, z, level } = link.from;
        const stands = link.stands ?? [link.from, { x: x - 1, z, level }, { x: x + 1, z, level }, { x, z: z - 1, level }, { x, z: z + 1, level }];
        for (const stand of stands) {
            const node = this.nodeAt(stand.x, stand.z, stand.level);
            if (node !== -1) {
                nodes.add(node);
            }
        }
        return nodes;
    }

    private standableNear(place: Place): number {
        for (let radius = 0; radius <= 2; radius++) {
            for (let dx = -radius; dx <= radius; dx++) {
                for (let dz = -radius; dz <= radius; dz++) {
                    const node = this.nodeAt(place.x + dx, place.z + dz, place.level);
                    if (node !== -1) {
                        return node;
                    }
                }
            }
        }
        return -1;
    }

    /** Whether you can stand on a tile. */
    canStand(x: number, z: number, level: number): boolean {
        return this.nodeAt(x, z, level) !== -1;
    }

    // ---- planning

    /** Plans a journey, or returns null if there is no way to get there. */
    plan(from: Place, to: Place, traveller: Traveller): Leg[] | null {
        const start = this.standableNear(from);
        const goal = this.standableNear(to);
        if (start === -1 || goal === -1) {
            return null;
        }
        if (start === goal) {
            return [{ nodes: [start], link: null }];
        }

        // beginners go around things that others do not even notice
        const band = traveller.combatLevel < 10 ? -1 : Math.min(5, Math.floor(traveller.combatLevel / 20));
        const usable = this.links.map(link => (link.when ? (traveller.canUse(link) ? '1' : '0') : '')).join('');
        const key = `${start}:${goal}:${band}:${traveller.fearless ? 1 : 0}:${usable}`;
        const known = this.plans.get(key);
        if (known !== undefined) {
            return known;
        }

        const plan = this.findPlan(start, goal, traveller, band);
        if (this.plans.size > 4000) {
            // forget the oldest half, popular routes come back by themselves
            for (const old of [...this.plans.keys()].slice(0, 2000)) {
                this.plans.delete(old);
            }
        }
        this.plans.set(key, plan);
        return plan;
    }

    private findPlan(start: number, goal: number, traveller: Traveller, band: number): Leg[] | null {
        this.grow();
        const search = ++this.search;
        const heap = new Heap();
        const goalX = this.nodeX[goal];
        const goalZ = this.nodeZ[goal] % 6400;
        const goalWild = isWilderness(this.nodeX[goal], this.nodeZ[goal]);
        const startWild = isWilderness(this.nodeX[start], this.nodeZ[start]);
        const bold = traveller.fearless || goalWild || startWild;
        const scared = band === -1 ? 8 : (band + 1) * 20;

        // dungeons are drawn 6400 tiles north of the surface, fold them back for the estimate
        const estimate = (node: number) => 0.9 * Math.max(Math.abs(this.nodeX[node] - goalX), Math.abs((this.nodeZ[node] % 6400) - goalZ));

        this.cost[start] = 0;
        this.cameFrom[start] = -1;
        this.cameBy[start] = null;
        this.stamp[start] = search;
        heap.push(start, estimate(start));

        while (heap.size > 0) {
            const node = heap.pop();
            if (this.closed[node] === search) {
                continue;
            }
            this.closed[node] = search;
            if (node === goal) {
                return this.unwind(goal);
            }

            const relax = (edge: Edge) => {
                if (this.closed[edge.to] === search || (edge.link?.when && !traveller.canUse(edge.link))) {
                    return;
                }

                let cost = this.cost[node] + edge.cost;
                if (!bold && isWilderness(this.nodeX[edge.to], this.nodeZ[edge.to])) {
                    cost += 400;
                }
                // monsters lose interest in players of more than twice their level
                const danger = this.nodeDanger[edge.to];
                if (danger * 2 >= scared - 20 && danger > scared * 0.6) {
                    cost += 25;
                }
                if (this.nodeLevel[edge.to] > 0) {
                    cost += 2;
                }

                if (this.stamp[edge.to] !== search || cost < this.cost[edge.to]) {
                    this.stamp[edge.to] = search;
                    this.cost[edge.to] = cost;
                    this.cameFrom[edge.to] = node;
                    this.cameBy[edge.to] = edge.link;
                    heap.push(edge.to, cost + estimate(edge.to));
                }
            };

            this.edgesOf(node).forEach(relax);
            this.linkEdges.get(node)?.forEach(relax);
            this.grow();
        }
        return null;
    }

    private grow(): void {
        const needed = this.nodeX.length;
        if (this.cost.length >= needed) {
            return;
        }
        const size = Math.max(needed + 4096, this.cost.length * 2);
        const enlarge = <T extends Float64Array | Int32Array>(old: T, fresh: T): T => {
            fresh.set(old);
            return fresh;
        };
        this.cost = enlarge(this.cost, new Float64Array(size));
        this.cameFrom = enlarge(this.cameFrom, new Int32Array(size));
        this.stamp = enlarge(this.stamp, new Int32Array(size));
        this.closed = enlarge(this.closed, new Int32Array(size));
    }

    private unwind(goal: number): Leg[] {
        const legs: Leg[] = [{ nodes: [], link: null }];
        for (let node = goal; node !== -1; node = this.cameFrom[node]) {
            legs[0].nodes.unshift(node);
            const link = this.cameBy[node];
            if (link) {
                legs.unshift({ nodes: [], link });
            }
        }
        return legs;
    }

    /** Roughly how many tiles of walking a plan is. */
    length(plan: Leg[]): number {
        let total = 0;
        for (const leg of plan) {
            total += leg.nodes.length * STEP + (leg.link?.cost ?? 0);
        }
        return total;
    }

    // ---- the stretch directly ahead

    private static readonly WINDOW = 128;
    private readonly from: Int32Array = new Int32Array(WorldNav.WINDOW * WorldNav.WINDOW);
    private readonly seen: Int32Array = new Int32Array(WorldNav.WINDOW * WorldNav.WINDOW);
    private readonly frontier: Int32Array = new Int32Array(WorldNav.WINDOW * WorldNav.WINDOW);
    private glance: number = 0;

    /**
     * Works out the exact tiles from a position to the first tile that satisfies `isGoal`, staying within the given
     * areas. The result does not include the starting tile; steps through closed doors are part of it.
     */
    trail(from: Place, areas: ReadonlySet<number>, isGoal: (x: number, z: number, node: number) => boolean): number[] | null {
        const size = WorldNav.WINDOW;
        const baseX = from.x - size / 2;
        const baseZ = from.z - size / 2;
        const glance = ++this.glance;
        const { level } = from;

        const start = from.x - baseX + (from.z - baseZ) * size;
        this.seen[start] = glance;
        this.from[start] = -1;
        this.frontier[0] = start;
        let head = 0;
        let tail = 1;

        while (head < tail) {
            const tile = this.frontier[head++];
            const x = baseX + (tile % size);
            const z = baseZ + Math.floor(tile / size);

            if (tile !== start && isGoal(x, z, this.nodeAt(x, z, level))) {
                const path: number[] = [];
                for (let step = tile; step !== start; step = this.from[step]) {
                    path.push(CoordGrid.packCoord(level, baseX + (step % size), baseZ + Math.floor(step / size)));
                }
                return path.reverse();
            }

            for (let dir = 0; dir < 8; dir++) {
                const [dx, dz] = STEPS[dir];
                const nx = x + dx;
                const nz = z + dz;
                if (nx < baseX || nz < baseZ || nx >= baseX + size || nz >= baseZ + size) {
                    continue;
                }
                const next = nx - baseX + (nz - baseZ) * size;
                if (this.seen[next] === glance) {
                    continue;
                }
                const node = this.nodeAt(nx, nz, level);
                if (node === -1 || !areas.has(node)) {
                    continue;
                }
                if (!canTravel(level, x, z, dx, dz, 1, CollisionFlag.BLOCK_NPC_AND_PLAYERS, CollisionType.NORMAL) && !(dir < 4 && DoorMap.at(x, z, level, dir))) {
                    continue;
                }
                this.seen[next] = glance;
                this.from[next] = tile;
                this.frontier[tail++] = next;
            }
        }
        return null;
    }

    /** An area and everything you can step into from there. */
    surroundings(nodes: number[]): Set<number> {
        const areas: Set<number> = new Set(nodes);
        for (const node of nodes) {
            for (const edge of this.edgesOf(node)) {
                areas.add(edge.to);
            }
        }
        return areas;
    }

    centre(node: number): Place {
        return { x: this.nodeX[node], z: this.nodeZ[node], level: this.nodeLevel[node] };
    }

    /** Forgets plans, for example because a door turned out to be locked. */
    forget(): void {
        this.plans.clear();
    }
}

/** Cardinal steps first, in the same order as {@link DIRS}, so that `dir < 4` can be used to look up doors. */
const STEPS: readonly (readonly [number, number])[] = [...DIRS, [-1, -1], [1, -1], [-1, 1], [1, 1]];

export function isWilderness(x: number, z: number): boolean {
    return x >= 2944 && x < 3392 && ((z >= 3520 && z < 4030) || (z >= 9920 && z < 10430));
}

/** Binary min-heap of node ids. */
class Heap {
    private readonly nodes: number[] = [];
    private readonly keys: number[] = [];

    get size(): number {
        return this.nodes.length;
    }

    push(node: number, key: number): void {
        let i = this.nodes.length;
        this.nodes.push(node);
        this.keys.push(key);
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (this.keys[parent] <= key) {
                break;
            }
            this.nodes[i] = this.nodes[parent];
            this.keys[i] = this.keys[parent];
            i = parent;
        }
        this.nodes[i] = node;
        this.keys[i] = key;
    }

    pop(): number {
        const top = this.nodes[0];
        const node = this.nodes.pop()!;
        const key = this.keys.pop()!;
        const size = this.nodes.length;
        if (size > 0) {
            let i = 0;
            while (true) {
                let child = i * 2 + 1;
                if (child >= size) {
                    break;
                }
                if (child + 1 < size && this.keys[child + 1] < this.keys[child]) {
                    child++;
                }
                if (this.keys[child] >= key) {
                    break;
                }
                this.nodes[i] = this.nodes[child];
                this.keys[i] = this.keys[child];
                i = child;
            }
            this.nodes[i] = node;
            this.keys[i] = key;
        }
        return top;
    }
}

export default new WorldNav();
