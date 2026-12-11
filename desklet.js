/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 myrqyry
 */
const Desklet = imports.ui.desklet;
const Settings = imports.ui.settings;
const Mainloop = imports.mainloop;
const St = imports.gi.St;
const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Pango = imports.gi.Pango;
const ByteArray = imports.byteArray;
const Cairo = imports.cairo;
const Soup = imports.gi.Soup;

const UUID = "pixel-weather@myrqyry";
const DESKLET_ROOT = imports.ui.deskletManager.deskletMeta[UUID].path;
// Cinnamon's module loader invalidates sibling modules on xlet reload.
// Legacy GJS imports cache globally, so use them only outside that loader.
if (typeof require !== "function" && imports.searchPath.indexOf(DESKLET_ROOT) === -1)
    imports.searchPath.unshift(DESKLET_ROOT);
const Sprites = typeof require === "function" ? require("./sprites.js") : imports.sprites;
const Dither = typeof require === "function" ? require("./dither.js") : imports.dither;

const WEATHER_LABELS = {
    0: "Clear",
    1: "Mostly Clear",
    2: "Partly Cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Rime Fog",
    51: "Light Drizzle",
    53: "Drizzle",
    55: "Dense Drizzle",
    56: "Freezing Drizzle",
    57: "Dense Freezing Drizzle",
    61: "Light Rain",
    63: "Rain",
    65: "Heavy Rain",
    66: "Freezing Rain",
    67: "Heavy Freezing Rain",
    71: "Light Snow",
    73: "Snow",
    75: "Heavy Snow",
    77: "Snow Grains",
    80: "Light Rain Showers",
    81: "Rain Showers",
    82: "Heavy Rain Showers",
    85: "Snow Showers",
    86: "Heavy Snow Showers",
    95: "Thunderstorm",
    96: "Thunderstorm with Hail",
    99: "Heavy Thunderstorm with Hail"
};

function pad2(n) {
    return String(n).padStart(2, "0");
}

function finiteNumber(value) {
    if (typeof value !== "number" && typeof value !== "string")
        return null;
    if (typeof value === "string" && value.trim() === "")
        return null;
    var num = Number(value);
    return Number.isFinite(num) ? num : null;
}

function formatNumber(value, suffix, divisor, decimals) {
    var num = finiteNumber(value);
    if (num === null)
        return "—";
    return (decimals === undefined ? Math.round(num) : (num / divisor).toFixed(decimals)) + suffix;
}

function parseColor(value) {
    if (!value)
        return [1, 1, 1, 1];

    if (value[0] === "#") {
        var hex = value.slice(1);
        if (hex.length === 6) {
            return [
                parseInt(hex.slice(0, 2), 16) / 255,
                parseInt(hex.slice(2, 4), 16) / 255,
                parseInt(hex.slice(4, 6), 16) / 255,
                1
            ];
        }
    }

    var match = value.match(/rgba?\(([^)]+)\)/);
    if (match) {
        var parts = match[1].split(",").map(function (x) { return Number(x.trim()); });
        return [
            parts[0] / 255,
            parts[1] / 255,
            parts[2] / 255,
            parts.length > 3 ? parts[3] : 1
        ];
    }

    return [1, 1, 1, 1];
}

const PARSED_PALETTE = {};
Object.keys(Sprites.PALETTE).forEach(function (key) {
    var value = Sprites.PALETTE[key];
    PARSED_PALETTE[key] = value ? parseColor(value) : null;
});

// Keep the selected main art scale and font sizes; stack instead of squeezing
// when their natural widths no longer fit the side-by-side hero.
function layoutPlan(width, scale, clockWidth, dayWidth, dateWidth) {
    width = Math.max(320, Math.min(640, Number(width) || 390));
    scale = Math.max(4, Math.min(12, Number(scale) || 7));
    var forecastWidth = Math.floor((width - 24) / 5);
    var weatherWidth = Math.max(16 * scale + 22, Math.floor(width * 0.42));
    var clockPaneWidth = width - weatherWidth - 10;
    var split = clockPaneWidth >= clockWidth + 24 && clockPaneWidth >= 130;
    return {
        width: width,
        mainScale: scale,
        headerSplit: dayWidth + dateWidth + 18 <= width,
        split: split,
        weatherWidth: split ? weatherWidth : width,
        clockWidth: split ? clockPaneWidth : width,
        statWidth: Math.floor((width - 8) / 2),
        forecastWidth: forecastWidth,
        forecastScale: Math.max(2, Math.min(4, Math.floor((forecastWidth - 16) / 16)))
    };
}

