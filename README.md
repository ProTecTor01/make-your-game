# Make Your Game: Bomberman

Plain JavaScript/DOM Bomberman for the 01 `make-your-game` subject.

## Features

- Bomberman-style arena with hard walls, destructible blocks, bombs, flames, power-ups, bots, score, lives and countdown timer.
- `requestAnimationFrame` game loop.
- DOM rendering only: no canvas and no frontend framework.
- Three deterministic procedural tile maps: Classic Garden, Crossroads and Stone Fortress.
- Pause menu with continue and restart.
- Solo mode for the audit requirements.
- Local two-player mode on one keyboard against bots.
- Online host/join mode over WebSocket for up to 4 total players on the same network.
- Empty online player slots are controlled by bots until a real player joins.
- Save/load to browser storage and to `data/save.json` through the Go server.

## Run

```bash
go run .
```

Open:

```text
http://localhost:8080
```

For another device, use the LAN URL printed by the server, for example:

```text
http://192.168.1.25:8080
```

## Controls

- Player 1: `WASD` to move, `Space` to place a bomb.
- Player 2 in Local Duo: arrows to move, `Enter` to place a bomb.
- Player 3 profile: `IJKL` to move, `U` to place a bomb.
- Player 4 profile: numpad `8456` to move, numpad `0` to place a bomb.
- Pause: `P` or `Escape`.

Use the `Controls` panel to remap every action. Bindings are saved in the browser. Online clients use the control profile that matches their assigned player slot.

## Online Play

1. On the first browser, choose `Online Host`, keep or change the room name, then press `Start` or `Connect`.
2. On up to three other devices, open the host computer's LAN URL.
3. Choose `Online Join`, enter the same room name, then press `Connect`.
4. Each joining player uses `WASD` and `Space`.

The host is authoritative: it runs physics, bots, bombs and score, while joined clients send keyboard input and receive state snapshots. Online play has 4 player slots total: the host uses slot 1, connected players take slots 2-4, and empty slots are replaced by bots.
