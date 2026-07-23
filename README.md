# Vector Invaders Web

Vector Invaders is a responsive browser edition of the desktop arcade game.
Version **1.0.2** runs entirely in the browser with no game server or external
assets required.

[Play Vector Invaders on GitHub Pages](https://mikequinlan.github.io/vector-invaders/)

## Features

- 55-enemy waves with arcade-style acceleration
- destructible shields, enemy fire, and bonus saucers
- diving invaders beginning on wave 2
- keyboard, mouse, and touch controls
- procedural Web Audio sound effects
- responsive 4:3 canvas gameplay

## Controls

| Action | Keyboard / pointer |
|---|---|
| Move | `A` / `D`, left / right arrows, or touch buttons |
| Fire | `Space`, canvas tap, or the Fire button |
| Pause / resume | `P`, `Esc`, or the Pause button |
| Toggle sound | `M` or the Sound button |
| Restart | `Enter`, `Space`, or `R` |

## Local development

Node.js 22.13 or newer is required.

```bash
npm install
npm run dev
```

The normal `npm run build` command produces the Sites/vinext deployment. The
GitHub Pages workflow uses `npm run build:pages` to create a fully static build
from the same React game component.

## Verification

```bash
npm test
npm run lint
```
