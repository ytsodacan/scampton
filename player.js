const canvas = document.querySelector("#canvas");
const loadingOverlay = document.querySelector("#loading-overlay");
const loadingMessage = document.querySelector("#loading-message");
const loadingProgress = document.querySelector("#loading-progress");
const assetBase = window.GAME_ASSET_BASE ?? ".";

const setStatus = (message) => {
  loadingMessage.textContent = message;
};

async function matchesSha256(bytes, expected) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const actualHash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return actualHash.toLowerCase() === expected.toLowerCase();
}

async function getGameManifest() {
  let manifest = window.EMBEDDED_GAME_MANIFEST;
  if (!manifest) {
    const manifestResponse = await fetch(`${assetBase}/game/manifest.json`, { cache: "no-store" });
    if (!manifestResponse.ok) {
      throw new Error(`Could not load game manifest (${manifestResponse.status}).`);
    }
    manifest = await manifestResponse.json();
  }
  if (
    manifest.filename !== "data.win" ||
    !Number.isSafeInteger(manifest.total_bytes) ||
    manifest.total_bytes <= 0 ||
    !Array.isArray(manifest.parts) ||
    manifest.parts.length === 0
  ) {
    throw new Error("The game manifest is missing required fields.");
  }

  let manifestBytes = 0;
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
    manifestBytes += part.bytes;
    if (!Number.isSafeInteger(manifestBytes)) {
      throw new Error("The game manifest part sizes exceed the supported range.");
    }
  }
  if (manifestBytes !== manifest.total_bytes) {
    throw new Error("The game manifest part sizes do not match its total size.");
  }

  return manifest;
}

async function loadGamePart(part) {
  let bytes;
  if (typeof window.readEmbeddedGamePart === "function") {
    bytes = await window.readEmbeddedGamePart(part.name);
  } else {
    const response = await fetch(`${assetBase}/game/${encodeURIComponent(part.name)}`);
    if (!response.ok) {
      throw new Error(`Could not load ${part.name} (${response.status}).`);
    }
    bytes = await response.arrayBuffer();
  }

  if (bytes.byteLength !== part.bytes) {
    throw new Error(`${part.name} has an unexpected size.`);
  }
  if (!(await matchesSha256(bytes, part.sha256))) {
    throw new Error(`${part.name} failed its SHA-256 check.`);
  }

  return new Uint8Array(bytes);
}

async function fetchGame(fileHandle) {
  const manifest = await getGameManifest();
  loadingProgress.value = 0;
  loadingProgress.max = manifest.total_bytes;
  const existingFile = await fileHandle.getFile();
  if (existingFile.size === manifest.total_bytes) {
    let offset = 0;
    let cachedFileIsValid = true;
    setStatus("Verifying saved game data…");
    for (const [index, part] of manifest.parts.entries()) {
      const bytes = await existingFile.slice(offset, offset + part.bytes).arrayBuffer();
      if (bytes.byteLength !== part.bytes || !(await matchesSha256(bytes, part.sha256))) {
        cachedFileIsValid = false;
        break;
      }
      offset += part.bytes;
      loadingProgress.value = offset;
      setStatus(`Verifying saved game data (${Math.round((offset / manifest.total_bytes) * 100)}%)…`);
    }
    if (cachedFileIsValid) {
      setStatus("Using saved game data.");
      return;
    }
  }

  loadingProgress.value = 0;
  let totalBytes = 0;
  const gameFile = await fileHandle.createWritable();
  const hasEmbeddedParts = typeof window.readEmbeddedGamePart === "function";

  try {
    for (const [index, part] of manifest.parts.entries()) {
      setStatus(`${hasEmbeddedParts ? "Loading" : "Downloading"} part ${index + 1} of ${manifest.parts.length}…`);
      const chunk = await loadGamePart(part);
      await gameFile.write(chunk);
      totalBytes += chunk.byteLength;
      loadingProgress.value = totalBytes;
      setStatus(`${hasEmbeddedParts ? "Loading" : "Downloading"} game data (${Math.round((totalBytes / manifest.total_bytes) * 100)}%)…`);
    }

    if (totalBytes !== manifest.total_bytes) {
      throw new Error("The loaded game parts do not match the manifest size.");
    }
  } catch (error) {
    await gameFile.abort();
    throw error;
  }

  await gameFile.close();
}

