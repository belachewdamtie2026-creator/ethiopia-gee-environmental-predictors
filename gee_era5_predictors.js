// =====================================================================
// Ethiopia predictors 1998-2023: ERA5 CAPE + ERA5-Land annual rainfall
// Paste into the Earth Engine CODE EDITOR (JavaScript) and press Run.
// Then open the Tasks tab and click RUN on each export task.
//
// Written without live Earth Engine access, so it is untested:
// keep TEST_ONLY = true for the first run.
// =====================================================================

// ---------- settings (edit these) ----------
var START_YEAR = 1998;
var END_YEAR = 2023;
var TEST_ONLY = false;       // false: create CAPE tasks for all years (except SKIP_YEARS)
var TEST_YEAR = 2022;        // only used if TEST_ONLY = true, and for the map preview
var SKIP_YEARS = [2022];     // already exported and checked in Drive
var EXPORT_RAIN = false;     // rainfall (all 26 years) is already in Drive
var DRIVE_FOLDER = 'GEE_exports';
var ETHIOPIA_ASSET = 'projects/belachew-481818/assets/ethiopia';
var ROI_PAD_M = 60000;       // margin (m) around the boundary's bounding box

// Hours (UTC) used for the daily maximum of CAPE. All 24 = same as the paper.
// If tasks fail with memory/timeout errors, use [0,3,6,9,12,15,18,21]
// and state that choice in the paper.
var HOURS = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23];

var CAPE_SCALE = 27830;      // ERA5 native pixel (m)
var RAIN_SCALE = 11132;      // ERA5-Land native pixel (m)

// ---------- region: padded bounding box of your boundary asset ----------
// Exported as a box (not clipped to the border) so pixels just outside
// Ethiopia keep real values and later bilinear resampling is not pulled
// toward zero at the edges. The notebook masks to the exact boundary.
var ethiopia = ee.FeatureCollection(ETHIOPIA_ASSET);
var ROI = ethiopia.geometry().bounds(1).buffer(ROI_PAD_M, 1000).bounds(1);
print('Boundary features:', ethiopia.size());
print('Export box (check it covers ~33-48E, 3-15N):', ROI);
Map.centerObject(ethiopia, 5);
Map.addLayer(ROI, {color: 'red'}, 'export box', true, 0.3);
Map.addLayer(ethiopia, {color: 'blue'}, 'Ethiopia boundary', true, 0.5);

// ---------- 1) rainfall: one 26-band image (band order = years) ----------
// ECMWF/ERA5_LAND/MONTHLY_AGGR, band total_precipitation_sum (metres, monthly sums)
var landM = ee.ImageCollection('ECMWF/ERA5_LAND/MONTHLY_AGGR')
    .select('total_precipitation_sum');

function annualRain(y) {
  var start = ee.Date.fromYMD(y, 1, 1);
  return landM.filterDate(start, start.advance(1, 'year')).sum()
      .multiply(1000)                      // m -> mm
      .max(ee.Image.constant(0))           // remove tiny negative sums
      .rename('rain_' + y);
}

var rainBands = [];
for (var y = START_YEAR; y <= END_YEAR; y++) {
  rainBands.push(annualRain(y));
}
var rainImg = ee.Image.cat(rainBands).toFloat();

if (EXPORT_RAIN) {
  Export.image.toDrive({
    image: rainImg,
    description: 'Ethiopia_Rain_annual_bands',
    folder: DRIVE_FOLDER,
    fileNamePrefix: 'Ethiopia_Rain_annual_' + START_YEAR + '_' + END_YEAR + '_bands',
    region: ROI,
    crs: 'EPSG:4326',
    scale: RAIN_SCALE,
    maxPixels: 1e9
  });
}

// ---------- 2) CAPE: one task per year ----------
// ECMWF/ERA5/HOURLY ("single levels"). Find the CAPE band by name.
var era5 = ee.ImageCollection('ECMWF/ERA5/HOURLY');
var capeBand = ee.String(
    era5.first().bandNames()
        .filter(ee.Filter.stringContains('item', 'convective_available'))
        .get(0));
print('CAPE band found:', capeBand);

var hourFilter = ee.Filter.or.apply(null, HOURS.map(function(h) {
  return ee.Filter.calendarRange(h, h, 'hour');
}));

// Mean over the year of the daily-maximum CAPE (J/kg)
function capeYear(year) {
  var start = ee.Date.fromYMD(year, 1, 1);
  var end = start.advance(1, 'year');
  var hourly = era5.filterDate(start, end).select([capeBand]);
  if (HOURS.length < 24) {
    hourly = hourly.filter(hourFilter);
  }
  var nDays = end.difference(start, 'day');
  var dailyMax = ee.List.sequence(0, nDays.subtract(1)).map(function(d) {
    var t0 = start.advance(d, 'day');
    return hourly.filterDate(t0, t0.advance(1, 'day')).max()
        .set('system:time_start', t0.millis());
  });
  return ee.ImageCollection(dailyMax).mean().rename('cape_mean_daily_max');
}

var capeYears = [];
if (TEST_ONLY) {
  capeYears = [TEST_YEAR];
} else {
  for (var yy = START_YEAR; yy <= END_YEAR; yy++) {
    if (SKIP_YEARS.indexOf(yy) === -1) { capeYears.push(yy); }
  }
}
print('CAPE tasks to be created:', capeYears.length, capeYears);

capeYears.forEach(function(yr) {
  Export.image.toDrive({
    image: capeYear(yr).toFloat(),
    description: 'Ethiopia_CAPE_' + yr,
    folder: DRIVE_FOLDER,
    fileNamePrefix: 'Ethiopia_CAPE_' + yr,
    region: ROI,
    crs: 'EPSG:4326',
    scale: CAPE_SCALE,
    maxPixels: 1e9
  });
});

// Quick look at one year on the map (cheap: 0.25-degree grid)
Map.addLayer(capeYear(TEST_YEAR).clip(ROI),
    {min: 0, max: 600, palette: ['white', 'yellow', 'orange', 'red']},
    'CAPE ' + TEST_YEAR + ' (mean daily max, J/kg)', false);