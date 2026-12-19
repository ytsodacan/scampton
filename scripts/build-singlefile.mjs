import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { finished } from "node:stream/promises";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFile(join(root, path));
const [runtimeBuffer, playerBuffer, stylesBuffer, licenseBuffer, manifestBuffer, wasmBuffer] =
  await Promise.all([
    read("butterscotch.mjs"),
    read("player.js"),
    read("style.css"),
    read("BUTTERSCOTCH-LICENSE"),
    read("game/manifest.json"),
    read("butterscotch.wasm"),
  ]);
const runtime = runtimeBuffer.toString("utf8").trimEnd();
const player = playerBuffer.toString("utf8");
const styles = stylesBuffer.toString("utf8");
const license = licenseBuffer.toString("utf8");
const manifest = JSON.parse(manifestBuffer.toString("utf8"));
const runtimeExport = "export default Module;";
const websiteRuntimeImport = `const createButterscotch = window.createButterscotch
      ?? (await import("./butterscotch.mjs")).default;`;

if (!runtime.endsWith(runtimeExport)) {
  throw new Error("Could not find the expected Butterscotch runtime export.");
}
if (!player.includes(websiteRuntimeImport)) {
  throw new Error("Could not find the expected Butterscotch player import.");
}
if (
  manifest.filename !== "data.win" ||
  !Number.isSafeInteger(manifest.total_bytes) ||
  !Array.isArray(manifest.parts) ||
  manifest.parts.length === 0
) {
  throw new Error("The game manifest is missing required fields.");
}

const escapeHtml = (text) => text
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;");
const wasmBase64 = wasmBuffer.toString("base64");
const inlineSetup = `globalThis.EMBEDDED_GAME_MANIFEST = ${JSON.stringify(manifest)};
const decodeEmbeddedBase64 = (text) => {
  const binary = atob(text.replace(/\\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};
globalThis.EMBEDDED_WASM_URL = URL.createObjectURL(
  new Blob([decodeEmbeddedBase64(document.getElementById("embedded-wasm").textContent)], {
    type: "application/wasm",
  }),
);
globalThis.readEmbeddedGamePart = async (name) => {
  const element = document.getElementById(\`embedded-\${name}\`);
  if (!element) {
    throw new Error(\`Embedded game part \${name} is missing.\`);
  }
  const compressedBytes = decodeEmbeddedBase64(element.textContent);
  const decompressed = new Blob([compressedBytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Response(decompressed).arrayBuffer();
};`;
const inlineScript = [
  inlineSetup,
  runtime.slice(0, -runtimeExport.length),
  "globalThis.createButterscotch = Module;",
  player.replace(websiteRuntimeImport, "const createButterscotch = window.createButterscotch;"),
].join("\n");
if (/<\/script/i.test(inlineScript)) {
  throw new Error("Inline JavaScript contains a closing script tag.");
}

const output = createWriteStream(join(root, "singlefile.html"));
const write = async (text) => {
  if (!output.write(text)) {
    await once(output, "drain");
  }
};
const writeBase64 = async (value) => {
  const lineLength = 64 * 1024;
  for (let offset = 0; offset < value.length; offset += lineLength) {
    await write(`${value.slice(offset, offset + lineLength)}\n`);
  }
};

try {
  await write(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#111827">
    <title>Scampton: The Great</title>
    <style>
${styles}
      .license {
        position: fixed;
        z-index: 3;
        right: 0.5rem;
        bottom: 0.5rem;
        max-width: min(32rem, 90vw);
        color: #fff;
        font: 12px system-ui, sans-serif;
      }
      .license details {
        background: #111e;
        padding: 0.5rem;
      }
      .license pre {
        max-height: 60vh;
        overflow: auto;
        white-space: pre-wrap;
      }
      #storage-note {
        position: fixed;
        z-index: 1;
        right: 0.5rem;
        bottom: 0.5rem;
        margin: 0;
        padding: 0.4rem 0.6rem;
        background: #111e;
        color: #fff;
        font: 12px system-ui, sans-serif;
      }
      #storage-note[hidden] {
        display: none;
      }
    </style>
  </head>
  <body>
    <canvas id="canvas" width="640" height="480" tabindex="0" aria-label="Game"></canvas>
    <section id="loading-overlay" role="status" aria-live="polite">
      <div class="loading-box">
        <p id="loading-message">Loading game…</p>
        <progress id="loading-progress"></progress>
      </div>
    </section>
    <p id="storage-note" hidden>Local-file mode: game data and saves last only for this tab.</p>
    <details class="license">
      <summary>Butterscotch runtime license</summary>
      <pre>${escapeHtml(license)}</pre>
    </details>
    <script type="application/octet-stream" id="embedded-wasm">
`);
  await writeBase64(wasmBase64);
  await write(`</script>
    <script type="module">
${inlineScript}
    </script>
`);

  let totalBytes = 0;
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

    const bytes = await read(`game/${part.name}`);
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== part.bytes || digest.toLowerCase() !== part.sha256.toLowerCase()) {
      throw new Error(`${part.name} does not match the game manifest.`);
    }

    totalBytes += bytes.byteLength;
    const compressedBase64 = gzipSync(bytes, { level: 9 }).toString("base64");
    await write(`    <script type="application/octet-stream" id="embedded-${part.name}">
`);
    await writeBase64(compressedBase64);
    await write(`    </script>
`);
    console.log(`Embedded ${part.name} (${index + 1}/${manifest.parts.length}).`);
  }
  if (totalBytes !== manifest.total_bytes) {
    throw new Error("The embedded parts do not match the manifest size.");
  }

  await write(`  </body>
</html>
`);
  output.end();
  await finished(output);
  console.log("Created fully embedded singlefile.html");
} catch (error) {
  output.destroy();
  throw error;
}
