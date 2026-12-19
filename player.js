const canvas = document.querySelector("#canvas");
const loadingOverlay = document.querySelector("#loading-overlay");
const loadingMessage = document.querySelector("#loading-message");
const loadingProgress = document.querySelector("#loading-progress");

const setStatus = (message) => {
  loadingMessage.textContent = message;
};

async function fetchGame(fileHandle) {
  const manifestResponse = await fetch("./game/manifest.json", { cache: "no-store" });
  if (!manifestResponse.ok) {
    throw new Error(`Could not load game manifest (${manifestResponse.status}).`);
  }

  const manifest = await manifestResponse.json();
  if (
    manifest.filename !== "data.win" ||
    !Number.isSafeInteger(manifest.total_bytes) ||
    manifest.total_bytes <= 0 ||
    !Array.isArray(manifest.parts) ||
    manifest.parts.length === 0
  ) {
    throw new Error("The game manifest is missing required fields.");
  }

  loadingProgress.value = 0;
  loadingProgress.max = manifest.total_bytes;
  let totalBytes = 0;
  const gameFile = await fileHandle.createWritable();

  try {
    for (const [index, part] of manifest.parts.entries()) {
      if (
        typeof part.name !== "string" ||
        !/^data\.win\.part\d{3,}$/.test(part.name) ||
        !Number.isSafeInteger(part.bytes) ||
        part.bytes <= 0 ||
        typeof part.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(part.sha256)
      ) {
        throw new Error(`Invalid part entry at position ${index}.`);
      }

      setStatus(`Downloading part ${index + 1} of ${manifest.parts.length}…`);
      const response = await fetch(`./game/${encodeURIComponent(part.name)}`);
      if (!response.ok) {
        throw new Error(`Could not load ${part.name} (${response.status}).`);
      }

      const bytes = await response.arrayBuffer();
      if (bytes.byteLength !== part.bytes) {
        throw new Error(`${part.name} has an unexpected size.`);
      }
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actualHash = [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
      if (actualHash.toLowerCase() !== part.sha256.toLowerCase()) {
        throw new Error(`${part.name} failed its SHA-256 check.`);
      }

      const chunk = new Uint8Array(bytes);
      await gameFile.write(chunk);
      totalBytes += chunk.byteLength;
      loadingProgress.value = totalBytes;
      setStatus(`Downloading game data (${Math.round((totalBytes / manifest.total_bytes) * 100)}%)…`);
    }

    if (totalBytes !== manifest.total_bytes) {
      throw new Error("The downloaded parts do not match the manifest size.");
    }
  } catch (error) {
    await gameFile.abort();
    throw error;
  }

  await gameFile.close();
}

async function createGameFileHandle() {
  const root = await navigator.storage.getDirectory();
  const games = await root.getDirectoryHandle("games", { create: true });
  const customGame = await games.getDirectoryHandle("custom", { create: true });
  return customGame.getFileHandle("data.win", { create: true });
}

function installInput(module) {
  const pressedKeys = new Set();
  const keyHandler = (event, down) => {
    if (event.repeat && down) return;
    event.preventDefault();
    if (down) {
      pressedKeys.add(event.keyCode);
      module._onKeyDown(event.keyCode);
    } else if (pressedKeys.delete(event.keyCode)) {
      module._onKeyUp(event.keyCode);
    }
  };
  const releasePressedKeys = () => {
    for (const keyCode of pressedKeys) {
      module._onKeyUp(keyCode);
    }
    pressedKeys.clear();
  };

  canvas.addEventListener("keydown", (event) => keyHandler(event, true));
  window.addEventListener("keyup", (event) => keyHandler(event, false), true);
  window.addEventListener("blur", releasePressedKeys);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releasePressedKeys();
  });
  canvas.addEventListener("pointerdown", (event) => {
    canvas.focus();
    canvas.setPointerCapture(event.pointerId);
    module._onMouseDown(event.button);
  });
  canvas.addEventListener("pointerup", (event) => module._onMouseUp(event.button));
  canvas.addEventListener("pointermove", (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    module._onMouseMove(x, y);
  });
}

async function startGame() {
  try {
    loadingOverlay.hidden = false;
    loadingProgress.removeAttribute("value");
    setStatus("Starting WebAssembly runtime…");
    const { default: createButterscotch } = await import("./butterscotch.mjs");
    const module = await createButterscotch({
      canvas,
      print: (line) => console.log(line),
      printErr: (line) => console.error(line),
      onAbort: (reason) => setStatus(`Runtime stopped: ${reason}`),
    });

    const mountResult = await module._mountOpfs();
    if (mountResult !== 0) {
      throw new Error("Could not mount browser storage for game saves.");
    }

    setStatus("Downloading and verifying game data…");
    const gamePath = "/butterscotch/games/custom/data.win";
    await fetchGame(await createGameFileHandle());
    installInput(module);

    setStatus("Starting game… Click the game screen to focus keyboard controls.");
    const runnerArgs = ["--speed", "1.0", gamePath];
    const argumentPointers = runnerArgs.map((argument) => module.stringToNewUTF8(argument));
    const argvPointer = module._malloc(argumentPointers.length * 4);
    argumentPointers.forEach((pointer, index) => {
      module.setValue(argvPointer + index * 4, pointer, "i32");
    });

    const runnerPromise = module._startRunner(argumentPointers.length, argvPointer);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    loadingOverlay.hidden = true;
    canvas.focus();
    try {
      await runnerPromise;
    } finally {
      module._free(argvPointer);
      argumentPointers.forEach((pointer) => module._free(pointer));
    }
  } catch (error) {
    console.error(error);
    loadingOverlay.hidden = false;
    setStatus(`Could not start the game: ${error instanceof Error ? error.message : String(error)}`);
  }
}

void startGame();
