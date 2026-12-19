# Scampton: The Great - WebAssembly Player

This frontend starts the Butterscotch WebAssembly runtime, downloads game data
from `game/data.win.partNNN`, verifies it against `game/manifest.json`, and
stores it in browser OPFS. The title credit is compiled into the game's menu
text renderer, not drawn as an HTML overlay.

## Add the game data

Create a `game/` folder beside `index.html`. Download `manifest.json` and all
numbered part files from the provided patched-data links into that folder.
Keep the filenames unchanged; the manifest lists their order and checksums.

## Run locally

Serve this folder over HTTP, for example with `python3 -m http.server 8000`,
then open `http://localhost:8000/`. Browsers require a secure context for OPFS
and Web Crypto; `localhost` qualifies.

## Hosting

Publish this folder as a static site without changing the `game/` layout.
Publish the game data only where you have permission to distribute it.
