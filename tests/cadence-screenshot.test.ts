import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import test from "node:test";
import { confirmScreenshot, ensurePersonDrafts, listAssets, loadCadence, recordExchange, writeScreenshot } from "../lib/cadence-store";
import { recognizeTweet } from "../lib/ocr";
import { shiftDay } from "../lib/ist";
import { tempDb } from "./helpers";

const GLYPHS: Record<string, string[]> = {
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  "@": ["01110", "10001", "10111", "10101", "10111", "10000", "01111"],
  t: ["00100", "00100", "11111", "00100", "00100", "00101", "00010"],
  e: ["00000", "01110", "10001", "11111", "10000", "10001", "01110"],
  u: ["00000", "10001", "10001", "10001", "10001", "10011", "01101"],
  s: ["00000", "01111", "10000", "01110", "00001", "00001", "11110"],
  r: ["00000", "10110", "11001", "10000", "10000", "10000", "10000"],
  h: ["10000", "10000", "10110", "11001", "10001", "10001", "10001"],
  p: ["00000", "01110", "10001", "10001", "01110", "10000", "10000"],
  x: ["00000", "10001", "01010", "00100", "01010", "10001", "00000"],
  c: ["00000", "01110", "10001", "10000", "10000", "10001", "01110"],
  o: ["00000", "01110", "10001", "10001", "10001", "10001", "01110"],
  m: ["00000", "11011", "10101", "10101", "10101", "10001", "10001"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
};

function testTweetPng(): Buffer {
  const lines = ["TEST", "@testuser", "https://x.com/testuser/status/99"];
  const scale = 8;
  const gap = 2 * scale;
  const glyphW = 5 * scale;
  const glyphH = 7 * scale;
  const width = Math.max(...lines.map((line) => line.length)) * (glyphW + gap) + 40;
  const height = lines.length * (glyphH + gap) + 40;
  const pixels = Buffer.alloc(width * height * 4, 255);
  lines.forEach((line, row) => {
    [...line].forEach((char, col) => {
      const glyph = GLYPHS[char] || GLYPHS[" "];
      glyph.forEach((bits, y) => {
        [...bits].forEach((bit, x) => {
          if (bit !== "1") return;
          for (let dy = 0; dy < scale; dy += 1) {
            for (let dx = 0; dx < scale; dx += 1) {
              const px = 20 + col * (glyphW + gap) + x * scale + dx;
              const py = 20 + row * (glyphH + gap) + y * scale + dy;
              const index = (py * width + px) * 4;
              pixels[index] = 0;
              pixels[index + 1] = 0;
              pixels[index + 2] = 0;
            }
          }
        });
      });
    });
  });
  return encodePng(width, height, pixels);
}

test("screenshot OCR prefills a TEST tweet, then saving starts a day 1 draft", { timeout: 120000 }, async () => {
  const png = testTweetPng();
  const prefill = await recognizeTweet(png);
  assert.match(prefill.ocrText, /TEST/i);
  assert.equal(prefill.name, "");
  const db = tempDb();
  try {
    const file = writeScreenshot(png, new Date("2026-11-15T10:00:00+05:30"));
    const personId = confirmScreenshot(db, {
      handle: prefill.handle || "testuser",
      name: prefill.name,
      postText: prefill.postText,
      postUrl: prefill.postUrl,
      what: "TEST builder",
      interests: "",
      goals: "",
      notes: "",
      screenshotPath: file,
      direction: "them",
    }, new Date("2026-11-15T10:00:00+05:30"));
    assert.equal(loadCadence(db, personId)?.stage, "engaging");
    recordExchange(db, personId, { side: "vb", date: "2026-11-15", link: "https://x.com/vb/status/1" }, new Date("2026-11-15T10:00:00+05:30"));
    ensurePersonDrafts(db, personId);
    const cadence = loadCadence(db, personId);
    assert.equal(cadence?.status, "active");
    assert.equal(cadence?.stage, "dm");
    assert.equal(cadence?.day1Due, shiftDay("2026-11-15", 1));
    assert.equal(cadence?.screenshotPath, file);
    const day1 = listAssets(db, personId).filter((asset) => asset.day === "day1");
    assert.equal(day1.length, 4);
    assert.match(day1[0].body, /TEST builder/);
    assert.match(day1[0].dmText, /Thought it would help/);
    assert.equal(day1[0].writerDraft, "");
    assert.doesNotMatch(day1[0].body, /Interests:/);
  } finally {
    db.close();
  }
});

function encodePng(width: number, height: number, pixels: Buffer): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    pixels.copy(raw, row + 1, y * width * 4, (y + 1) * width * 4);
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return ~c >>> 0;
}
