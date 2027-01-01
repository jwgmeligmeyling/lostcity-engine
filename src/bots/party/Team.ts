import type Npc from '#/engine/entity/Npc.js';
import type Player from '#/engine/entity/Player.js';

/**
 * People who go around together. The game knows nothing about this and neither do the humans in it: it is what the bots
 * among them have agreed on. All of them look at the same team, so that three friends of one player know of each other.
 */
export default class Team {
    /** Teams by the username of everybody in them. Nobody is in two at the same time. */
    private static readonly teams: Map<string, Team> = new Map();

    /** Usernames of everybody. */
    readonly members: Set<string> = new Set();
    /** What everybody goes for, because one of us said so. */
    target: Npc | Player | null = null;

    static of(username: string): Team | null {
        return Team.teams.get(username) ?? null;
    }

    /** Puts two people in the same team, and everybody they already had with them. */
    static unite(one: string, other: string): Team {
        const team = Team.of(one) ?? Team.of(other) ?? new Team();
        for (const name of [one, ...(Team.of(one)?.members ?? []), other, ...(Team.of(other)?.members ?? [])]) {
            team.members.add(name);
            Team.teams.set(name, team);
        }
        return team;
    }

    /** Somebody goes their own way. */
    remove(username: string): void {
        this.members.delete(username);
        if (Team.teams.get(username) === this) {
            Team.teams.delete(username);
        }
    }

    /** That was it. */
    disband(): void {
        for (const name of [...this.members]) {
            this.remove(name);
        }
    }
}
