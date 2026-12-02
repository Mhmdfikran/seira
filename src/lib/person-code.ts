import { api } from "@/state/api";
import { readMembership } from "./membership";

export interface PersonCodeOffer {
  id: string;
  code: string;
  expiresAt: number;
  url: string | null;
  inviteUrl: string | null;
  hint: string | null;
  person: string;
}

export function requestPersonCode(entry: string): Promise<PersonCodeOffer> {
  return api("/api/auth/pairing", { method: "POST", body: JSON.stringify({ person: entry }) });
}

export function personCodeErrorKey(error: unknown): "personCode.signedIn" | "personCode.notListed" | "personCode.failed" {
  const body = typeof error === "object" && error !== null ? (error as { body?: unknown }).body : undefined;
  const code = typeof body === "object" && body !== null ? (body as { code?: unknown }).code : undefined;
  if (code === "person_signed_in") return "personCode.signedIn";
  if (code === "person_not_listed") return "personCode.notListed";
  return "personCode.failed";
}

/** True on a server that manages its own people and gives its own sign-in codes. `config` is the answer of the config call. */
export function serverGivesPersonCodes(config: unknown): boolean {
  if (config && typeof config === "object" && (config as { cloudHome?: unknown }).cloudHome === true) return false;
  const membership = readMembership(config);
  return membership.authority === "local" && membership.pairingCodes;
}

/** True for a listed address with no device. */
export function personNeedsCode(person: { isDomain: boolean; via?: string; devices: number }): boolean {
  return !person.isDomain && !person.via && person.devices === 0;
}

export function canGetPersonCode(person: { isDomain: boolean; via?: string; devices: number }, config: unknown): boolean {
  return personNeedsCode(person) && serverGivesPersonCodes(config);
}
