// Whether the person who made a Bot API key may still use it, on a Team Cloud. The answer comes from the team directory
// (team-people.ts), which holds only what the Admin said: each member it paired, at the role it paired them, the role its
// roster check reports, and who it said left. The roster check asks about every maker of a key that still works, with or
// without a session (cloud-team-roster.ts), so the directory keeps their current role. A live session's scopes never
// decide it. A maker the directory does not name, who left, whose last word from the Admin is older than
// KEY_MAKER_WORD_MS, or whose directory cannot be read, is refused.

import { closeSync, existsSync, fsyncSync, openSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import { writeFileAtomic } from "../atomic.ts";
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
  /** Makers to refuse whatever the directory says (keyMakerRoster): a removal not written yet, or, after a stop that was not
   * clean, a maker the Admin has not named in the team since this start or has removed since. */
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
 * and the check asks about every maker of a key that still works. A removal is held in memory first, so `refused` refuses
 * the maker's keys until the directory and the key file are both written. Each step runs even when the other one fails.
 * A removal that is not written stays in `keyMakers`, so the roster check asks the Admin about it again at each check,
 * and the Admin's answer then decides.
 * A restart holds a removal too. `marker` (the guard) is written and synced at the start, and, as with the session store,
 * the server does not start without it: so every stop that is not clean leaves it on disk. It is removed only at a clean
 * stop when the directory and the key file hold every change, every removal included (`close`). When it is still there
 * at the next start, or the session store finds its own marker (`unclean`), the saved directory and keys may be older
 * than the Admin's last word: each maker's keys are refused
 * until the Admin names them in the team again (a roster check answer, or a pairing it signs after the start, `issued`),
 * and the guard stays until the Admin has answered for every maker of a key that still works. */
export function keyMakerRoster(deps: {
  /** `written` writes what is not saved yet, and is true when the file holds everything. */
  people: { seen(email: string, role: TeamRole): void; everyone(): readonly KeyMakerPerson[]; written?(): boolean } | null;
  keyOf: (email: string) => string;
  keys: { makers(): Iterable<string>; revokeMintedBy(person: string): unknown; written?(): boolean };
  /** False, or a throw, when the directory could not be written. */
  left: (email: string) => boolean | void;
  log?: (line: string) => void;
  /** The file that says a stop was not clean (beside the directory). Null off a team. Throws when it cannot be written. */
  marker?: string | null;
  /** True when another sign says the last stop was not clean: the session store's own marker, which an older version
   * without `marker` leaves too. */
  unclean?: boolean;
}) {
  /** The person keys the Admin said are not in the team whose removal is not written yet, with their address. */
  const unwritten = new Map<string, string>();
  /** After a stop that was not clean: only the makers the Admin named in the team since this start keep their keys. */
  const confirmed = new Set<string>();
  const marker = deps.marker ?? null;
  const confirmedOnly = marker !== null && (deps.unclean === true || existsSync(marker));
  if (marker !== null) {
    try {
      writeFileAtomic(marker, "The team directory is open.\n", { mode: 0o600 });
      syncFolder(dirname(marker));
    } catch {
      throw new Error("Could not establish safe team directory storage.");
    }
  }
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
    refused: (mintedBy: string): boolean => unwritten.has(mintedBy) || (confirmedOnly && !confirmed.has(mintedBy)),
    /** At a stop: writes each removal and change still unwritten, and marks the stop clean only when the directory and the key
     * file hold everything and, after a stop that was not clean, the Admin has answered for every maker of a key that still
     * works. It never throws. */
    close: (): void => {
      // Deleting the current entry while iterating a Map is safe.
      for (const email of unwritten.values()) {
        try { notInTeam(email); } catch { /* still unwritten: the next start trusts only the Admin's new word */ }
      }
      if (marker === null || unwritten.size) return;
      try { if (deps.people?.written?.() === false || deps.keys.written?.() === false) return; } catch { return; }
      if (confirmedOnly) {
        let open = true;
        try { open = keyMakerAddresses(deps.people?.everyone() ?? [], deps.keyOf, deps.keys.makers()).some((email) => !confirmed.has(deps.keyOf(email))); } catch { /* unread: keep the marker */ }
        if (open) return;
      }
      try {
        syncFolder(dirname(marker)); // the renames of the directory and the keys beside it first
        unlinkSync(marker);
        syncFolder(dirname(marker));
      } catch { /* left in place: the next start trusts only the Admin's new word */ }
    },
  };
}

/** Makes a rename or a removal in `folder` survive a power loss. Windows has no folder fsync, so nothing is claimed there. */
function syncFolder(folder: string): void {
  if (process.platform === "win32") return;
  const fd = openSync(folder, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
