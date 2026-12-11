/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 myrqyry
 */
var SIZE = 16;

var PALETTE = {
    ".": null,
    "C": "#c9d4f2",
    "D": "#91a5e1",
    "N": "#795ba6",
    "B": "#69b4f5",
    "I": "#aaDCff",
    "W": "#ffebb9",
    "Y": "#ffcd46",
    "O": "#ff705c",
    "P": "#be91eb",
    "K": "#3f345d"
};

function blankGrid() {
    var rows = [];
    for (var y = 0; y < SIZE; y++) {
        var row = [];
        for (var x = 0; x < SIZE; x++)
            row.push(".");
        rows.push(row);
    }
    return rows;
}

function put(g, x, y, c) {
    if (x >= 0 && x < SIZE && y >= 0 && y < SIZE)
        g[y][x] = c;
}

function hline(g, x1, x2, y, c) {
    for (var x = x1; x <= x2; x++)
        put(g, x, y, c);
}

function frame(draw) {
    var g = blankGrid();
    draw(g);
    return g.map(function (row) { return row.join(""); });
}

function cloud(g, ox, oy, dark) {
    ox = ox || 0;
    oy = oy || 0;
    var body = dark ? "N" : "C";
    var shade = dark ? "K" : "D";
    hline(g, 6 + ox, 9 + ox, 4 + oy, body);
    hline(g, 4 + ox, 11 + ox, 5 + oy, body);
    hline(g, 2 + ox, 13 + ox, 6 + oy, body);
    hline(g, 1 + ox, 14 + ox, 7 + oy, body);
    hline(g, 2 + ox, 13 + ox, 8 + oy, body);
    hline(g, 4 + ox, 11 + ox, 9 + oy, shade);
    put(g, 5 + ox, 5 + oy, dark ? "N" : "W");
    put(g, 6 + ox, 4 + oy, dark ? "D" : "W");
    put(g, 7 + ox, 4 + oy, dark ? "D" : "W");
}

function sun(g, ox, oy, phase) {
    ox = ox || 0;
    oy = oy || 0;
    var cx = 8 + ox, cy = 7 + oy;
    for (var y = -2; y <= 2; y++)
        for (var x = -2; x <= 2; x++)
            if (Math.abs(x) + Math.abs(y) <= 3)
                put(g, cx + x, cy + y, "Y");
    var rays = phase % 2 === 0
        ? [[0,-4],[0,4],[-4,0],[4,0],[-3,-3],[3,-3],[-3,3],[3,3]]
        : [[0,-5],[0,5],[-5,0],[5,0],[-4,-3],[4,-3],[-4,3],[4,3]];
    rays.forEach(function (p) { put(g, cx + p[0], cy + p[1], "O"); });
}

function moon(g, phase, ox, oy) {
    ox = ox || 0;
    oy = oy || 0;
    // A larger crescent with a warm lit face and a cool lower rim.
    // Keep the opening transparent so the artwork works on either backdrop.
    var rows = [
        [2,7,10], [3,5,8], [4,4,6], [5,3,5],
        [6,3,5], [7,3,5], [8,4,6], [9,4,8],
        [10,5,11], [11,7,10]
    ];
    rows.forEach(function (row) {
        hline(g, row[1]+ox, row[2]+ox, row[0]+oy, row[0] === 11 ? "C" : "W");
    });
    put(g, 4+ox, 5+oy, "I");
    put(g, 4+ox, 6+oy, "I");
    put(g, 6+ox, 10+oy, "I");
    put(g, (phase % 2 ? 12 : 13)+ox, (phase % 2 ? 3 : 2)+oy, "P");
    put(g, (phase % 2 ? 2 : 12)+ox, (phase % 2 ? 12 : 13)+oy, "I");
}

function rain(g, phase, heavy) {
    var drops = heavy
        ? [[2,10],[5,11],[8,10],[11,11],[14,10],[3,13],[6,12],[9,13],[12,12],[4,14],[7,15],[10,14],[13,15]]
        : [[3,10],[7,11],[11,10],[5,13],[9,12],[13,13],[3,14],[7,15],[11,14]];
    drops.forEach(function (p) {
        var y = 10 + ((p[1] - 10 + phase) % 6);
        put(g, p[0], y, "B");
        if (heavy && y + 1 < 16)
            put(g, p[0] - 1, y + 1, "B");
    });
}

function drizzle(g, phase) {
    [[4,10],[9,12],[13,11],[6,14]].forEach(function (p) {
        put(g, p[0], 10 + ((p[1] - 10 + phase) % 6), "B");
    });
}

function snow(g, phase, heavy) {
    var flakes = heavy
        ? [[2,10],[5,11],[8,10],[11,11],[14,10],[3,13],[7,14],[10,13],[13,14]]
        : [[3,11],[8,10],[13,11],[5,14],[11,14]];
    flakes.forEach(function (p, i) {
        var x = p[0] + ((phase + i) % 3 === 0 ? 1 : 0);
        var y = 10 + ((p[1] - 10 + phase) % 6);
        put(g, x, y, "W");
        if (heavy && y + 1 < 16)
            put(g, x, y + 1, "I");
    });
}

