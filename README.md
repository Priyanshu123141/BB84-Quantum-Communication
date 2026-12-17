# quED Live Bench and BattleShip 84

A website that lets anyone run a BB84 quantum key exchange on a real qutools quED from their browser, and then use that key in a game. We built it at the University of Washington's QT3 Lab in Autumn 2026, for high school students who have never seen quantum key distribution.

- **Drive the real quED.** Type angles for Alice's half-wave plate and Bob's polarizer and the motors turn. Set the counting time, watch the live count rate and save the readings as a CSV file.
- **Learn the idea first.** A short Introduction pop-up explains one photon at a time, shows single photons flying through the optics in 3D, and explains how the chance of a detection (and so the count rate) depends on the angles. A small XOR worksheet, "Find the key", shows how a key encrypts a message.
- **Play BattleShip 84.** Alice and Bob are two submarines hiding from aliens. The quED makes a BB84 key from real photons, and Alice uses it to send Bob their secret meeting place.

## What you need

- A qutools quED with the motorised half-wave plate (motor 1, Alice) and polarizer (motor 2, Bob), and the quED's IP address.
- Python 3. The server uses only the standard library, so there is nothing to install.
- A recent web browser.

## Start it

1. Download or clone this repository.
2. Open `qued_settings.json` and replace `QUED_IP` with your quED's IP address (see the next section).
3. Start the server:

```
cd quED_live_bench
python server.py
```

The page opens at **http://localhost:8000**. Press `Ctrl+C` in the terminal to stop the server.

To try the page without a quED:

```
python server.py --demo
```

A simulated quED answers instead: the motors take time to turn, and the counts follow Malus's law with noise.

## The quED's IP address

The server reads the quED's address from **`qued_settings.json`**, in the main folder next to `server.py`, every time it starts. The file holds just the address:

```
{
  "address": "QUED_IP:8080"
}
```

Before you start the server, replace `QUED_IP` with your quED's IP address (keep the `:8080`) and save the file. Until a real address is in it, the page says "Can't reach the quED (no IP address set in qued_settings.json)". If the file is ever missing, `python server.py` makes it again with the placeholder and tells you where it is.

- When the server starts, the terminal says which address it is using and where that came from.
- To try another address for one run without changing the file: `python server.py --qued IP:8080`.
- If you share your copy of this project, put the placeholder back first, so your quED's address doesn't go public.

**If `curl` works in Terminal but the page can't reach the quED** ("no route to host"): that's macOS's *Local Network* privacy setting, which blocks apps like Python from local devices but not Apple's own `curl`. The server notices this and sends its requests through `/usr/bin/curl` instead. To let Python talk to the quED directly, turn on the app you start the server from (Terminal or VS Code) in System Settings → Privacy & Security → Local Network, then restart it.

## What's on the page