// A dedicated non-reactive canvas actor sits underneath the content in a
// BinLayout. St.BoxLayout itself does not paint its Clutter content reliably.
function BayerBackground(actor) {
    this.actor = actor;
    this.canvas = new Clutter.Canvas();
    this.mode = "off";
    this.strength = 0;
    this.cell = 4;
    this.speed = 0;
    this.phase = 0;
    this.timeout = null;
    this.width = this.height = 0;
    this.frames = 0;
    this.lastDrawMs = 0;
    this.maxDrawMs = 0;
    this._drawSignal = this.canvas.connect("draw", this._draw.bind(this));
    this._allocationSignal = actor.connect("allocation-changed", this._resize.bind(this));
    this._mappedSignal = actor.connect("notify::mapped", this._syncTimer.bind(this));
}

BayerBackground.prototype = {
    configure: function (mode, strength, cell, speed) {
        mode = ["aurora", "tide", "plasma"].indexOf(mode) >= 0 ? mode : "off";
        strength = Number.isFinite(Number(strength)) ? Math.max(0, Math.min(100, Number(strength))) : 45;
        cell = Math.max(2, Math.min(10, Math.round(Number(cell) || 4)));
        speed = Number.isFinite(Number(speed)) ? Math.max(0, Math.min(100, Number(speed))) : 30;
        if (this.mode === mode && this.strength === strength && this.cell === cell && this.speed === speed)
            return;
        this.mode = mode;
        this.strength = strength;
        this.cell = cell;
        this.speed = speed;
        if (this._enabled()) {
            if (this.actor.get_content() !== this.canvas)
                this.actor.set_content(this.canvas);
            this._resize();
            this.canvas.invalidate();
        } else if (this.actor.get_content() === this.canvas) {
            this.actor.set_content(null);
        }
        this._syncTimer();
    },

    _enabled: function () {
        return this.mode !== "off" && this.strength > 0;
    },

    _resize: function () {
        if (!this.actor || !this._enabled())
            return;
        var scale = global.ui_scale || 1;
        var width = Math.round(this.actor.width * scale);
        var height = Math.round(this.actor.height * scale);
        if (width < 1 || height < 1 || (width === this.width && height === this.height))
            return;
        this.width = width;
        this.height = height;
        this.canvas.set_size(width, height);
        this.canvas.invalidate();
    },

    _syncTimer: function () {
        var active = this.actor && this.actor.mapped && this._enabled() && this.speed > 0;
        if (!active && this.timeout) {
            Mainloop.source_remove(this.timeout);
            this.timeout = null;
        }
        if (!active || this.timeout)
            return;
        var self = this;
        this._lastTick = GLib.get_monotonic_time();
        this.timeout = Mainloop.timeout_add(125, function () {
            var now = GLib.get_monotonic_time();
            var elapsed = Math.max(0, Math.min(0.25, (now - self._lastTick) / 1000000));
            self._lastTick = now;
            self.phase = (self.phase + elapsed * self.speed / 70) % (2 * Math.PI);
            self.canvas.invalidate();
            return true;
        });
    },

    _draw: function (_canvas, cr, width, height) {
        var start = GLib.get_monotonic_time();
        cr.save();
        cr.setOperator(Cairo.Operator.CLEAR);
        cr.paint();
        cr.restore();
        if (!this._enabled())
            return true;
        cr.setOperator(Cairo.Operator.OVER);
        var scale = global.ui_scale || 1;
        // Respect the rounded shell and leave its border intact.
        var inset = scale;
        var r = Math.min(23 * scale, (width - 2 * inset) / 2, (height - 2 * inset) / 2);
        if (r <= 0)
            return true;
        cr.save();
        cr.newPath();
        cr.arc(width - inset - r, inset + r, r, -Math.PI / 2, 0);
        cr.arc(width - inset - r, height - inset - r, r, 0, Math.PI / 2);
        cr.arc(inset + r, height - inset - r, r, Math.PI / 2, Math.PI);
        cr.arc(inset + r, inset + r, r, Math.PI, 3 * Math.PI / 2);
        cr.closePath();
        cr.clip();
        var result = Dither.buildRuns(width, height, this.cell * scale, this.phase, this.mode);
        var palette = this.mode === "tide"
            ? [[0,0,0,0],[0.17,0.32,0.42,0.30],[0.22,0.44,0.56,0.52],[0.27,0.61,0.58,0.70]]
            : this.mode === "plasma"
            ? [[0,0,0,0],[0.32,0.20,0.42,0.30],[0.48,0.26,0.54,0.52],[0.64,0.36,0.52,0.70]]
            : [[0,0,0,0],[0.27,0.25,0.46,0.30],[0.37,0.34,0.62,0.52],[0.36,0.52,0.64,0.70]];
        for (var i = 1; i < result.groups.length; i++) {
            var color = palette[i];
            cr.setSourceRGBA(color[0], color[1], color[2], color[3] * this.strength / 100);
            var runs = result.groups[i];
            for (var j = 0; j < runs.length; j++) {
                var rect = runs[j];
                cr.rectangle(rect[0], rect[1], rect[2], rect[3]);
            }
            cr.fill();
        }
        cr.restore();
        this.frames++;
        this.lastDrawMs = (GLib.get_monotonic_time() - start) / 1000;
        this.maxDrawMs = Math.max(this.maxDrawMs, this.lastDrawMs);
        return true;
    },

    destroy: function () {
        if (!this.actor)
            return;
        if (this.timeout)
            Mainloop.source_remove(this.timeout);
        this.timeout = null;
        this.actor.disconnect(this._allocationSignal);
        this.actor.disconnect(this._mappedSignal);
        if (this.actor.get_content() === this.canvas)
            this.actor.set_content(null);
        this.canvas.disconnect(this._drawSignal);
        this.canvas = null;
        this.actor = null;
    }
};

