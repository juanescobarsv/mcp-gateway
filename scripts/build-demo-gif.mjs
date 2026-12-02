// Builds docs/demo.gif from the committed screenshots in docs/screenshots (dark theme).
// Pure JavaScript (gifenc + pngjs, pinned devDependencies): no browser, ffmpeg or system installs.
// Usage: pnpm demo:gif
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import gifenc from "gifenc";
import { PNG } from "pngjs";

const { GIFEncoder, applyPalette, quantize } = gifenc;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WIDTH = 800;
// Hold times in milliseconds. They add up to 9 s.
const frames = [
  ["login-dark", 1000],
  ["calls-dark", 1800],
  ["approvals-dark", 1800],
  ["redaction-quarantined-dark", 1800],
  ["audit-dark", 1600],
  ["policies-dark", 1000],
];

function scale(file) {
  const src = PNG.sync.read(readFileSync(join(root, "docs/screenshots", `${file}.png`)));
  // Screenshots differ in height, so every frame is the top 16:9 region of the page.
  const srcHeight = Math.min(src.height, Math.round(src.width * 0.5625));
  const height = Math.round((srcHeight * WIDTH) / src.width);
  const out = new Uint8Array(WIDTH * height * 4);
  const sx = src.width / WIDTH;
  const sy = srcHeight / height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < WIDTH; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = Math.floor(y * sy); yy < Math.min(srcHeight, Math.ceil((y + 1) * sy)); yy++) {
        for (let xx = Math.floor(x * sx); xx < Math.min(src.width, Math.ceil((x + 1) * sx)); xx++) {
          const i = (yy * src.width + xx) * 4;
          r += src.data[i];
          g += src.data[i + 1];
          b += src.data[i + 2];
          n++;
        }
      }
      const o = (y * WIDTH + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: WIDTH, height };
}

const gif = GIFEncoder();
let height = 0;
for (const [file, delay] of frames) {
  const frame = scale(file);
  if (height === 0) height = frame.height;
  if (frame.height !== height) throw new Error(`${file}.png is shorter than 16:9`);
  const palette = quantize(frame.data, 256);
  gif.writeFrame(applyPalette(frame.data, palette), frame.width, frame.height, { palette, delay });
}
gif.finish();
const bytes = Buffer.from(gif.bytes());
const seconds = frames.reduce((s, f) => s + f[1], 0) / 1000;
writeFileSync(join(root, "docs/demo.gif"), bytes);
console.log(
  `docs/demo.gif: ${(bytes.length / 1024).toFixed(0)} KB, ${seconds.toFixed(1)} s, ${frames.length} frames`,
);
if (bytes.length > 3 * 1024 * 1024 || seconds > 10)
  throw new Error("demo.gif exceeds 3 MB or 10 s");
