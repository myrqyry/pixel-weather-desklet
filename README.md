# Pixel Weather

**License:** [GPL-3.0-or-later](LICENSE)

<img src="docs/pixel-weather.png" alt="Pixel Weather dashboard showing a pixel-art clock, crescent moon, dithered background and five-day forecast" width="426">

A pixel-art clock and weather dashboard for the Cinnamon desktop, combining:

- full weekday
- larger `YYYY-MM-DD` date
- configurable fonts through native Cinnamon font choosers
- clock with optional seconds
- Open-Meteo current conditions
- humidity, pressure, wind, and feels-like
- five-day forecast
- a true animated 16×16 pixel-art weather renderer

## Dashboard layout

The weekday and ISO date sit above a split clock/current-weather hero.
Enable **General → Clock & date → Stack hours and minutes** for a
two-line, colon-free clock. Optional seconds and the AM/PM indicator
remain beneath the minutes. At
narrow widths or with larger fonts and sprites, the header and hero stack
rather than shrinking the selected fonts or main art. Four weather-stat
cards form a two-column grid; five equal-width forecast cards have separate
gold highs and cool-blue lows. The current day has a lavender highlight.

The coral, mint, gold, sky blue, cream and lavender palette is inspired
by small hardware pixel displays. All 16×16 weather artwork is generated
locally by the desklet; no image assets or additional runtime are required.

## Animated dither backgrounds

Open **Pixel animation → Bayer-dithered background** to choose Aurora,
Ocean tide, Rose plasma, or Off. Strength (0–100%), cell size (2–10 px)
and motion speed (0–100%) are independent of the weather sprite.
Zero speed keeps the selected pattern static; Off restores the original
gradient. Aurora defaults to 45% strength, 4 px and 30% speed.

The renderer moves a continuous color field through a fixed 4×4 Bayer
matrix, quantizing it into four levels. A separate non-interactive Cairo
canvas sits behind the dashboard and respects its rounded boundary. It
updates at up to eight frames per second, batches same-color rectangles,
caps the logical sample count at 24,000 per frame (increasing the
effective cell size if needed), and stops its animation timer while hidden,
disabled or frozen. The weather request and sprite timers are independent.

Run `node --test scripts/test-dither.js scripts/test-desklet.js` for
matrix, quantization, geometry, animation, timer and lifecycle regressions.
## Pixel renderer

The weather illustration is not an image file or emoji. `sprites.js` generates logical 16×16 frames from a small palette. The main current-condition sprite animates on a `Clutter.Canvas`; forecast cards use the same sprite library but remain static. A frame-time override of 0 uses each condition’s own interval; existing positive overrides are retained. Storm forecast stills include lightning.

Open-Meteo weather codes map separately to:

- clear day / clear night
- partly cloudy day / night
- cloudy
- fog
- drizzle
- rain
- rain showers
- freezing rain
- snow
- snow showers
- thunderstorm
- thunderstorm with hail

## Install

Tested on Cinnamon 6.6.x / GJS 1.80.x (Linux Mint). The desklet uses
the Cinnamon-provided St, Clutter, Cairo, GJS and libsoup APIs. Node.js
is only needed for development tests.

Clone the repository and create a symlink into Cinnamon's desklet folder
from the repository directory:

```sh
git clone https://github.com/myrqyry/pixel-weather-desklet.git
cd pixel-weather-desklet
mkdir -p "$HOME/.local/share/cinnamon/desklets"
ln -s "$(pwd)" "$HOME/.local/share/cinnamon/desklets/pixel-weather@myrqyry"
```

The symlink command intentionally does not replace an existing installation.
Open Cinnamon Settings → Desklets and add **Pixel Weather**, then configure
latitude and longitude on its Weather settings page. No location is
configured by default.

## Weather data and privacy

Forecast data: [Open-Meteo](https://open-meteo.com/), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Pixel Weather
rounds the numerical values, converts pressure for display, and maps
weather codes into original pixel illustrations. See the provider's
[license](https://open-meteo.com/en/license) and
[terms](https://open-meteo.com/en/terms). The unauthenticated API is for
non-commercial use; commercial usage requires appropriate provider access.

The configured coordinates are sent to Open-Meteo over HTTPS to retrieve
weather. They are stored in Cinnamon's local desklet settings and are
not rendered on the dashboard. No analytics, accounts, bundled API keys
or telemetry are included.

## Source licensing

Pixel Weather is free software licensed under the GNU General Public
License, version 3 or (at your option) any later version
(`GPL-3.0-or-later`). See [LICENSE](LICENSE). The weather data license
and Open-Meteo API terms above remain separate from this software license.

## Validation

`node --test scripts/test-desklet.js scripts/test-dither.js` exercises weather payloads, coordinates, stale requests, settings dispatch, fonts, clock, responsive layout, forecast high/low formatting, animation and reload lifecycle with test doubles.

`node scripts/validate-sprites.js`

and:

`node --check desklet.js`
`node --check sprites.js`

The sprite validator checks distinct frames and forecast stills, static lightning, weather-code coverage, settings bindings and metadata UUID. Live Cinnamon reload is a separate runtime check.
