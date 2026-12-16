# Creative options review

This review follows the flock-reliability and game-variety pass. It is a scoped
decision list, not a promise to build every idea. The design goal is more
intentional herding, not more punishment or more menus.

## What now works, and what is still shallow

- The campaign has a readable difficulty curve: eight close, highly cohesive
  sheep at the start, then larger and increasingly independent flocks across
  seven authored levels. Seeded endless fields continue that curve.
- Regrouping is configurable, and recently pressured sheep near a gate receive
  local guidance into the pen. This removes brittle gate entry without allowing
  an untouched flock to complete a level by itself.
- Free Roam supports 4–60 sheep, 0–100% cohesion, and a 0–600 second clock.
  Zero disables the clock. Zen supplies a close flock and no timeout.
- The remaining shallow part is the decision loop. Once a player understands
  flanking and barking, most fields ask the same question. Future additions
  should create different herding decisions before adding progression systems.

## Recommended next slices

| Option | Player value | Concrete scope | Main risk / acceptance check | Decision |
| --- | --- | --- | --- | --- |
| **Daily seeded drive** | A short repeatable challenge and an easy score comparison without accounts. | Add one title button, derive the displayed date's seed, reuse `generateLevel`, and put the existing seed in a shareable URL. No server or leaderboard. | Date seeds must be explicit about local vs UTC date. Verify identical level geometry and flock state for the same URL. | **Best small follow-up.** One self-contained PR. |
| **Gather / drive command rehearsal** | Teaches the difference between collecting sheep and pushing them, which is the core skill. | Add two short authored tutorial objectives to the existing level metadata and hint channel. No new dog command yet; the player still uses movement and bark. | Objectives must not interrupt play or block Zen. Test each objective headlessly and on touch. | **Recommended before adding new controls.** |
| **Optional field challenges** | Adds mastery without making the opening harder. | One challenge per authored level, such as “no bark” or “every sheep home.” Store separately from unlock progress; never gate the next level on it. | Avoid hidden rules and timer pressure in Zen. Show the rule before the drive and its result afterward. | **Prototype on First Drive and Scatter first.** |
| **Herding readability pass** | Helps players understand why a flock splits or enters the gate. | A render-only option showing the flock barycentre, the gate invitation radius, and the current drive point. Reuse the existing metrics toggle. | No extra always-on clutter and no renderer writes to sim state. Compare screenshots at desktop and mobile sizes. | **Low-risk developer/accessibility option.** |

## Larger prototypes, only after a focused spike

### Secondary dog commands

A “gather” or “hold” command could create real tactical variety, but it also
changes input, balance, autopilot assumptions, and the fantasy of doing the work
as a dog. Prototype one command with keyboard and touch on a separate branch.
Do not add a command wheel until that command proves useful. The spike needs a
measurable outcome: fewer abandoned drives or a distinct solution to Scatter,
not merely a new animation.

### Multiple pens and sorting

Colored sheep and destination pens would add routing decisions. This is a
medium-to-large simulation change: pen identity, metrics, win rules, HUD,
renderer colors, generated-level fairness, and rest-slot assignment all change.
Start with one hand-authored field and no generator support. Keep it out of Zen
until sorting has a relaxed, non-punitive ruleset.

### Dynamic weather fronts

Weather that changes during a drive could force re-planning, unlike the current
constant wind. A spike should use one deterministic, telegraphed front and no
new art. It must remain seeded and fixed-step. Reject the idea if it produces
unavoidable gate failures or makes low-cohesion settings feel unfair.

## Explicitly deferred

- **Stamina, hunger, predators, and dog damage:** these add pressure and
  punishment rather than better herding decisions; they also conflict with Zen.
- **Currency, unlock shops, and upgrade trees:** the current game needs richer
  field decisions, not grind. Campaign unlocks already provide progression.
- **Online multiplayer and public leaderboards:** server operations, cheating,
  moderation, and deterministic replay validation are outside the current
  no-runtime-dependency scope. Shared seeds capture much of the social value at
  a fraction of the cost.
- **More ambient species solely for variety:** the existing wildlife already
  supports the meadow. New art should follow a gameplay need rather than consume
  the next art and visual-review budget.

## Guardrails for every proposal

1. Preserve deterministic fixed-step simulation and seeded randomness.
2. Keep the first level small and forgiving; mastery belongs in optional goals
   and later fields.
3. Every timed rule needs a timeless counterpart, and Zen never gains a loss
   clock.
4. Add a failing behavioral regression before changing flock or pen rules.
5. Test desktop and touch layouts, review screenshots, and keep generated
   fields solvable across representative seeds.
6. Ship one option per PR with a stated acceptance check. Revert prototypes
   that add controls or HUD without adding a distinct herding decision.