- **Status bar:** the page's name and the connection status, a green dot and "Connected to the quED" (amber in demo mode, red with the reason if the quED can't be reached). The quED's address isn't shown anywhere on the pages.
- **Introduction:** a pop-up that opens every time the page does, except when you come back from BattleShip 84 with *Back to the bench* (open it again with *Introduction* at the top). Four pages: (1) one photon at a time through the bench (the half-wave plate rotates the photon by twice its own angle); (2) **Polarization of the photons**, described below; (3) the chance of a detection, which depends on the angle between the photon after it leaves the half-wave plate and Bob's polarizer (100%, 50% and 0%, each with an example, and a table of the same three examples); (4) how the count rate follows that chance (about 100 aligned, 50 to 60 at 45° apart, under 10 at 90° apart).
- **The quED Live Bench:** a 3D model of the bench, made in Blender and seen from the front and above (drag to turn it, *Reset view* goes back; scrolling over it just scrolls the page). Each optic has a label box showing its angle, and a red laser beam runs from the laser, off the mirror, through Alice's half-wave plate and Bob's polarizer to the detector. After Bob the beam keeps cos²(photon − polarizer) of its light, so it stops at Bob when the two are crossed. The **detector**, a small rectangle, lights up green whenever APD 0 counted more than 0 in the last counting window.
- **Settings and count rate,** beside the model (under it on narrow screens). A box for Alice's half-wave plate angle and a box for Bob's polarizer angle: press **Enter** and the real motor turns. The **counting time** is how long the detector counts for each reading (the quED's integration time, `int`). Every time the page opens it sets this to **100 ms**, once the quED answers; after that, type it in milliseconds and press **Enter**, or press 0.1 s / 1 s / 5 s / 10 s / 30 s. Longer counting gives steadier numbers but slower readings. The **i** next to each optic's name opens a box while the pointer is over it (a tap on a phone) that explains what the optic does, with a small drawing and the result for the angles set right now. **Count rate** shows the live APD 0 count per counting window (for example "100 counts / 0.1 s"), and *Save as CSV* downloads the readings.
- **Polarization of the photons** (page 2 of the Introduction): a drawing of the bench on an optical breadboard, seen from behind the laser looking down the beam (drag to turn it). Alice's half-wave plate and Bob's polarizer sit in rotation mounts with a degree scale, each with a placard showing its name and angle, and the detector glows green when a photon lands. Single photons fly through, each drawn with an arrow for its polarization: horizontal from the laser, twice the plate's angle after the half-wave plate, and along the polarizer after that (or it stops at the polarizer, with a chance of 1 − cos² of the angle between them). Its own angle boxes turn only this drawing, and a row of squares shows which of the last 30 photons got through. It's a picture of single photons; the real counts are under Count rate.
- **How does encryption work?** A button that opens (and, pressed again, closes) **Find the key**, and at its end **BattleShip 84**. A few lines explain encryption: a message is turned into a standard binary code, Alice and Bob share a random key, and wherever the key has a 1 the message bit flips (XOR), with one worked letter (A = 01000001). Then a worksheet: a 4-letter word in bits, the bits Alice sent, and a box under each letter for its 8-bit key. *Check* marks each letter green or red, *Hint* fills in one letter and says why, and *New word* starts again.
- **Play Game** opens **BattleShip 84** inside the page, under the button (`battleship.html#embed` in a frame that grows to fit the game; *Close the game* folds it away). `battleship.html` also works on its own.

## BattleShip 84: how the key is made

Alice picks a meeting block on a 4 × 4 sea: 2 bits for the column, then 2 for the row, so the message is 4 bits. The quED makes a BB84 key for it from real photons.

- **The question:** before the first round, the game asks how many random bits Alice and Bob will need for a 4-bit key, then explains the answer: a try is kept 1 time in 4 (same basis, and a click), so each key bit costs 16 random bits on average, 64 for the key (128 with the 4 check bits). At the end of each round it shows how many the round really took.
- **Random bits** come from the browser's cryptographically secure generator (`crypto.getRandomValues`), not `Math.random`, which can be predicted. Each round makes 128 to start, shown as groups of 4 (one group per try), and 16 more whenever they run out.
- **Each try** uses 4 of them (Alice's basis and bit, Bob's basis and bit), turns both motors (to the nearest equivalent angle, so turns stay short) and takes a fresh reading. The aligned reading at the start of each round tells the game how the quED is counting:
  - **Count mode** (full counts): 75% or more of the aligned reading is a click, 25% or less is no click, and anything in between (the other basis) is decided by a random bit, as it would be for one photon.
- **Kept tries** (same basis and a click) give 4 check bits, compared out loud, and then the 4-bit key. The block is encrypted with the key (XOR), and the player, as Bob, decrypts it. The aliens bomb the block they read from the encrypted bits, so without the key they hit the meeting block only by luck, about 1 time in 16.
- **Alien probes** (a tick box, hidden for now: remove `hidden` from its label in `battleship.html` to bring it back) intercept each photon and resend their own. About 1 kept bit in 4 then comes out wrong, and the check bits usually catch them.
- **Send without a key** shows what happens otherwise.

A round sets the counting window to 0.1 s and measures the aligned reading fresh. Each try waits 1 s for the motors to stop, skips the window that overlapped the move and uses the next whole one, so a try takes about 1.3 s and a round of about 32 tries roughly 40 seconds.

## How the server talks to the quED

A web page isn't allowed to call the quED directly, so `server.py` does it for the page, with plain HTTP GET requests to `http://QUED_IP:8080/`:

| What you do on the page | What the server sends |
|---|---|
| type a half-wave plate angle, press Enter | `?action=set&param=pm1&value=<angle>` |
| type a polarizer angle, press Enter | `?action=set&param=pm2&value=<angle>` |
| (all the time, twice a second) | `?action=get&param=cnt` |
| (once, at start) | `?action=get&param=int` |
| BattleShip 84: each BB84 try | `?action=set&param=pm1&value=<a>` and `pm2`, then `get cnt` until a fresh window arrives |
| type a counting time, press Enter | `?action=set&param=int&value=<ms>`, then `?action=get&param=int` to check what the quED really uses |

After a motor command the server waits `--settle` seconds, then skips the counting window that was running while the motor moved, so every reading is counted entirely after the motor stopped. The aligned reference is the average of 3 such windows. A reading therefore takes one to two counting windows, and the reference up to four. If you type a new angle while a reading is being counted, the motor moves right away and the reading starts again. If the counting time changes in the middle of a reading, it starts again with the new window. Count rates are always shown per second, so a reference measured at one counting time still compares with readings at another.

You can send the same commands by hand from Terminal. For example, to set the counting time to 10 s and then check it:

```
curl "http://QUED_IP:8080/?action=set&param=int&value=10000"
curl "http://QUED_IP:8080/?action=get&param=int"
```

The server only listens on your own computer (127.0.0.1); nobody else on the network can reach it.

## Options

| Option | Default | What it does |
|---|---|---|
| `--qued IP:8080` | the address in `qued_settings.json` | where the quED is, for this run only |
| `--demo` | off | use a simulated quED |
| `--port 8000` | 8000 | port for the page |
| `--hwp-zero 0` | 0 | motor 1 value that puts the half-wave plate at 0° (added to every angle you type) |
| `--pol-zero 0` | 0 | motor 2 value that puts the polarizer at 0° (horizontal) |
| `--settle 1.0` | 1 s | how long a motor needs to finish turning |
| `--timeout 4` | 4 s | how long to wait for the quED to answer |
| `--no-browser` | off | don't open the page automatically |

Example: `python server.py --hwp-zero 3.5 --pol-zero -2 --settle 2`

## Check these on your quED first

1. **Zero offsets.** Set the polarizer to 0, 45, 90… and check the counts behave as expected. If the real zero is off, use `--hwp-zero` / `--pol-zero`.
2. **Decimal angles.** The page sends values like `22.5`. To see exactly what was sent and what the quED replied, open http://localhost:8000/api/state and look at `log` (the last 25 commands).
3. **Settle time.** If the first reading after a move looks wrong, raise `--settle`.
4. **Channel 0 is APD 0** (Bob's detector). The CSV from *Save as CSV* has every channel the quED reports.

## Good to know

- **The aligned reference uses half-wave plate 0° and polarizer 0°,** and BattleShip 84 measures it fresh at the start of every round. If the real zeros are off, fix them with `--hwp-zero` / `--pol-zero` first.
- **Save as CSV** downloads every reading: the angles, the counts in each channel, each detector's count rate per second (unrounded), and the reading compared with the aligned one (aligned = 1).
- If you open `index.html` by double-clicking it, nothing works: always start `server.py` and use http://localhost:8000.

## Files

```
server.py                    the local server (Python standard library only)
qued_settings.json           your quED's IP address (QUED_IP:8080 until you change it)
.gitignore                   keeps saved readings and macOS and Python leftovers out of git
web/index.html               the bench page
web/style.css
web/app.js                   the 3D bench, the settings and the count rate
web/polview.js               the Polarization of the photons drawing (three.js)
web/learn.js                 the Introduction pop-up, the i buttons, and the button that opens Find the key
web/game.js                  Find the key (opened by "How does encryption work?")
web/battleship.html, battleship.js, battleship.css   the BattleShip 84 game
web/sim.js                   a simulated quED, used only when the page is opened somewhere other than server.py; does nothing on localhost
web/models/qued_bench.glb    the 3D model of our bench, made in Blender
web/vendor/                  three.js r128 with its glTF loader, orbit controls and room lighting (MIT licence), so the page works offline
```

To use a different 3D model, export it from Blender as `web/models/qued_bench.glb` and keep the two rotating parts named `Rotor HWP Alice` and `Rotor Polarizer2 Bob` (the exporter turns the spaces into underscores, which is what the page looks for). The page spreads the optics out along the beam (half-wave plate 1 cm toward the mirror, polarizer 2.5 cm toward the detector), hides the printed tapes on the two housings (the label boxes go there) and the fiber coupler, and draws the laser beam and the detector rectangle; change these in the `loaded()` part of `web/app.js`.


## Credits

Made at the University of Washington's QT3 Lab, Autumn 2026, by Priyanshu Aggarwal.
