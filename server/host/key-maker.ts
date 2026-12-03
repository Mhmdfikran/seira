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
  /** Makers to refuse whatever the directory says (keyMakerRoster): each maker the Admin has not named in the team since
   * this start, or has said is not in the team since then. */
  refused?: (mintedBy: string) => boolean;
}

/** The check at each Bot API call: may a key that `mintedBy` made still drive `botId`? */
export function keyMakerMay(deps: KeyMakerDeps): (botId: string, mintedBy: string | undefined) => boolean {
  return (botId, mintedBy) => {
    if (!deps.team || mintedBy === MACHINE_MINTER) return true;
    if (mintedBy === undefined) return false;
    try {
      if (deps.refused?.(mintedBy)) return false;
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

/** What the roster check (cloud-team-roster.ts) and a member-left notice tell the directory and the keys: the directory
 * keeps each role the Admin reports; an address the Admin says is not in the team is recorded as left and loses its keys;
 * and the check asks about every maker of a key that still works. A removal is held in memory first, and each step runs
 * even when the other one fails. A removal that is not written stays in `keyMakers`, so the roster check asks the Admin
 * about it again at each check, and the Admin's answer then decides.
 * A start cannot prove that the saved directory and keys hold the Admin's last word: a write can fail, and the server can
 * stop before it writes again. So after every start, `refused` refuses each maker's keys until the Admin names them in the
 * team again: in a roster check answer (the first comes a minute after a start, TEAM_ROSTER_FIRST_MS), or in a pairing
 * it signed since the start (`issued`). */
export function keyMakerRoster(deps: {
  people: { seen(email: string, role: TeamRole): void; everyone(): readonly KeyMakerPerson[] } | null;
  keyOf: (email: string) => string;
  keys: { makers(): Iterable<string>; revokeMintedBy(person: string): unknown };
  /** False, or a throw, when the directory could not be written. */
  left: (email: string) => boolean | void;
  log?: (line: string) => void;
}) {
  /** The person keys the Admin said are not in the team whose removal is not written yet, with their address. */
  const unwritten = new Map<string, string>();
  /** The makers the Admin named in the team since this start, and did not remove since: only their keys work. */
  const confirmed = new Set<string>();
  /** Throws when the directory or the key file could not be written. */
  const notInTeam = (email: string): void => {
    const person = deps.keyOf(email);
    confirmed.delete(person);
    unwritten.set(person, email);
    let failure: unknown = null;
    try { if (deps.left(email) === false) failure = new Error("the team directory could not be saved"); } catch (error) { failure = error; }
    try { deps.keys.revokeMintedBy(person); } catch (error) { failure ??= error; }
    if (failure !== null) throw failure;
    unwritten.delete(person);
  };
  return {
    vouched: (email: string, role: TeamRole): void => {
      unwritten.delete(deps.keyOf(email));
      confirmed.add(deps.keyOf(email));
      deps.people?.seen(email, role);
    },
    notInTeam,
    /** A member-left notice: the same removal. It never throws; a removal not written waits for the next roster check. */
    leave: (email: string): void => {
      try { notInTeam(email); } catch (error) { deps.log?.(`team roster: a removal is not saved yet (${error instanceof Error ? error.message : String(error)})`); }
    },
    /** Each session opened from now on (SessionRegistry.onSessionIssued). One that a pairing the Admin signed opened
     * (cloud-home.ts) is its word that the person is in the team now; pairing codes live only in memory, so that word is
     * from this start. A phone's code (`memberCheckedAt`) and a move-in sign-in come from a session already here. */
    issued: (session: { email?: string; membershipAuthority?: string; memberCheckedAt?: number; moveIn?: string }): void => {
      if (session.membershipAuthority === "team" && session.email && session.memberCheckedAt === undefined && session.moveIn === undefined) confirmed.add(deps.keyOf(session.email));
    },
    keyMakers: (): string[] => [...keyMakerAddresses(deps.people?.everyone() ?? [], deps.keyOf, deps.keys.makers()), ...unwritten.values()],
    refused: (mintedBy: string): boolean => unwritten.has(mintedBy) || !confirmed.has(mintedBy),
    /** At a stop: writes each removal still unwritten. It never throws. */
    close: (): void => {
      // Deleting the current entry while iterating a Map is safe.
      for (const email of unwritten.values()) {
        try { notInTeam(email); } catch { /* still unwritten: the next start asks the Admin about every maker again */ }
      }
    },
  };
}
