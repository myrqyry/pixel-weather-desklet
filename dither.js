/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 myrqyry
 */
// Four-level ordered Bayer quantization; the grid stays anchored while
// the underlying low-frequency field moves. No noise textures or shaders.
var BAYER = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5]
];
var MAX_CELLS = 24000;

function threshold(x, y) {
    return (BAYER[y & 3][x & 3] + 0.5) / 16;
}

function level(value, x, y) {
    value = Math.max(0, Math.min(3, value));
    var base = Math.floor(value);
    return base + (value - base > threshold(x, y) ? 1 : 0);
}

function buildRuns(width, height, cell, phase, mode) {
    width = Math.max(1, Math.floor(width));
    height = Math.max(1, Math.floor(height));
    cell = Math.max(2, Math.round(cell));
    cell = Math.max(cell, Math.ceil(Math.sqrt(width * height / MAX_CELLS)));
    while (Math.ceil(width / cell) * Math.ceil(height / cell) > MAX_CELLS)
        cell++;
    var cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
    var groups = [[], [], [], []];
    // Precompute horizontal terms, avoiding trigonometry per pixel.
    var xs = [], zs = [];
    for (var x = 0; x < cols; x++) {
        var u = x / Math.max(1, cols - 1);
        xs.push(Math.sin(u * 6.283 + phase));
        zs.push(Math.cos(u * 9.42 - phase * 2));
    }
    for (var y = 0; y < rows; y++) {
        var v = y / Math.max(1, rows - 1);
        var wave = Math.sin(v * 7.5 - phase);
        var cross = Math.cos(v * 6.283 + phase * 2);
        var runStart = 0, previous = -1;
        for (var x = 0; x <= cols; x++) {
            var current = -1;
            if (x < cols) {
                var value;
                if (mode === "tide")
                    value = 1.35 + 1.12 * Math.sin(v * 10 + phase + xs[x] * 1.2) + 0.36 * zs[x];
                else if (mode === "plasma")
                    value = 1.45 + 0.70 * xs[x] + 0.65 * wave + 0.55 * zs[x] * cross;
                else
                    value = 0.65 + 1.95 * Math.max(0, 1 - Math.abs(v - (0.34 + 0.22 * xs[x] + 0.08 * cross)) * 3.4)
                        + 0.35 * wave;
                current = level(value, x, y);
            }
            if (current !== previous) {
                if (previous >= 0) {
                    var px = runStart * cell, py = y * cell;
                    groups[previous].push([px, py, Math.min(width, x * cell) - px,
                        Math.min(cell, height - py)]);
                }
                runStart = x;
                previous = current;
            }
        }
    }
    return { groups: groups, cells: cols * rows, cell: cell };
}

if (typeof module !== "undefined" && module.exports)
    module.exports = { threshold: threshold, level: level, buildRuns: buildRuns };
