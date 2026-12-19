import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const crcTable = Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc & 1) ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])));
  return Buffer.concat([length, typeBytes, data, checksum]);
}

function makeIcon(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const rect = (x, y, width, height, color) => {
    const left = Math.round(x * size);
    const top = Math.round(y * size);
    const right = Math.round((x + width) * size);
    const bottom = Math.round((y + height) * size);
    for (let py = top; py < bottom; py += 1) {
      for (let px = left; px < right; px += 1) {
        const offset = (py * size + px) * 4;
        pixels.set([...color, 255], offset);
      }
    }
  };
  const background = [43, 17, 28];
  const pink = [232, 92, 168];
  const highlight = [255, 226, 241];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      pixels.set([...background, 255], (y * size + x) * 4);
    }
  }

  rect(0.28, 0.19, 0.44, 0.12, pink);
  rect(0.24, 0.28, 0.15, 0.19, pink);
  rect(0.24, 0.43, 0.52, 0.13, pink);
  rect(0.61, 0.53, 0.15, 0.19, pink);
  rect(0.28, 0.69, 0.44, 0.12, pink);
  rect(0.32, 0.22, 0.34, 0.035, highlight);
  return pixels;
}

function encodePng(size) {
  const pixels = makeIcon(size);
  const scanlines = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    pixels.copy(scanlines, y * (size * 4 + 1), y * size * 4, (y + 1) * size * 4);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(scanlines)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

await mkdir(join(root, "icons"), { recursive: true });
for (const [size, path] of [
  [180, "apple-touch-icon.png"],
  [192, "icons/icon-192.png"],
  [512, "icons/icon-512.png"],
]) {
  await writeFile(join(root, path), encodePng(size));
}
console.log("Generated Apple touch icon and PWA icons.");
