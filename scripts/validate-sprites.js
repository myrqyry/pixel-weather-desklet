#!/usr/bin/env node
/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 myrqyry
 */

const fs = require("fs");
const path = require("path");
const sprites = require(path.join(__dirname, "..", "sprites.js"));

const allowed = new Set(Object.keys(sprites.PALETTE));
let frames = 0;
const staticFrames = new Set();

for (const [name, animation] of Object.entries(sprites.ANIMATIONS)) {
  if (!Number.isFinite(animation.interval) || animation.interval <= 0) throw new Error(name + ": invalid interval");
  const seen = new Set();
  if (!Array.isArray(animation.frames) || animation.frames.length === 0)
    throw new Error(name + ": animation has no frames");

  for (const [frameIndex, frame] of animation.frames.entries()) {
    frames++;
    const key = frame.join("\n");
    if (seen.has(key)) throw new Error(name + ": duplicate frame");
    seen.add(key);
    if (!Array.isArray(frame) || frame.length !== sprites.SIZE)
      throw new Error(name + " frame " + frameIndex + ": expected " + sprites.SIZE + " rows");

    for (const [rowIndex, row] of frame.entries()) {
      if (row.length !== sprites.SIZE)
        throw new Error(name + " frame " + frameIndex + " row " + rowIndex + ": expected " + sprites.SIZE + " columns");

      for (const cell of row) {
        if (!allowed.has(cell))
          throw new Error(name + " frame " + frameIndex + ": unknown palette key " + cell);
      }
    }
  }
  const still = animation.frames[0].join("\n");
  if (staticFrames.has(still)) throw new Error(name + ": duplicate forecast still");
  staticFrames.add(still);
}
// The crescent is a visible, shaped moon rather than a tiny L-shaped glyph.
for (const frame of sprites.ANIMATIONS["clear-night"].frames) {
  const rows = frame.map(row => [...row].filter(c => c === "W" || c === "C").length);
  if (rows.filter(n => n > 0).length < 9 || rows.reduce((a,b)=>a+b,0) < 28)
    throw new Error("night crescent silhouette too small");
}
for (const storm of ["thunderstorm", "thunder-hail"]) {
  if (!sprites.ANIMATIONS[storm].frames[0].join("").includes("Y")) throw new Error(storm + ": missing static lightning");
}

for (const [code, base] of Object.entries(sprites.CODE_MAP)) {
  const day = sprites.animationForCode(Number(code), true);
  const night = sprites.animationForCode(Number(code), false);
  if (!sprites.ANIMATIONS[day] || !sprites.ANIMATIONS[night])
    throw new Error("weather code " + code + " resolves to missing animation " + base);
}

console.log("OK: " + Object.keys(sprites.ANIMATIONS).length + " animations, " + frames + " validated 16x16 frames");

const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "desklet.js"), "utf8");
const schema = JSON.parse(fs.readFileSync(path.join(root, "settings-schema.json"), "utf8"));
const metadata = JSON.parse(fs.readFileSync(path.join(root, "metadata.json"), "utf8"));
const equal = require("node:assert/strict").deepEqual;
equal(src.match(/const UUID = "([^"]+)";/)[1], metadata.uuid);
equal([...src.split("const WEATHER_LABELS = {")[1].split("};")[0].matchAll(/^\s*(\d+):/gm)].map(m=>m[1]).sort(), Object.keys(sprites.CODE_MAP).sort());
equal([...src.split("_bindSettings:")[1].split("_label:")[0].matchAll(/\["([^"]+)",\s*"([^"]+)"\]/g)].map(m=>m[1]).sort(), Object.keys(schema).filter(k=>k!=="layout").sort());
equal(sprites.animationForCode(9999,true),"cloudy");
equal(schema["animation-speed-ms"].default,0);
equal(schema["animation-speed-ms"].min,0);
