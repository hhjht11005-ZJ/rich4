/**
 * 台灣地圖大富翁 — 29 個景點真實 WGS84 座標與最近地標 Haversine 配對（前後端共用）
 */
export const LANDMARK_COORDS = {
  1: [25.0355, 121.5197],
  2: [25.0339, 121.5645],
  3: [25.1282, 121.7436],
  4: [25.1099, 121.8452],
  6: [24.8268, 121.7717],
  7: [24.6766, 121.7695],
  8: [24.5967, 121.8511],
  9: [24.1932, 121.6736],
  10: [24.1585, 121.6213],
  11: [24.0277, 121.6291],
  13: [23.0977, 121.2139],
  14: [22.9125, 121.1213],
  15: [23.1248, 121.4106],
  17: [22.5070, 120.9616],
  18: [22.0041, 120.7440],
  19: [21.9449, 120.7995],
  20: [21.9022, 120.8520],
  22: [22.6199, 120.2816],
  23: [22.6805, 120.2929],
  24: [23.0016, 120.1606],
  25: [22.9975, 120.2025],
  26: [23.0108, 120.1997],
  27: [23.5105, 120.8065],
  29: [23.8588, 120.9160],
  30: [24.1449, 120.6844],
  31: [24.1788, 120.6467],
  33: [24.8045, 120.9657],
  34: [24.8837, 121.2877],
  35: [25.1704, 121.4394]
};

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestLandmarkByGps(lat, lng) {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (Math.abs(lat) < 0.001 && Math.abs(lng) < 0.001) return null;

  const inTaiwan = lat >= 21.5 && lat <= 26.5 && lng >= 118.0 && lng <= 122.5;
  if (!inTaiwan) {
    return { inTaiwan: false, tileId: null, distanceKm: null, lat: round4(lat), lng: round4(lng) };
  }

  let bestId = null;
  let bestKm = Infinity;
  for (const [idStr, [tLat, tLng]] of Object.entries(LANDMARK_COORDS)) {
    const d = haversineKm(lat, lng, tLat, tLng);
    if (d < bestKm) {
      bestKm = d;
      bestId = Number(idStr);
    }
  }
  return {
    inTaiwan: true,
    tileId: bestId,
    distanceKm: Math.round(bestKm * 10) / 10,
    lat: round4(lat),
    lng: round4(lng)
  };
}
