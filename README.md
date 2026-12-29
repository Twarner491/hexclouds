# hexclouds

*How high is that cloud? Ask its hex code.*

Point it at a sunset at [hexclouds.com](https://hexclouds.com).

![A sunset cloud made of hex color codes beside a kilometer scale](docs/images/hexclouds.png)

---

Ever wonder why some clouds are still pink when the ones below them have already gone gray? Because the earth is curved the sun "sets" at different times for different altitudes.

Drop in a photo from just after sunset, or open the camera. hexclouds picks a cloud and uses:

- the time, place and direction, to work out where you're looking and how high the Earth's shadow reaches there
- two weather forecasts, to find the lowest cloud layer along that line
- the hex code, to nudge the answer if the cloud looks like it's still in direct sunlight

The number estimates the height of the underside of the lowest cloud layer. Open it to see the range. When several layers fit, the estimate can be far off. More on [how it works and how far off it is](docs/accuracy.md).

For a scan or a photo missing its metadata, open the sliders beside the photo name. Enter a city or coordinates, the date and the local time. Reset brings back the details saved by the camera. Without a camera direction, you may get only a lower limit for a sunlit cloud.

Click or tap the square to open the palette. Hover over a color to find it in the photo. Click its hex code to copy it and keep the picker on that cloud. Two colors can give the same height.

Photos and city searches stay in your browser. Only a rough position and the hour go out, to look up the weather.

---

## Run it

Needs Node 20 or newer. There is nothing to install and no keys to set up.

```bash
git clone https://github.com/Twarner491/hexclouds.git
cd hexclouds
npm start
```

Open [127.0.0.1:4178](http://127.0.0.1:4178/). `npm test` runs offline.

A phone only allows the camera over HTTPS. With a certificate it trusts:

```bash
HOST=192.168.1.20 CERT=cert.pem KEY=key.pem npm start
```

`npm run standalone` writes the whole thing to a single HTML file, without the weather.

## Deploy it

hexclouds runs on a Cloudflare Worker. Swap the domains in `wrangler.jsonc` for your own, then:

```bash
npm run build
npx wrangler deploy
```

---

The code is [MIT](LICENSE). Some of what it uses has its own license:

- [Open-Meteo](https://open-meteo.com/) - GFS and ECMWF forecasts, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- [Aviation Weather Center](https://aviationweather.gov/data/api/) - airport reports
- [GeoNames](https://download.geonames.org/export/dump/) - city names and coordinates from cities15000, sorted by population, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) and [IGRF-14](https://www.ncei.noaa.gov/products/international-geomagnetic-reference-field) - the Sun and magnetic north
- [Crimson Pro](public/crimson.txt), [JetBrains Mono](public/mono.txt), [Font Awesome](public/icons.txt), [ts-heic](public/heic.txt) and [tz-lookup](public/zones.txt)

The photos in `public/` are not covered by the MIT license.

- [Fork this repository](https://github.com/Twarner491/hexclouds/fork)
- [Watch this repo](https://github.com/Twarner491/hexclouds/subscription)
- [Create issue](https://github.com/Twarner491/hexclouds/issues/new)
