# How it works, and how well

hexclouds estimates the height of the underside of a cloud, the part you see from the ground.

1. The time, place and camera direction give the line of sight and the Sun's position. After sunset the Earth casts a shadow upward, and anything in direct sunlight has to be above it.
2. Two forecasts are read along that line of sight: cloud cover from GFS and humidity from ECMWF. A small model, fitted to weather balloons, climbs from the ground and gives every height a chance of being the bottom of the lowest cloud layer. This does most of the work.
3. The patch is compared with a ring of sky around it. A cloud in direct sunlight is redder and brighter than the sky behind it, so contrast shifts the chances up or down around the shadow's edge. White balance mostly cancels, because the sky went through the same camera.

Open the height to see the range. Estimates are rounded to 100m. This is the display resolution, and errors can be much larger.

So a color alone never gives a height. The same hex can come from clouds kilometers apart. Two clouds in the same photo usually get the same answer, because the forecast can't tell them apart.

## What the readings mean

| Reading | When you see it | How often the range contains the cloud base in balloon tests |
| --- | --- | --- |
| **≈ 6,100m**, median of the full forecast after accounting for color | The shortest 80% range fits within 4 km | about 3 times in 4 |
| **≈ 6,100m**, median within the likeliest band | The 80% range is wider, but half of the probability fits within 2.5 km | about half the time |
| **Height unclear** | Neither does, the forecast has almost no cloud, or a sunlit patch only matches cloud in shadow | |
| **Above 3,100m** | The direction or the weather is missing. Only the shadow counts, and only if the patch is in direct sunlight | |

Each swatch keeps the location of a real patch in the photo. The palette favors different colors and, when possible, different estimated heights. The ranges often overlap. Five colors do not imply five distinct cloud layers.

## Checked against weather balloons

The model was fitted to 388 balloon launches at 21 US stations, then checked on 343 launches at 20 other stations. Cloud layers come from the balloon's humidity. Each launch is used for up to three views, looking 30° up toward the Sun when it is 2, 3 and 4° down, which gives 1,029 views. Color plays no part here.

| | Share of views | Typical width (median) | Holds the underside |
| --- | --- | --- | --- |
| A height with a range | 68% | 1.8 km | 79% |
| Most likely stretch | 18% | 1.6 km | 56% |
| No height | 15% | | |

For the first group, the full median was typically 420 m off. That result does not apply to the estimate within the narrower 50% band. The method this replaced only answered 35% of the same views, with a range 6 km wide.

It is not equally good everywhere. The range held 58% of the time in winter and 86% in autumn, and one station (Reno) managed 33%. With forecasts 12 hours old it held 73%.

**The big catch is which cloud you point at.** The table counts the lowest layer. If you point past it at a higher one, the answer is too low. When any of the balloon's layers could be the one in the photo, the range held 60%.

## Checked against simulated photos

There is no set of sunset photos with measured cloud heights, so the color step was built on simulated ones: real balloon profiles, a sky model, and random haze, white balance, exposure and saturation. In the simulation, patches that look sunlit get a range that holds 86% of the time, or 75% if one in three people points past the lowest layer. No real photo confirms that yet.

White balance was also shifted on the example photo, from 4000 K to 9000 K. At most 2% of the readings changed.

## One real photo

The [example](https://hexclouds.com/?example) looks out over the Pacific from Lands End in San Francisco. It reads ≈ 6,100m within a likely band of 5,600 - 6,700m. San Francisco airport, 23 km away and off to the side, reported broken cloud at 5.5 and 6.1 km within the hour. A weather satellite saw cloud tops from 9.3 to 10.9 km along the view, but tops say little about the underside. If the cloud in the photo belongs to that higher layer, the reading is wrong. It is one case, not proof.

## What can still go wrong

- Nobody has measured a cloud from the ground at the same moment as a photo. That test is still open.
- All the balloons are from the US, and each station covers about a month. The tropics and other continents are untested.
- Balloons also feed the forecasts, which flatters them a little.
- Above 14 km there was nothing to fit, so there is never a height up there.
- ECMWF's archive starts in early 2024. Older photos use GFS alone, and 60% of the same views get no height. The ranges that remain hold just as often.
- The live view doesn't read an iPhone's compass, so there it only gives the sunlight limit. Photos work.
- iPhone photos without a visible sea horizon use the phone's tilt sensor. The math is tested, but not yet on a real photo.
- A phone compass can easily be 15° off, and the forecast is looked up along the heading as given.
- Reflections, city light and thick haze can look like direct sunlight.
- An edited or cropped photo can lose the lens, time or place, and a shared photo often has no location at all.

## The details

- The height model is in [`underside.js`](../public/underside.js), with its fitted numbers in [`weights.js`](../public/weights.js). The balloon data and the fitting code are not in this repository.
- The shadow edge follows a ray trace through the US Standard Atmosphere, so it sits 50 to 60 arcminutes below the geometric horizon depending on height. Air near freezing can move it another 1 or 2 km lower. See [`optics.js`](../public/optics.js).
- The Sun comes from a table built from JPL Horizons. `node scripts/solar.js` compares it with positions left out of the table.
- Neighboring forecast columns are blended within 35 km. `node scripts/spatial.js` tests that by leaving each column out in turn.
- Magnetic headings are corrected with the IGRF-14 field model.