function PixelSprite(animationName, scale, animate, speedOverride, showGrid) {
    this.animationName = animationName || "cloudy";
    this.scale = Math.max(1, scale || 6);
    this.animate = animate !== false;
    this.speedOverride = Math.max(0, Number(speedOverride) || 0);
    this.showGrid = !!showGrid;
    this.frameIndex = 0;
    this.timeout = null;

    this.actor = new Clutter.Actor();
    this.canvas = new Clutter.Canvas();
    this.actor.set_content(this.canvas);
    this._drawSignalId = this.canvas.connect("draw", this._draw.bind(this));

    this._resize();
    this._restartTimer();
}

PixelSprite.prototype = {
    _animation: function () {
        return Sprites.ANIMATIONS[this.animationName] || Sprites.ANIMATIONS.cloudy;
    },

    _resize: function () {
        var logical = Sprites.SIZE * this.scale;
        this.actor.set_size(logical, logical);
        this.canvas.set_size(
            Math.round(logical * global.ui_scale),
            Math.round(logical * global.ui_scale)
        );
        this.canvas.invalidate();
    },

    _draw: function (_canvas, cr, width, height) {
        cr.save();
        cr.setOperator(Cairo.Operator.CLEAR);
        cr.paint();
        cr.restore();
        cr.setOperator(Cairo.Operator.OVER);

        var animation = this._animation();
        var frames = animation.frames;
        var frame = frames[this.frameIndex % frames.length];
        var cellW = width / Sprites.SIZE;
        var cellH = height / Sprites.SIZE;

        for (var y = 0; y < Sprites.SIZE; y++) {
            var row = frame[y];
            var y0 = Math.floor(y * cellH);
            var y1 = Math.floor((y + 1) * cellH);
            for (var x = 0; x < Sprites.SIZE; x++) {
                var c = PARSED_PALETTE[row[x]];
                if (!c)
                    continue;
                var x0 = Math.floor(x * cellW);
                var x1 = Math.floor((x + 1) * cellW);
                cr.setSourceRGBA(c[0], c[1], c[2], c[3]);
                cr.rectangle(x0, y0, x1 - x0, y1 - y0);
                cr.fill();
            }
        }

        if (this.showGrid) {
            cr.setSourceRGBA(0.82, 0.78, 1.0, 0.10);
            cr.setLineWidth(1);
            for (var i = 0; i <= Sprites.SIZE; i++) {
                var gx = Math.round(i * cellW) + 0.5;
                var gy = Math.round(i * cellH) + 0.5;
                cr.moveTo(gx, 0);
                cr.lineTo(gx, height);
                cr.moveTo(0, gy);
                cr.lineTo(width, gy);
            }
            cr.stroke();
        }

        return true;
    },

    _restartTimer: function () {
        if (this.timeout) {
            Mainloop.source_remove(this.timeout);
            this.timeout = null;
        }

        var animation = this._animation();
        if (!this.animate || animation.frames.length < 2) {
            this.frameIndex = 0;
            this.canvas.invalidate();
            return;
        }

        var interval = this.speedOverride > 0 ? this.speedOverride : animation.interval;
        var self = this;
        this.timeout = Mainloop.timeout_add(interval, function () {
            var current = self._animation();
            self.frameIndex = (self.frameIndex + 1) % current.frames.length;
            self.canvas.invalidate();
            return true;
        });
    },

    setAnimation: function (name) {
        if (!Sprites.ANIMATIONS[name])
            name = "cloudy";
        if (this.animationName === name)
            return;
        this.animationName = name;
        this.frameIndex = 0;
        this.canvas.invalidate();
        this._restartTimer();
    },

    configure: function (scale, animate, speedOverride, showGrid) {
        var newScale = Math.max(1, Number(scale) || this.scale);
        var newAnimate = animate !== false;
        var newSpeed = Math.max(0, Number(speedOverride) || 0);
        var newGrid = !!showGrid;
        var resize = this.scale !== newScale;
        var timerChanged = this.animate !== newAnimate || this.speedOverride !== newSpeed;
        var gridChanged = this.showGrid !== newGrid;
        this.scale = newScale;
        this.animate = newAnimate;
        this.speedOverride = newSpeed;
        this.showGrid = newGrid;
        if (resize)
            this._resize();
        else if (gridChanged)
            this.canvas.invalidate();
        if (timerChanged)
            this._restartTimer();
    },

    destroy: function () {
        if (this.timeout) {
            Mainloop.source_remove(this.timeout);
            this.timeout = null;
        }
        if (this.canvas && this._drawSignalId) {
            this.canvas.disconnect(this._drawSignalId);
            this._drawSignalId = null;
        }
        if (this.actor) {
            this.actor.destroy();
            this.actor = null;
        }
        this.canvas = null;
    }
};