async function fetchGameIntoMemory(fileSystem, gamePath) {
  const manifest = await getGameManifest();
  loadingProgress.value = 0;
  loadingProgress.max = manifest.total_bytes;
  fileSystem.mkdirTree(gamePath.slice(0, gamePath.lastIndexOf("/")));
  const stream = fileSystem.open(gamePath, "w");
  let totalBytes = 0;

  try {
    for (const [index, part] of manifest.parts.entries()) {
      setStatus(`Loading embedded part ${index + 1} of ${manifest.parts.length}…`);
      const chunk = await loadGamePart(part);
      const bytesWritten = fileSystem.write(stream, chunk, 0, chunk.byteLength, totalBytes);
      if (bytesWritten !== chunk.byteLength) {
        throw new Error(`Could not write ${part.name} to browser memory.`);
      }
      totalBytes += chunk.byteLength;
      loadingProgress.value = totalBytes;
      setStatus(`Loading embedded game data (${Math.round((totalBytes / manifest.total_bytes) * 100)}%)…`);
    }

    if (totalBytes !== manifest.total_bytes) {
      throw new Error("The loaded game parts do not match the manifest size.");
    }
  } finally {
    fileSystem.close(stream);
  }
}

async function createGameFileHandle() {
  const root = await navigator.storage.getDirectory();
  const games = await root.getDirectoryHandle("games", { create: true });
  const customGame = await games.getDirectoryHandle("custom", { create: true });
  return customGame.getFileHandle("data.win", { create: true });
}

async function supportsOpfs() {
  if (typeof navigator.storage?.getDirectory !== "function") {
    return false;
  }

  try {
    await navigator.storage.getDirectory();
    return true;
  } catch (error) {
    if (location.protocol === "file:" && error instanceof DOMException && error.name === "SecurityError") {
      return false;
    }
    throw error;
  }
}

function installInput(module) {
  const activeSources = new Map();
  const sourceKeys = new Map();
  const joystickKeys = new Set();
  const joystickZone = document.querySelector("#joystick-zone");
  const joystickThumb = document.querySelector(".nipple.front");
  let joystickPointerId = null;
  let joystickRadius = 0;
  const pressKey = (keyCode, source) => {
    let sources = activeSources.get(keyCode);
    if (!sources) {
      sources = new Set();
      activeSources.set(keyCode, sources);
      module._onKeyDown(keyCode);
    }
    if (!sources.has(source)) {
      sources.add(source);
      sourceKeys.set(source, keyCode);
    }
  };
  const releaseSource = (source) => {
    const keyCode = sourceKeys.get(source);
    if (keyCode === undefined) return;
    sourceKeys.delete(source);
    const sources = activeSources.get(keyCode);
    sources.delete(source);
    if (sources.size === 0) {
      activeSources.delete(keyCode);
      module._onKeyUp(keyCode);
    }
  };
  const keyHandler = (event, down) => {
    if (event.repeat && down) return;
    event.preventDefault();
    const source = `keyboard:${event.keyCode}`;
    if (down) pressKey(event.keyCode, source);
    else releaseSource(source);
  };
  const releasePressedKeys = () => {
    for (const keyCode of activeSources.keys()) {
      module._onKeyUp(keyCode);
    }
    activeSources.clear();
    sourceKeys.clear();
    joystickKeys.clear();
    joystickPointerId = null;
    resetJoystick();
  };

  canvas.addEventListener("keydown", (event) => keyHandler(event, true));
  window.addEventListener("keyup", (event) => keyHandler(event, false), true);
  window.addEventListener("blur", releasePressedKeys);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releasePressedKeys();
  });
  document.querySelectorAll("#mobile-controls [data-keycode]").forEach((button) => {
    const keyCode = Number(button.dataset.keycode);
    const texture = button.querySelector("img");
    const buttonSources = new Set();
    const updateButton = () => {
      button.classList.toggle("is-pressed", buttonSources.size > 0);
      texture.src = buttonSources.size > 0 ? button.dataset.textureDown : button.dataset.textureUp;
    };
    const press = (source) => {
      buttonSources.add(source);
      updateButton();
      canvas.focus();
      pressKey(keyCode, source);
    };
    const release = (source) => {
      buttonSources.delete(source);
      updateButton();
      releaseSource(source);
    };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      press(`pointer:${event.pointerId}`);
      button.setPointerCapture(event.pointerId);
    });
    const releaseButton = (event) => {
      event.preventDefault();
      release(`pointer:${event.pointerId}`);
    };
    button.addEventListener("pointerup", releaseButton);
    button.addEventListener("pointercancel", releaseButton);
    button.addEventListener("lostpointercapture", releaseButton);
    button.addEventListener("touchstart", (event) => {
      event.preventDefault();
      for (const touch of event.changedTouches) {
        press(`touch:${touch.identifier}`);
      }
    }, { passive: false });
    const releaseTouches = (event) => {
      event.preventDefault();
      for (const touch of event.changedTouches) {
        release(`touch:${touch.identifier}`);
      }
    };
    button.addEventListener("touchend", releaseTouches, { passive: false });
    button.addEventListener("touchcancel", releaseTouches, { passive: false });
    button.addEventListener("contextmenu", (event) => event.preventDefault());
  });
  const updateJoystick = (event) => {
    const rect = joystickZone.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    const deltaX = event.clientX - rect.left - centerX;
    const deltaY = event.clientY - rect.top - centerY;
    const distance = Math.hypot(deltaX, deltaY);
    const scale = distance > joystickRadius ? joystickRadius / distance : 1;
    joystickThumb.style.left = `${centerX + deltaX * scale}px`;
    joystickThumb.style.top = `${centerY + deltaY * scale}px`;

    const nextKeys = new Set();
    const x = deltaX / joystickRadius;
    const y = deltaY / joystickRadius;
    if (y < -0.3) nextKeys.add(40);
    if (y > 0.3) nextKeys.add(38);
    if (x < -0.3) nextKeys.add(37);
    if (x > 0.3) nextKeys.add(39);
    for (const keyCode of joystickKeys) {
      if (!nextKeys.has(keyCode)) releaseSource(`joystick:${keyCode}`);
    }
    for (const keyCode of nextKeys) {
      if (!joystickKeys.has(keyCode)) pressKey(keyCode, `joystick:${keyCode}`);
    }
    joystickKeys.clear();
    for (const keyCode of nextKeys) joystickKeys.add(keyCode);
  };
  const resetJoystick = () => {
    joystickThumb.style.left = "50%";
    joystickThumb.style.top = "50%";
  };
  const sizeJoystick = () => {
    const rect = joystickZone.getBoundingClientRect();
    const size = Math.max(100, Math.min(rect.width, rect.height) * 0.6);
    joystickRadius = size / 2;
    joystickZone.style.setProperty("--joystick-size", `${size}px`);
    resetJoystick();
  };
  const endJoystick = (pointerId) => {
    if (pointerId !== joystickPointerId) return;
    for (const keyCode of joystickKeys) releaseSource(`joystick:${keyCode}`);
    joystickKeys.clear();
    joystickPointerId = null;
    resetJoystick();
  };
  const endPointerJoystick = (event) => {
    if (event.pointerId !== joystickPointerId) return;
    event.preventDefault();
    endJoystick(event.pointerId);
  };
  const endTouchJoystick = (event) => {
    event.preventDefault();
    for (const touch of event.changedTouches) {
      endJoystick(touch.identifier);
    }
  };
  joystickZone.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    if (joystickPointerId !== null) return;
    joystickPointerId = event.pointerId;
    joystickZone.setPointerCapture(event.pointerId);
    canvas.focus();
    updateJoystick(event);
  });
  joystickZone.addEventListener("pointermove", (event) => {
    if (event.pointerId === joystickPointerId) updateJoystick(event);
  });
  joystickZone.addEventListener("pointerup", endPointerJoystick);
  joystickZone.addEventListener("pointercancel", endPointerJoystick);
  joystickZone.addEventListener("lostpointercapture", endPointerJoystick);
  joystickZone.addEventListener("touchstart", (event) => {
    event.preventDefault();
    if (joystickPointerId !== null) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    joystickPointerId = touch.identifier;
    canvas.focus();
    updateJoystick(touch);
  }, { passive: false });
  joystickZone.addEventListener("touchmove", (event) => {
    event.preventDefault();
    for (const touch of event.changedTouches) {
      if (touch.identifier === joystickPointerId) updateJoystick(touch);
    }
  }, { passive: false });
  joystickZone.addEventListener("touchend", endTouchJoystick, { passive: false });
  joystickZone.addEventListener("touchcancel", endTouchJoystick, { passive: false });
  joystickZone.addEventListener("contextmenu", (event) => event.preventDefault());
  window.addEventListener("resize", sizeJoystick);
  sizeJoystick();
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

