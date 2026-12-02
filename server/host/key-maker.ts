// Whether the person who made a Bot API key may still use it, on a Team Cloud. The answer comes from the team directory
// (team-people.ts), which holds only what the Admin said: each member it paired, at the role it paired them, the role its
// roster check reports, and who it said left. The roster check asks about every maker of a key that still works, with or
// without a session (cloud-team-roster.ts), so the directory keeps their current role. A live session's scopes never
// decide it. A maker the directory does not name, who left, whose last word from the Admin is older than
// KEY_MAKER_WORD_MS, or whose directory cannot be read, is refused.

import { MACHINE_MINTER } from "../bot-api-host.ts";
import type { TeamRole } from "../cloud-team.ts";

export interface KeyMakerPerson { email: string; role: TeamRole; lastSeenAt: number; leftAt?: number }

/** How old the Admin's last word about a key's maker may be. The roster check asks every 5 minutes, so only an Admin that
 * stays silent for a day stops the keys, until its next answer. */
export const KEY_MAKER_WORD_MS = 24 * 60 * 60_000;

export interface KeyMakerDeps {
  /** True on a Team Cloud. Off a team, every key works as it did. */
  team: boolean;
  /** Everyone the Admin paired here, the ones who left included. Null when the machine keeps no directory. */
  people: () => readonly KeyMakerPerson[] | null;
  /** The key a person's keys are made under (personKey). */
  keyOf: (email: string) => string;
  /** Whether this member may edit the bot now: its sharing and their grant. */
  memberEdits: (email: string, botId: string) => boolean;
  now?: () => number;
}

/** The check at each Bot API call: may a key that `mintedBy` made still drive `botId`? */
export function keyMakerMay(deps: KeyMakerDeps): (botId: string, mintedBy: string | undefined) => boolean {
  return (botId, mintedBy) => {
    if (!deps.team || mintedBy === MACHINE_MINTER) return true;
    if (mintedBy === undefined) return false;
    try {
      const person = deps.people()?.find((one) => deps.keyOf(one.email) === mintedBy);
      if (!person || person.leftAt !== undefined || (deps.now ?? Date.now)() - person.lastSeenAt > KEY_MAKER_WORD_MS) return false;
      return person.role !== "member" || deps.memberEdits(person.email, botId);
    } catch {
      return false;
    }
  };
}

/** The addresses of the people in the directory, who did not leave, whose keys (`makers`, by personKey) still work: the
 * roster check asks the Admin about each of them. */
export function keyMakerAddresses(people: readonly KeyMakerPerson[], keyOf: (email: string) => string, makers: Iterable<string>): string[] {
  const keys = new Set(makers);
  return people.filter((person) => person.leftAt === undefined && keys.has(keyOf(person.email))).map((person) => person.email);
}

/** What the roster check (cloud-team-roster.ts) tells the directory and the keys: the directory keeps each role the Admin
 * reports; an address the Admin says is not in the team loses its keys and is recorded as left, as a member-left notice
 * does; and the check asks about every maker of a key that still works. */
export function keyMakerRoster(deps: {
  people: { seen(email: string, role: TeamRole): void; everyone(): readonly KeyMakerPerson[] } | null;
  keyOf: (email: string) => string;
  keys: { makers(): Iterable<string>; revokeMintedBy(person: string): unknown };
  left: (email: string) => void;
}) {
  return {
    vouched: (email: string, role: TeamRole): void => deps.people?.seen(email, role),
    notInTeam: (email: string): void => { deps.keys.revokeMintedBy(deps.keyOf(email)); deps.left(email); },
    keyMakers: (): string[] => keyMakerAddresses(deps.people?.everyone() ?? [], deps.keyOf, deps.keys.makers()),
  };
}
