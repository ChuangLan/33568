# Game simulator

The simulator plays full games against the real server code. Time, shuffles and ids come from a seed,
so the same seed always gives the same game. After every step it checks the rules in `rules.ts`.

```sh
npm run sim -- --games 1000              # play seeds 1..1000 on several processes
npm run sim -- --seed 6 --games 1        # repeat one game
npm run sim -- --games 1000 --strict     # also stop at the known issues
npm run sim -- --games 1000 --profile none   # well-behaved players only (mixed | all | none)
```

A seed gives the same game only for the same version of the code: a change in the game or in the
simulator can change what happens. Keep the commit together with the seed.

A failure report shows the broken rule, the seed, and the shortest list of actions that still breaks it.

| File | Purpose |
| --- | --- |
| `world.ts` | Virtual clock, seeded random numbers and ids |
| `phone.ts` | One player: sees only the messages from the server, then chooses an action |
| `trouble.ts` | Late, repeated, wrong and broken messages, lost connections, and so on |
| `rules.ts` | The rules that must always be true |
| `simulate.ts` | Plays one game: first with trouble, then calm, when the game must move forward |
| `shrink.ts` | Removes actions from a failed game while it still fails |
| `knownIssues.ts` | Bugs that are found but not fixed yet |

When you fix a known issue, delete its entry in `knownIssues.ts` in the same pull request.
If you change the game rules on purpose, update `rules.ts` too.
