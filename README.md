# Scampton: The Great

## Play

Open `index.html` from a local web server to play the game.

## Create a standalone HTML file

Run `node scripts/build-singlefile.mjs` to generate `singlefile.html`. You can
open or drag that file into a Chromium-based browser. It embeds the runtime,
WebAssembly engine, styling, license, manifest, and compressed game data, so it
works offline. Game data is verified in browser storage on later visits.

The generated HTML is about 150 MB, larger than GitHub's 100 MB file limit, so
it is tracked with Git LFS. [Download the standalone game](https://github.com/ytsodacan/scampton/raw/refs/heads/master/singlefile.html?download=1).

The embedded Butterscotch runtime is distributed under the GNU AGPL v3; see
`BUTTERSCOTCH-LICENSE`.
