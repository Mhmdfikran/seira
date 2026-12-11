// Security invariant: on a Team Cloud the bot box is what keeps one member's conversations from another member's bot
// shell (docs/team-cloud.md, "In the bot box"). Without it every turn runs confined, never with an open shell.

/** Whether a Team Cloud's turns must run confined because the bot box is not on for every bot. */
export function teamTurnsUnboxed(team: unknown, box: { enabled(): boolean }): boolean {
  return team !== null && team !== undefined && !box.enabled();
}