function PixelWeatherDesklet(metadata, deskletId) {
    this._init(metadata, deskletId);
}

PixelWeatherDesklet.prototype = {
    __proto__: Desklet.Desklet.prototype,

    _init: function (metadata, deskletId) {
        Desklet.Desklet.prototype._init.call(this, metadata, deskletId);

        this._clockTimer = null;
        this._weatherTimer = null;
        this._requestSerial = 0;
        this._session = new Soup.Session({ timeout: 15 });
        this._cancellable = null;
        this._debounceTimer = null;
        this._removed = false;
        this._forecastSprites = [];

        this.settings = new Settings.DeskletSettings(this, UUID, deskletId);
        this._bindSettings();

        this._buildUi();
        this._applyAppearance();
        this._updateClock();
        this._startClock();
        this._refreshWeather();
        this._startWeatherTimer();
    },

    _bindSettings: function () {
        var self = this;
        [
            ["use-24h", "use24h"],
            ["show-seconds", "showSeconds"],
            ["stack-minutes", "stackMinutes"],
            ["panel-width", "panelWidth"],
            ["day-font", "dayFont"],
            ["date-font", "dateFont"],
            ["clock-font", "clockFont"],
            ["weather-font", "weatherFont"],
            ["body-font", "bodyFont"],
            ["latitude", "latitude"],
            ["longitude", "longitude"],
            ["weather-refresh-minutes", "weatherRefreshMinutes"],
            ["temperature-unit", "temperatureUnit"],
            ["wind-speed-unit", "windSpeedUnit"],
            ["animate-weather", "animateWeather"],
            ["animation-speed-ms", "animationSpeedMs"],
            ["sprite-scale", "spriteScale"],
            ["show-pixel-grid", "showPixelGrid"],
            ["background-mode", "backgroundMode"],
            ["background-strength", "backgroundStrength"],
            ["background-cell-size", "backgroundCellSize"],
            ["background-speed", "backgroundSpeed"]
        ].forEach(function (pair) {
            self.settings.bindProperty(
                Settings.BindingDirection.IN,
                pair[0],
                pair[1],
                function () { self._onSettingsChanged(pair[0]); }
            );
        });
    },

    _label: function (styleClass) {
        return new St.Label({
            style_class: styleClass,
            x_align: Clutter.ActorAlign.CENTER
        });
    },

    _wrapLabel: function (label) {
        var text = label.clutter_text;
        text.set_line_wrap(true);
        text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
        text.set_ellipsize(Pango.EllipsizeMode.NONE);
        return label;
    },

    _buildUi: function () {
        var center = Clutter.ActorAlign.CENTER;
        var start = Clutter.ActorAlign.START;
        var end = Clutter.ActorAlign.END;
        this.shell = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            style_class: "pixel-weather-dashboard-shell"
        });
        this.backgroundActor = new Clutter.Actor({
            x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.FILL, y_align: Clutter.ActorAlign.FILL,
            reactive: false
        });
        this.root = new St.BoxLayout({ vertical: true, style_class: "pixel-weather-dashboard-content",
            x_expand: true, y_expand: true });
        this.shell.add_child(this.backgroundActor);
        this.shell.add_child(this.root);

        this.header = new St.BoxLayout({ style_class: "pixel-weather-dashboard-header", x_expand: true });
        this.dayLabel = this._label("pixel-weather-dashboard-day");
        this.dateLabel = this._label("pixel-weather-dashboard-date");
        this.dayLabel.x_expand = true;
        this.dayLabel.x_align = start;
        this.dateLabel.x_align = end;
        this.header.add_child(this.dayLabel);
        this.header.add_child(this.dateLabel);

        this.hero = new St.BoxLayout({ style_class: "pixel-weather-dashboard-hero", x_expand: true });
        this.clockPane = new St.BoxLayout({
            vertical: true, style_class: "pixel-weather-dashboard-clock-pane", y_align: Clutter.ActorAlign.FILL
        });
        this.timeRow = new St.BoxLayout({ vertical: true, style_class: "pixel-weather-dashboard-time-row",
            x_align: center, x_expand: true, y_expand: true, y_align: center });
        this.timeLabel = this._label("pixel-weather-dashboard-time");
        this.minutesLabel = this._label("pixel-weather-dashboard-time");
        this.minutesLabel.hide();
        this.secondsLabel = this._label("pixel-weather-dashboard-seconds");
        this.timeRow.add_child(this.timeLabel);
        this.timeRow.add_child(this.minutesLabel);
        this.timeRow.add_child(this.secondsLabel);
        this.clockPane.add_child(this.timeRow);

        this.weatherPane = new St.BoxLayout({ vertical: true,
            style_class: "pixel-weather-dashboard-current", x_align: center, y_align: center });
        this.spriteWrap = new St.BoxLayout({ style_class: "pixel-weather-dashboard-sprite-wrap", x_align: center });
        this.mainSprite = new PixelSprite("cloudy", 7, true, 0, false);
        this.spriteWrap.add_child(this.mainSprite.actor);
        this.summaryLabel = this._wrapLabel(this._label("pixel-weather-dashboard-summary"));
        this.summaryLabel.x_expand = true;
        this.summaryLabel.x_align = Clutter.ActorAlign.FILL;
        this.tempLabel = this._wrapLabel(this._label("pixel-weather-dashboard-temp"));
        this.tempLabel.x_expand = true;
        this.tempLabel.x_align = Clutter.ActorAlign.FILL;
        this.weatherPane.add_child(this.spriteWrap);
        this.weatherPane.add_child(this.tempLabel);
        this.weatherPane.add_child(this.summaryLabel);
        this.hero.add_child(this.clockPane);
        this.hero.add_child(this.weatherPane);

        this.statsRow = new St.BoxLayout({ vertical: true, style_class: "pixel-weather-dashboard-stats", x_expand: true });
        this.statRows = [];
        this.stats = {};
        [
            ["humidity", "HUMIDITY"], ["pressure", "PRESSURE"],
            ["wind", "WIND"], ["feels", "FEELS LIKE"]
        ].forEach(function (item, index) {
            if (index % 2 === 0) {
                var row = new St.BoxLayout({ style_class: "pixel-weather-dashboard-stat-row", x_expand: true });
                this.statRows.push(row);
                this.statsRow.add_child(row);
            }
            var box = new St.BoxLayout({ vertical: true, style_class: "pixel-weather-dashboard-stat pixel-weather-dashboard-stat-" + item[0] });
            var label = this._wrapLabel(this._label("pixel-weather-dashboard-stat-label"));
            label.set_text(item[1]);
            label.x_align = start;
            var value = this._wrapLabel(this._label("pixel-weather-dashboard-stat-value"));
            value.set_text("—");
            value.x_align = start;
            box.add_child(label);
            box.add_child(value);
            this.statRows[this.statRows.length - 1].add_child(box);
            this.stats[item[0]] = { box: box, label: label, value: value };
        }, this);

        this.forecastRow = new St.BoxLayout({ style_class: "pixel-weather-dashboard-forecast", x_expand: true });
        this.forecastCards = [];
        for (var i = 0; i < 5; i++) {
            var card = new St.BoxLayout({ vertical: true, style_class: "pixel-weather-dashboard-forecast-card" });
            var day = this._label("pixel-weather-dashboard-forecast-day");
            var sprite = new PixelSprite("cloudy", 3, false, 0, false);
            var spriteBox = new St.BoxLayout({ x_align: center });
            spriteBox.add_child(sprite.actor);
            var temps = this._label("pixel-weather-dashboard-forecast-temps");
            var low = this._label("pixel-weather-dashboard-forecast-low");
            var desc = this._wrapLabel(this._label("pixel-weather-dashboard-forecast-desc"));
            temps.x_align = Clutter.ActorAlign.FILL;
            desc.x_align = Clutter.ActorAlign.FILL;
            card.add_child(day);
            card.add_child(spriteBox);
            card.add_child(temps);
            card.add_child(low);
            card.add_child(desc);
            this.forecastRow.add_child(card);
            this._forecastSprites.push(sprite);
            this.forecastCards.push({ card: card, day: day, sprite: sprite, temps: temps, low: low, desc: desc });
        }

        this.root.add_child(this.header);
        this.root.add_child(this.hero);
        this.root.add_child(this.statsRow);
        this.root.add_child(this.forecastRow);
        this.background = new BayerBackground(this.backgroundActor);
        this.setContent(this.shell);
    },

    _applyLayout: function () {
        // Layout depends on the selected fonts' real natural widths, not assumed
        // font metrics. Seconds get their own line to avoid expanding the clock.
        if (!this.hero)
            return;
        var natural = function (actor) { return actor.get_preferred_width(-1)[1]; };
        var plan = layoutPlan(this.panelWidth, this.spriteScale,
            Math.max(natural(this.timeLabel), this.minutesLabel.visible ? natural(this.minutesLabel) : 0,
                this.secondsLabel.visible ? natural(this.secondsLabel) : 0),
            natural(this.dayLabel), natural(this.dateLabel));
        this.header.vertical = !plan.headerSplit;
        this.dateLabel.x_align = plan.headerSplit ? Clutter.ActorAlign.END : Clutter.ActorAlign.START;
        this.hero.vertical = !plan.split;
        this.clockPane.set_width(plan.clockWidth);
        this.weatherPane.set_width(plan.weatherWidth);
        Object.keys(this.stats).forEach(function (key) {
            this.stats[key].box.set_width(plan.statWidth);
        }, this);
        this.forecastCards.forEach(function (entry) {
            entry.card.set_width(plan.forecastWidth);
            entry.sprite.configure(plan.forecastScale, false, 0, false);
        });
    },

    _fontCss: function (raw, fallback, ratio) {
        var input = (raw || fallback).trim();
        var desc;
        try {
            desc = Pango.font_description_from_string(input);
        } catch (e) {
            desc = Pango.font_description_from_string(fallback);
        }

        var family = desc.get_family() || "Ubuntu";
        var fallbackDesc = Pango.font_description_from_string(fallback);
        var size = desc.get_size() / Pango.SCALE;
        if (!(size > 0))
            size = fallbackDesc.get_size() / Pango.SCALE;
        size = Math.max(8, Math.round(size * (ratio || 1)));
        var style = desc.get_style() === Pango.Style.ITALIC ? "italic" :
                    desc.get_style() === Pango.Style.OBLIQUE ? "oblique" : "normal";

        return "font-family: '" + family.replace(/'/g, "\\'") + "';" +
               "font-size: " + size + "px;" +
               "font-weight: " + desc.get_weight() + ";" +
               "font-style: " + style + ";";
    },

    _applyAppearance: function () {
        this.root.set_style("width: " + (this.panelWidth || 390) + "px;");
        this.dayLabel.set_style(this._fontCss(this.dayFont, "Ubuntu Bold 30"));
        this.dateLabel.set_style(this._fontCss(this.dateFont, "Ubuntu Medium 28"));
        this.timeLabel.set_style(this._fontCss(this.clockFont, "DejaVu Sans Mono Bold 58"));
        this.minutesLabel.set_style(this._fontCss(this.clockFont, "DejaVu Sans Mono Bold 58"));
        this.secondsLabel.set_style(this._fontCss(this.clockFont, "DejaVu Sans Mono Bold 58", 24 / 58));
        this.summaryLabel.set_style(this._fontCss(this.weatherFont, "Ubuntu Bold 22", 0.86));
        this.tempLabel.set_style(this._fontCss(this.bodyFont, "Ubuntu Regular 13", 25 / 13));

        var bodyCss = this._fontCss(this.bodyFont, "Ubuntu Regular 13");
        Object.keys(this.stats).forEach(function (key) {
            this.stats[key].label.set_style(this._fontCss(this.bodyFont, "Ubuntu Regular 13", 10 / 13));
            this.stats[key].value.set_style(this._fontCss(this.bodyFont, "Ubuntu Regular 13", 16 / 13));
        }, this);

        this.forecastCards.forEach(function (entry) {
            entry.day.set_style(bodyCss + "font-weight: 700;");
            entry.temps.set_style(this._fontCss(this.bodyFont, "Ubuntu Regular 13", 12 / 13));
            entry.low.set_style(this._fontCss(this.bodyFont, "Ubuntu Regular 13", 10 / 13));
            entry.desc.set_style(this._fontCss(this.bodyFont, "Ubuntu Regular 13", 10 / 13));
        }, this);

        if (this.mainSprite) {
            this.mainSprite.configure(
                this.spriteScale || 7,
                !!this.animateWeather,
                this.animationSpeedMs || 0,
                !!this.showPixelGrid
            );
        }
        this._applyLayout();
        this._applyBackground();
    },

    _applyBackground: function () {
        if (this.background)
            this.background.configure(this.backgroundMode, this.backgroundStrength,
                this.backgroundCellSize, this.backgroundSpeed);
    },

    _onSettingsChanged: function (key) {
        if (!this.root || this._removed)
            return;
        if (key.indexOf("background-") === 0) {
            this._applyBackground();
        } else if (["use-24h", "show-seconds", "stack-minutes"].indexOf(key) >= 0) {
            this._updateClock();
        } else if (key === "weather-refresh-minutes") {
            this._startWeatherTimer();
        } else if (["latitude", "longitude"].indexOf(key) >= 0) {
            this._cancelPendingRequest();
            if (this._debounceTimer)
                Mainloop.source_remove(this._debounceTimer);
            var self = this;
            this._debounceTimer = Mainloop.timeout_add(600, function () {
                self._debounceTimer = null;
                self._refreshWeather();
                return false;
            });
        } else if (["temperature-unit", "wind-speed-unit"].indexOf(key) >= 0) {
            this._refreshWeather();
        } else {
            this._applyAppearance();
        }
    },

    _startClock: function () {
        if (this._clockTimer) {
            Mainloop.source_remove(this._clockTimer);
            this._clockTimer = null;
        }
        var self = this;
        this._clockTimer = Mainloop.timeout_add_seconds(1, function () {
            self._updateClock();
            return true;
        });
    },

    _updateClock: function (now) {
        now = now || new Date();
        var day = now.toLocaleDateString(undefined, { weekday: "long" });
        var date = now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());
        this.dayLabel.set_text(day);
        this.dateLabel.set_text(date);

        var hour = now.getHours();
        var suffix = "";
        if (!this.use24h) {
            suffix = hour >= 12 ? " PM" : " AM";
            hour = hour % 12;
            if (hour === 0)
                hour = 12;
        }

        var stacked = !!this.stackMinutes;
        var minutes = pad2(now.getMinutes());
        var clock = stacked ? pad2(hour) : pad2(hour) + ":" + minutes + (this.showSeconds ? "" : suffix);
        var secondary = this.showSeconds ? pad2(now.getSeconds()) + suffix : (stacked ? suffix.trim() : "");
        this.timeLabel.set_text(clock);
        this.minutesLabel.set_text(stacked ? minutes : "");
        this.minutesLabel.visible = stacked;
        this.secondsLabel.set_text(secondary);
        this.secondsLabel.visible = secondary !== "";
        var layoutKey = [day, date, clock, minutes, stacked, !!this.showSeconds, suffix].join("|");
        if (this._clockLayoutKey !== layoutKey) {
            this._clockLayoutKey = layoutKey;
            this._applyLayout();
        }
    },

    _startWeatherTimer: function () {
        if (this._weatherTimer) {
            Mainloop.source_remove(this._weatherTimer);
            this._weatherTimer = null;
        }

        var minutes = Math.max(5, Number(this.weatherRefreshMinutes) || 10);
        var self = this;
        this._weatherTimer = Mainloop.timeout_add_seconds(minutes * 60, function () {
            self._refreshWeather();
            return true;
        });
    },

    _clearForecastCard: function (card) {
        card.day.set_text("");
        card.temps.set_text("");
        card.low.set_text("");
        card.desc.set_text("");
        card.sprite.setAnimation("cloudy");
        card.card.set_style_class_name("pixel-weather-dashboard-forecast-card");
    },

    _setWeatherMessage: function (summary, secondary) {
        this.mainSprite.setAnimation("cloudy");
        this.summaryLabel.set_text(summary);
        this.tempLabel.set_text(secondary || "");
        ["humidity", "pressure", "wind", "feels"].forEach(function (key) {
            this.stats[key].value.set_text("—");
        }, this);
        this.forecastCards.forEach(this._clearForecastCard, this);
    },

    _cancelPendingRequest: function () {
        this._requestSerial++;
        if (this._cancellable) {
            var previous = this._cancellable;
            this._cancellable = null;
            previous.cancel();
        }
    },

    _refreshWeather: function () {
        if (this._removed || !this._session)
            return;
        if (this._debounceTimer) {
            Mainloop.source_remove(this._debounceTimer);
            this._debounceTimer = null;
        }
        this._cancelPendingRequest();
        var lat = finiteNumber(this.latitude);
        var lon = finiteNumber(this.longitude);
        if (lat === null || lon === null) {
            this._setWeatherMessage("Set weather coordinates", "Desklet settings → Weather");
            return;
        }
        if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
            this._setWeatherMessage("Invalid coordinates", "Latitude -90..90, longitude -180..180");
            return;
        }

        var tempUnit = this.temperatureUnit || "fahrenheit";
        var windUnit = this.windSpeedUnit || "mph";
        var current = [
            "temperature_2m",
            "apparent_temperature",
            "relative_humidity_2m",
            "pressure_msl",
            "wind_speed_10m",
            "wind_direction_10m",
            "weather_code",
            "is_day"
        ].join(",");
        var daily = [
            "weather_code",
            "temperature_2m_max",
            "temperature_2m_min"
        ].join(",");

        var url = "https://api.open-meteo.com/v1/forecast" +
            "?latitude=" + encodeURIComponent(lat) +
            "&longitude=" + encodeURIComponent(lon) +
            "&current=" + current +
            "&daily=" + daily +
            "&forecast_days=5" +
            "&temperature_unit=" + encodeURIComponent(tempUnit) +
            "&wind_speed_unit=" + encodeURIComponent(windUnit) +
            "&timezone=auto";

        var message = Soup.Message.new("GET", url);
        var serial = this._requestSerial;
        var cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        var self = this;

        this._session.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            function (session, result) {
                // Always finish the async operation, even when its UI generation is stale.
                try {
                    var bytes = session.send_and_read_finish(result);
                    if (serial !== self._requestSerial || self._removed)
                        return;
                    var status = message.get_status();
                    if (status < 200 || status >= 300)
                        throw new Error("Open-Meteo returned HTTP " + status);
                    self._applyWeather(JSON.parse(ByteArray.toString(bytes.get_data())));
                } catch (e) {
                    if (serial !== self._requestSerial || self._removed)
                        return;
                    global.logError("Pixel Weather: " + e);
                    self._setWeatherMessage("Weather unavailable", "Open-Meteo request failed");
                } finally {
                    if (self._cancellable === cancellable)
                        self._cancellable = null;
                }
            }
        );
    },

    _temperatureSuffix: function () {
        return this.temperatureUnit === "celsius" ? "°C" : "°F";
    },

    _windSuffix: function () {
        if (this.windSpeedUnit === "kmh")
            return "km/h";
        if (this.windSpeedUnit === "ms")
            return "m/s";
        return "mph";
    },

    _windDirection: function (degrees) {
        var deg = finiteNumber(degrees);
        if (deg === null)
            return "—";
        var dirs = ["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"];
        return dirs[((Math.round(deg / 22.5) % 16) + 16) % 16];
    },

    _applyWeather: function (data) {
        if (!data || !data.current || !data.daily ||
            !["time", "weather_code", "temperature_2m_max", "temperature_2m_min"].every(function (key) {
                return Array.isArray(data.daily[key]);
            }))
            throw new Error("Incomplete weather payload");

        var current = data.current;
        var code = finiteNumber(current.weather_code);
        var isDay = finiteNumber(current.is_day) === 1;
        this.mainSprite.setAnimation(Sprites.animationForCode(code === null ? -1 : code, isDay));
        var tempSuffix = this._temperatureSuffix();
        this.summaryLabel.set_text(WEATHER_LABELS[code] || "Weather");
        this.tempLabel.set_text(formatNumber(current.temperature_2m, tempSuffix));
        this.stats.humidity.value.set_text(formatNumber(current.relative_humidity_2m, "%"));
        this.stats.pressure.value.set_text(formatNumber(current.pressure_msl, " kPa", 10, 1));
        var wind = finiteNumber(current.wind_speed_10m);
        this.stats.wind.value.set_text(wind === null ? "—" :
            this._windDirection(current.wind_direction_10m) + " " + Math.round(wind) + " " + this._windSuffix());
        this.stats.feels.value.set_text(formatNumber(current.apparent_temperature, tempSuffix));

        var now = new Date();
        for (var i = 0; i < this.forecastCards.length; i++) {
            var card = this.forecastCards[i];
            var iso = data.daily.time && data.daily.time[i];

            var dt = new Date(typeof iso === "string" ? iso + "T12:00:00" : NaN);
            if (!iso || !Number.isFinite(dt.getTime())) {
                this._clearForecastCard(card);
                continue;
            }

            var forecastCode = finiteNumber(data.daily.weather_code[i]);
            var forecastAnimation = Sprites.animationForCode(forecastCode, true);
            card.day.set_text(dt.toLocaleDateString(undefined, { weekday: "short" }));
            card.sprite.setAnimation(forecastAnimation);
            card.temps.set_text(formatNumber(data.daily.temperature_2m_max[i], "°"));
            card.low.set_text(formatNumber(data.daily.temperature_2m_min[i], "°"));
            card.desc.set_text((WEATHER_LABELS[forecastCode] || "Weather")
                .replace("Heavy ", "")
                .replace("Light ", ""));

            var isToday =
                dt.getFullYear() === now.getFullYear() &&
                dt.getMonth() === now.getMonth() &&
                dt.getDate() === now.getDate();

            card.card.set_style_class_name(
                isToday
                    ? "pixel-weather-dashboard-forecast-card pixel-weather-dashboard-forecast-card-current"
                    : "pixel-weather-dashboard-forecast-card"
            );
        }
    },

    // Cinnamon reload replaces the instance before its fade-out removal
    // callback. Finalize the old bindings synchronously, once.
    on_desklet_reloaded: function () {
        this.on_desklet_removed();
    },

    on_desklet_removed: function () {
        if (this._removed)
            return;
        this._removed = true;
        this._cancelPendingRequest();
        if (this._debounceTimer) {
            Mainloop.source_remove(this._debounceTimer);
            this._debounceTimer = null;
        }
        if (this._session) {
            this._session.abort();
            this._session = null;
        }
        if (this.settings && this.settings.finalize)
            this.settings.finalize();

        if (this._clockTimer) {
            Mainloop.source_remove(this._clockTimer);
            this._clockTimer = null;
        }
        if (this._weatherTimer) {
            Mainloop.source_remove(this._weatherTimer);
            this._weatherTimer = null;
        }

        if (this.background)
            this.background.destroy();

        if (this.mainSprite)
            this.mainSprite.destroy();

        this._forecastSprites.forEach(function (sprite) {
            sprite.destroy();
        });
        this._forecastSprites = [];
    }
};

function main(metadata, deskletId) {
    return new PixelWeatherDesklet(metadata, deskletId);
}
