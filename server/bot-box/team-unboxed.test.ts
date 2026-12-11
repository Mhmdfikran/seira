import { describe, expect, it } from "vitest";

import { teamTurnsUnboxed } from "./team-unboxed.ts";

const box = (on: boolean) => ({ enabled: () => on });

describe("turns on a Team Cloud whose bot box is off", () => {
  it("run confined only on a Team Cloud without the box", () => {
    expect(teamTurnsUnboxed({ id: "t1", name: "Acme" }, box(false))).toBe(true);
    expect(teamTurnsUnboxed({ id: "t1", name: "Acme" }, box(true))).toBe(false);
    expect(teamTurnsUnboxed(null, box(false))).toBe(false);
    expect(teamTurnsUnboxed(undefined, box(false))).toBe(false);
  });
});