function fog(g, phase) {
    var shift = phase % 2;
    hline(g, 2 + shift, 12 + shift, 6, "D");
    hline(g, 1, 10 + shift, 8, "C");
    hline(g, 4 - shift, 14 - shift, 10, "D");
    hline(g, 2 + shift, 11 + shift, 12, "C");
}

function lightning(g, on) {
    if (!on)
        return;
    [[8,9],[7,10],[8,10],[7,11],[6,12],[7,12],[6,13],[5,14]].forEach(function (p) {
        put(g, p[0], p[1], "Y");
    });
}

function hail(g, phase) {
    [[3,10],[7,12],[11,10],[14,13],[5,14],[9,11],[13,15]].forEach(function (p) {
        put(g, p[0], 10 + ((p[1] - 10 + phase) % 6), "W");
    });
}

function freezeSpark(g, phase) {
    var pts = phase % 2 === 0 ? [[4,12],[10,11],[13,14]] : [[3,14],[8,12],[12,10]];
    pts.forEach(function (p) {
        put(g, p[0], p[1], "I");
        if (p[0] + 1 < 16) put(g, p[0] + 1, p[1], "I");
    });
}

function makeFrames(count, draw) {
    var out = [];
    for (var i = 0; i < count; i++)
        out.push(frame(function (g) { draw(g, i); }));
    return out;
}

var ANIMATIONS = {
    "clear-day": { interval: 360, frames: makeFrames(2, function (g, i) { sun(g, 0, 0, i); }) },
    "clear-night": { interval: 520, frames: makeFrames(2, function (g, i) { moon(g, i); }) },
    "partly-cloudy-day": { interval: 420, frames: makeFrames(2, function (g, i) { sun(g, 3, -2, i); cloud(g, -2, 2, false); }) },
    "partly-cloudy-night": { interval: 520, frames: makeFrames(2, function (g, i) { moon(g, i, 4, -2); cloud(g, -1 + i, 2, false); }) },
    "cloudy": { interval: 620, frames: makeFrames(2, function (g, i) { cloud(g, i % 2, 1, false); }) },
    "fog": { interval: 520, frames: makeFrames(2, function (g, i) { fog(g, i); }) },
    "drizzle": { interval: 260, frames: makeFrames(3, function (g, i) { cloud(g, 0, 0, false); drizzle(g, i); }) },
    "rain": { interval: 180, frames: makeFrames(3, function (g, i) { cloud(g, 0, 0, false); rain(g, i, false); }) },
    "showers": { interval: 150, frames: makeFrames(4, function (g, i) { cloud(g, 0, 0, false); rain(g, i, true); if (i % 2 === 0) hline(g, 5, 10, 15, "I"); }) },
    "freezing-rain": { interval: 200, frames: makeFrames(3, function (g, i) { cloud(g, 0, 0, false); rain(g, i, false); freezeSpark(g, i); }) },
    "snow": { interval: 280, frames: makeFrames(4, function (g, i) { cloud(g, 0, 0, false); snow(g, i, false); }) },
    "snow-showers": { interval: 220, frames: makeFrames(4, function (g, i) { cloud(g, 0, 0, false); snow(g, i, true); }) },
    "thunderstorm": { interval: 180, frames: makeFrames(4, function (g, i) { cloud(g, 0, 0, true); rain(g, i, true); lightning(g, i === 0); }) },
    "thunder-hail": { interval: 200, frames: makeFrames(4, function (g, i) { cloud(g, 0, 0, true); hail(g, i); lightning(g, i === 0); }) }
};

var CODE_MAP = {
    0: "clear",
    1: "clear",
    2: "partly-cloudy",
    3: "cloudy",
    45: "fog",
    48: "fog",
    51: "drizzle",
    53: "drizzle",
    55: "drizzle",
    56: "freezing-rain",
    57: "freezing-rain",
    61: "rain",
    63: "rain",
    65: "rain",
    66: "freezing-rain",
    67: "freezing-rain",
    71: "snow",
    73: "snow",
    75: "snow",
    77: "snow",
    80: "showers",
    81: "showers",
    82: "showers",
    85: "snow-showers",
    86: "snow-showers",
    95: "thunderstorm",
    96: "thunder-hail",
    99: "thunder-hail"
};

function animationForCode(code, isDay) {
    var base = CODE_MAP[code] || "cloudy";
    if (base === "clear")
        return isDay ? "clear-day" : "clear-night";
    if (base === "partly-cloudy")
        return isDay ? "partly-cloudy-day" : "partly-cloudy-night";
    return base;
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        SIZE: SIZE,
        PALETTE: PALETTE,
        ANIMATIONS: ANIMATIONS,
        CODE_MAP: CODE_MAP,
        animationForCode: animationForCode
    };
}