if (location.protocol === "https:" && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("./sw.js?v=2", { updateViaCache: "none" })
    .then((registration) => registration.update())
    .catch((error) => {
      console.warn("Could not update the offline app shell:", error);
    });
}

async function startGame() {
  try {
    loadingOverlay.hidden = false;
    loadingProgress.removeAttribute("value");
    setStatus("Starting WebAssembly runtime…");
    const createButterscotch = window.createButterscotch
      ?? (await import("./butterscotch.mjs")).default;
    const module = await createButterscotch({
      canvas,
      locateFile: (path) => path === "butterscotch.wasm" && window.EMBEDDED_WASM_URL
        ? window.EMBEDDED_WASM_URL
        : `${assetBase}/${path}`,
      print: (line) => console.log(line),
      printErr: (line) => console.error(line),
      onAbort: (reason) => setStatus(`Runtime stopped: ${reason}`),
    });

    const gamePath = "/butterscotch/games/custom/data.win";
    if (await supportsOpfs()) {
      const mountResult = await module._mountOpfs();
      if (mountResult !== 0) {
        throw new Error("Could not mount browser storage for game saves.");
      }
      setStatus(window.EMBEDDED_GAME_MANIFEST
        ? "Loading and verifying embedded game data…"
        : "Downloading and verifying game data…");
      await fetchGame(await createGameFileHandle());
    } else {
      await fetchGameIntoMemory(module.FS, gamePath);
    }
    installInput(module);

    setStatus("Starting game… Use touch controls or a keyboard.");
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
