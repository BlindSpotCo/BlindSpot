// lib/sunscout/solarCore.js
// The pure NOAA sun-position maths from solar.js (elevation and azimuth),
// with no time-zone lookup attached, so browser code can import it without
// pulling tz-lookup's boundary data into the page bundle. solar.js
// re-exports these, so every existing import keeps working unchanged.

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function julianDay(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

function julianCentury(jd) {
  return (jd - 2451545.0) / 36525.0;
}

function geomMeanLongSun(t) {
  return (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
}

function geomMeanAnomalySun(t) {
  return 357.52911 + t * (35999.05029 - 0.0001537 * t);
}

function eccentricityEarthOrbit(t) {
  return 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
}

function sunEqOfCenter(t) {
  const m = geomMeanAnomalySun(t) * DEG2RAD;
  return Math.sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t))
       + Math.sin(2 * m) * (0.019993 - 0.000101 * t)
       + Math.sin(3 * m) * 0.000289;
}

function sunTrueLong(t) {
  return geomMeanLongSun(t) + sunEqOfCenter(t);
}

function sunApparentLong(t) {
  return sunTrueLong(t) - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * t) * DEG2RAD);
}

function meanObliquityOfEcliptic(t) {
  return 23.0 + (26.0 + (21.448 - t * (46.8150 + t * (0.00059 - t * 0.001813))) / 60) / 60;
}

function obliquityCorrection(t) {
  return meanObliquityOfEcliptic(t) + 0.00256 * Math.cos((125.04 - 1934.136 * t) * DEG2RAD);
}

function sunDeclination(t) {
  return RAD2DEG * Math.asin(Math.sin(obliquityCorrection(t) * DEG2RAD) * Math.sin(sunApparentLong(t) * DEG2RAD));
}

function equationOfTime(t) {
  const eps = obliquityCorrection(t) * DEG2RAD;
  const l0  = geomMeanLongSun(t) * DEG2RAD;
  const e   = eccentricityEarthOrbit(t);
  const m   = geomMeanAnomalySun(t) * DEG2RAD;
  const y   = Math.tan(eps / 2) ** 2;
  const eot = y * Math.sin(2 * l0)
            - 2 * e * Math.sin(m)
            + 4 * e * y * Math.sin(m) * Math.cos(2 * l0)
            - 0.5 * y * y * Math.sin(4 * l0)
            - 1.25 * e * e * Math.sin(2 * m);
  return RAD2DEG * eot * 4;
}

export function computeSolarElevation(lat, lon, date) {
  const jd   = julianDay(date);
  const t    = julianCentury(jd);
  const eot  = equationOfTime(t);
  const decl = sunDeclination(t) * DEG2RAD;
  const latR = lat * DEG2RAD;

  const utcMin = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const tst    = utcMin + eot + 4 * lon;
  const ha     = (tst / 4 - 180) * DEG2RAD;

  const sinAlt = Math.sin(latR) * Math.sin(decl) + Math.cos(latR) * Math.cos(decl) * Math.cos(ha);
  return RAD2DEG * Math.asin(Math.max(-1, Math.min(1, sinAlt)));
}

export function computeSolarAzimuth(lat, lon, date) {
  const jd   = julianDay(date);
  const t    = julianCentury(jd);
  const eot  = equationOfTime(t);
  const decl = sunDeclination(t) * DEG2RAD;
  const latR = lat * DEG2RAD;

  const utcMin = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const tst    = utcMin + eot + 4 * lon;
  const ha     = (tst / 4 - 180) * DEG2RAD;

  const sinAlt = Math.sin(latR) * Math.sin(decl) + Math.cos(latR) * Math.cos(decl) * Math.cos(ha);
  const el     = Math.asin(Math.max(-1, Math.min(1, sinAlt)));

  const cosAz = (Math.sin(decl) - Math.sin(latR) * Math.sin(el)) / (Math.cos(latR) * Math.cos(el));
  let az = RAD2DEG * Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (Math.sin(ha) > 0) az = 360 - az;
  return az;
}
