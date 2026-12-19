# Scampton: The Great

## Play

Open `index.html` from a local web server to play the game.

## Create a standalone HTML file

Run `node scripts/build-singlefile.mjs` to generate `singlefile.html`. You can
open or drag that file into a Chromium-based browser. It embeds the runtime,
WebAssembly engine, styling, license, manifest, and compressed game data, so it
works offline. On secure origins, game data and saves are stored in browser
storage. When opened directly from a local file, the browser may block that
storage, so game data and saves stay in memory for that tab only.

The generated HTML is about 150 MB and is published as a release asset:
[Download the standalone game](https://github.com/ytsodacan/scampton/releases/download/standalone-html/singlefile.html).
The generated file is ignored by Git; run the build script to recreate it.

The embedded Butterscotch runtime is distributed under the GNU AGPL v3; see
`BUTTERSCOTCH-LICENSE`.
