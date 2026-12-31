import { RuleId } from './rules';

export interface KnownIssue {
  rule: RuleId;
  /** Only failures whose text matches count as this issue. */
  match: RegExp;
  note: string;
}

/**
 * Real bugs that are found but not fixed yet. The simulator notes them and goes on, so that they do
 * not hide new bugs. Delete an entry together with its fix; the regression test then guards the fix.
 */
export const KNOWN_ISSUES: KnownIssue[] = [
  {
    rule: 'no-stuck-game',
    match: /^ROUND_END .*host offline/,
    note: 'Only the host can start the next round, so the game waits forever when the host is offline',
  },
  {
    rule: 'offline-autoplay',
    match: /was offline before the game/,
    note: 'A player who goes offline before the start is not played by the AI, so everybody waits at each of their turns',
  },
  {
    rule: 'auto-pass-fair',
    match: /passed automatically/,
    note: 'The 4 s automatic pass ignores 连对 that need cards from a triple',
  },
  {
    rule: 'skip-is-final',
    match: /chose 不出/,
    note: 'The server lets a player 点/岔 after 不出 (the page hides the button)',
  },
];
