# Scampton: The Great

## Play

Open `index.html` from a local web server to play the game.
Touchscreens use Mollomm1's virtual joystick layout and Z/X/C button artwork.

## Install on iPhone or iPad

Open the hosted site in Safari, tap **Share**, then **Add to Home Screen**.
The installed app shell opens offline after its first visit; game data is
stored separately by the browser after the initial download.

## Create a standalone HTML file

Run `node scripts/build-singlefile.mjs` to generate `singlefile.html`. You can
open or drag that file into a Chromium-based browser. It embeds the runtime,
WebAssembly engine, styling, and compressed game data, so it works offline.
When opened directly from a local file, game data and saves stay in memory for
that tab only.

The generated HTML is about 150 MB and is published as a release asset:
[Download the standalone game](https://github.com/ytsodacan/scampton/releases/download/standalone-html/singlefile.html).
The generated file is ignored by Git; run the build script to recreate it.

The Butterscotch runtime is distributed under the GNU AGPL v3; see
`BUTTERSCOTCH-LICENSE`.
