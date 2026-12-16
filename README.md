# Triangle Hero

> **Disclaimer: this project is 100% vibe coded.** It was built entirely by prompting an AI coding assistant, for a university project (UQAC, course 8DJV105 *Conception des systèmes et des mécaniques de jeux*, a game systems and mechanics design course). It is a game design prototype, not production code.

A one-button rhythm game parody in the spirit of Guitar Hero, played on the humblest instrument of the orchestra: **the triangle**.

The game itself is in French.

## The story

Ever since candlelight concerts took over, nobody buys tickets to the symphony orchestra anymore. The bills are piling up, and the power company keeps cutting the electricity in the middle of the show. Tonight you're on triangle. Fill the cash register, and keep playing when the lights go out.

## How to play

- **One button:** press <kbd>Space</kbd>, click, or tap the screen when a triangle reaches the target.
- **Lights on:** hit each note as it crosses the target (about ±0.14 s window).
- **Power cut:** the highway and the notes disappear into darkness. The music keeps playing, muffled. Keep the tempo in your head and hit blind. A short flicker warns you before each cut, and brief power surges sometimes let you glimpse the highway.
- **Don't overplay:** pressing when there is no note costs you, just like missing one.
- <kbd>Esc</kbd> or <kbd>P</kbd> pauses the game. In the setlist, <kbd>↑</kbd> <kbd>↓</kbd> pick a song.

## Rules and systems

- **Score (cash):** you start with $1,000. A hit earns $100 × multiplier, and a hit in the dark earns double. A miss or a press on nothing costs $100.
- **Streak multiplier:** ×2 after 10 notes in a row, ×3 after 20, ×4 after 30. Any mistake resets the streak.
- **Crowd meter (health):** the needle on the right goes from *HUÉ* (booed) to *TING*. It starts in the middle, goes up on every hit and down on every miss or overplay. When it hits zero, the crowd boos you off the stage. From the start, 5 misses in a row fail the song; from a full meter, 10.
- **Power cuts:**
  - The first cut comes after about 20 s, and each cut lasts longer than the last.
  - When the lights come back, a banner shows how many notes you hit in the dark.
  - *King of the Hill* has a scripted cut right in the middle of a fast burst of notes: 10 notes to play blind, with only 0.6 s of warning.
- **Results:** cash, accuracy, blind hits, best streak, a 1-to-5 triangle rating. Your high score is saved in the browser.

## Songs

Notes come straight from the song's MIDI file: every triangle hit written in the MIDI (channel 10, notes 80/81) becomes a note to play, and the rest of the MIDI plays as the backing track. The triangle is only heard when *you* hit it, so a miss leaves an audible gap in the music.

Included setlist:
1. *In Your Eyes* (Peter Gabriel)
2. *Stand By Me* (Ben E. King)
3. *King of the Hill* (TV theme, expert)

To add a song, drop a `.mid` file in `songs/`; it is detected automatically. Per-song options (triangle notes, end time, scripted cuts) are in the `SONGS` list at the top of `game.js`.

## Running it locally

The game is plain HTML, CSS and JavaScript, with no build step. Browsers block MIDI loading from `file://`, so serve the folder:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. An internet connection is needed for Three.js, the fonts and the instrument samples (loaded from CDNs).

## Under the hood

- `game.js`: game logic (timing, scoring, multiplier, crowd meter, power cuts, menus, audio effects). Key tuning values sit at the top of the file (`ROCK`, `POINTS`, `HIT_WINDOW`).
- `renderer3d.js`: the 3D highway with [Three.js](https://threejs.org) / WebGL. It has a perspective camera, a scrolling fretboard, chrome rails, frets on the song's real beats, triangle gems, hit flames, and the blackout veil. If Three.js fails to load, the game falls back to a 2D canvas.
- `midi.js`, `midi-player.js`: MIDI parsing and playback with General MIDI instrument samples ([soundfont-player](https://github.com/danigb/soundfont-player)).
- `bg.mp4`: background video looping behind the highway (no sound).
- Sounds:
  - `sounds/triangle.mp3` is the triangle sample from the FluidR3 GM soundfont.
  - `crowd.mp3` is the crowd during the song, and `crowd_gasp.mp3` plays when the power goes out.
  - `missed.mp3` plays on a missed note.
  - A press on nothing plays a pitched-up, distorted triangle.

## Credits

- Based on [rhythm](https://github.com/KABAMJ0/rhythm) by Jurre Kol (MIT License, see `LICENSE`). The original timing mechanic was kept and expanded.
- Inspired by *Guitar Hero III* and *Rock Band*. This is a fan-made, non-commercial student parody with no affiliation to Activision or Harmonix.
- Song MIDIs, the background video and crowd sounds belong to their respective owners and are included for educational purposes only.
