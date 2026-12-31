/**
 * 台灣地圖大富翁 — 瀏覽器端本機 EXIF GPS / ZIP 解析與相簿時間對齊工具（零上傳原圖）
 */
import { findNearestLandmarkByGps } from '../data/landmarkCoords.js';

const EXIF_MAX_BYTES = 131072;
const SIDECAR_MAX_BYTES = 65536;
const MATCH_TOLERANCE_MS = 120_000; // 2 分鐘

function readAscii(bytes, start, len) {
  if (start < 0 || len < 0 || start + len > bytes.length) return '';
  let out = '';
  for (let i = start; i < start + len; i++) {
    const ch = bytes[i];
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

function parseExifDateAndMs(str, offsetStr = '') {
  if (typeof str !== 'string') return { takenDate: '', takenAtMs: null };
  const m = str.trim().match(/^(\d{4}):(\d{2}):(\d{2})(?:\s+(\d{2}):(\d{2}):(\d{2}))?/);
  if (!m) return { takenDate: '', takenAtMs: null };
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  if (y < 1995 || y > 2100 || mo < 1 || mo > 12 || da < 1 || da > 31) {
    return { takenDate: '', takenAtMs: null };
  }
  const takenDate = `${m[1]}/${m[2]}/${m[3]}`;
  if (m[4] === undefined) return { takenDate, takenAtMs: null };
  let tz = '+08:00';
  if (typeof offsetStr === 'string' && /^[+-]\d{2}:\d{2}$/.test(offsetStr.trim())) {
    tz = offsetStr.trim();
  }
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${tz}`;
  const ms = Date.parse(iso);
  return { takenDate, takenAtMs: Number.isFinite(ms) ? ms : null };
}

function formatTaipeiDate(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  if (ms < 946684800000 || ms > 2208988800000) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(ms));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    return y && m && d ? `${y}/${m}/${d}` : '';
  } catch (_) {
    return '';
  }
}

export function parseExifFromArrayBuffer(arrayBuffer) {
  const result = { lat: null, lng: null, takenDate: '', takenAtMs: null };
  if (!arrayBuffer || arrayBuffer.byteLength < 16) return result;
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let tiffStart = -1;

  // JPEG APP1 Exif 區段掃描
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      offset += 2;
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const segLen = view.getUint16(offset, false);
      if (segLen < 2 || offset + segLen > bytes.length) break;
      if (marker === 0xe1 && segLen >= 16 && readAscii(bytes, offset + 2, 6) === 'Exif') {
        if (bytes[offset + 6] === 0 && bytes[offset + 7] === 0) {
          tiffStart = offset + 8;
          break;
        }
      }
      offset += segLen;
    }
  }

  // 後備簽章掃描（支援 WebP / PNG / HEIC 前 128KB）
  if (tiffStart < 0) {
    const maxScan = Math.min(bytes.length - 14, EXIF_MAX_BYTES);
    for (let i = 0; i <= maxScan; i++) {
      if (
        bytes[i] === 0x45 && bytes[i + 1] === 0x78 &&
        bytes[i + 2] === 0x69 && bytes[i + 3] === 0x66 &&
        bytes[i + 4] === 0x00 && bytes[i + 5] === 0x00
      ) {
        const cand = i + 6;
        const b0 = bytes[cand];
        const b1 = bytes[cand + 1];
        if (
          (b0 === 0x49 && b1 === 0x49 && view.getUint16(cand + 2, true) === 0x002a) ||
          (b0 === 0x4d && b1 === 0x4d && view.getUint16(cand + 2, false) === 0x002a)
        ) {
          tiffStart = cand;
          break;
        }
      }
    }
  }

  if (tiffStart < 0 || tiffStart + 8 > bytes.length) return result;
  let le = false;
  if (bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49) le = true;
  else if (bytes[tiffStart] === 0x4d && bytes[tiffStart + 1] === 0x4d) le = false;
  else return result;

  const u16 = (pos) => (pos >= 0 && pos + 2 <= bytes.length ? view.getUint16(pos, le) : null);
  const u32 = (pos) => (pos >= 0 && pos + 4 <= bytes.length ? view.getUint32(pos, le) : null);
  const i32 = (pos) => (pos >= 0 && pos + 4 <= bytes.length ? view.getInt32(pos, le) : null);

  if (u16(tiffStart + 2) !== 0x002a) return result;
  const ifd0Off = u32(tiffStart + 4);
  if (ifd0Off === null || ifd0Off < 8 || tiffStart + ifd0Off + 2 > bytes.length) return result;

  const readIfd = (ifdPos) => {
    const count = u16(ifdPos);
    if (count === null || count > 200) return [];
    const list = [];
    for (let i = 0; i < count; i++) {
      const ep = ifdPos + 2 + i * 12;
      if (ep + 12 > bytes.length) break;
      list.push({
        tag: u16(ep),
        type: u16(ep + 2),
        cnt: u32(ep + 4),
        valPos: ep + 8,
        valOff: u32(ep + 8)
      });
    }
    return list;
  };

  const readEntryAscii = (entry) => {
    if (!entry || entry.type !== 2 || !entry.cnt || entry.cnt > 64) return '';
    const start = entry.cnt <= 4 ? entry.valPos : tiffStart + entry.valOff;
    if (start < 0 || start + entry.cnt > bytes.length) return '';
    return readAscii(bytes, start, entry.cnt);
  };

  const readRationalTriplet = (entry) => {
    if (!entry || (entry.type !== 5 && entry.type !== 10) || entry.cnt < 3) return null;
    const start = tiffStart + entry.valOff;
    if (start < 0 || start + 24 > bytes.length) return null;
    const vals = [];
    for (let i = 0; i < 3; i++) {
      const p = start + i * 8;
      const num = entry.type === 10 ? i32(p) : u32(p);
      const den = entry.type === 10 ? i32(p + 4) : u32(p + 4);
      if (num === null || den === null || den === 0) return null;
      vals.push(num / den);
    }
    return vals[0] + vals[1] / 60 + vals[2] / 3600;
  };

  const ifd0 = readIfd(tiffStart + ifd0Off);
  const exifPtr = ifd0.find((e) => e.tag === 0x8769);
  const gpsPtr = ifd0.find((e) => e.tag === 0x8825);
  let rawDateStr = readEntryAscii(ifd0.find((e) => e.tag === 0x0132));
  let offsetStr = '';

  if (exifPtr && exifPtr.valOff !== null && tiffStart + exifPtr.valOff + 2 <= bytes.length) {
    const exifIfd = readIfd(tiffStart + exifPtr.valOff);
    const dto = readEntryAscii(exifIfd.find((e) => e.tag === 0x9003));
    const cd = readEntryAscii(exifIfd.find((e) => e.tag === 0x9004));
    offsetStr = readEntryAscii(exifIfd.find((e) => e.tag === 0x9011));
    if (dto) rawDateStr = dto;
    else if (cd) rawDateStr = cd;
  }

  const dtParsed = parseExifDateAndMs(rawDateStr, offsetStr);
  result.takenDate = dtParsed.takenDate;
  result.takenAtMs = dtParsed.takenAtMs;

  if (gpsPtr && gpsPtr.valOff !== null && tiffStart + gpsPtr.valOff + 2 <= bytes.length) {
    const gpsIfd = readIfd(tiffStart + gpsPtr.valOff);
    const latRef = readEntryAscii(gpsIfd.find((e) => e.tag === 0x0001)).toUpperCase();
    const latAbs = readRationalTriplet(gpsIfd.find((e) => e.tag === 0x0002));
    const lngRef = readEntryAscii(gpsIfd.find((e) => e.tag === 0x0003)).toUpperCase();
    const lngAbs = readRationalTriplet(gpsIfd.find((e) => e.tag === 0x0004));
    if (latAbs !== null && lngAbs !== null) {
      const lat = latRef === 'S' ? -latAbs : latAbs;
      const lng = lngRef === 'W' ? -lngAbs : lngAbs;
      if (
        Number.isFinite(lat) && Number.isFinite(lng) &&
        Math.abs(lat) <= 90 && Math.abs(lng) <= 180 &&
        !(Math.abs(lat) < 0.001 && Math.abs(lng) < 0.001)
      ) {
        result.lat = lat;
        result.lng = lng;
      }
    }
  }

  return result;
}

async function readDeflatePrefix(blob, maxBytes) {
  if (typeof DecompressionStream === 'undefined') return null;
  const ds = new DecompressionStream('deflate-raw');
  const stream = blob.stream().pipeThrough(ds);
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      const remain = maxBytes - total;
      if (chunk.length >= remain) {
        chunks.push(chunk.subarray(0, remain));
        total += remain;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(chunk);
      total += chunk.length;
    }
  } catch (_) {
    if (total === 0) return null;
  } finally {
    try { reader.releaseLock(); } catch (_) { /* ignore */ }
  }
  const merged = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.length;
  }
  return merged;
}

async function readZipEntries(zipFile) {
  const size = zipFile.size;
  if (size < 22) return { images: [], sidecars: new Map() };

  const tailLen = Math.min(size, 65557);
  const tailBuf = new Uint8Array(await zipFile.slice(size - tailLen, size).arrayBuffer());
  const tailView = new DataView(tailBuf.buffer, tailBuf.byteOffset, tailBuf.byteLength);

  let eocdPos = -1;
  for (let i = tailBuf.length - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) return { images: [], sidecars: new Map() };

  const cdCount = tailView.getUint16(eocdPos + 10, true);
  const cdSize = tailView.getUint32(eocdPos + 12, true);
  const cdOffset = tailView.getUint32(eocdPos + 16, true);
  if (cdOffset + cdSize > size || cdSize === 0 || cdCount === 0) {
    return { images: [], sidecars: new Map() };
  }

  const cdBuf = new Uint8Array(await zipFile.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const cdView = new DataView(cdBuf.buffer, cdBuf.byteOffset, cdBuf.byteLength);
  const decoder = new TextDecoder('utf-8');

  const images = [];
  const sidecars = new Map();
  let ptr = 0;

  for (let i = 0; i < cdCount && ptr + 46 <= cdBuf.length; i++) {
    if (cdView.getUint32(ptr, true) !== 0x02014b50) break;
    const method = cdView.getUint16(ptr + 10, true);
    const compSize = cdView.getUint32(ptr + 20, true);
    const uncompSize = cdView.getUint32(ptr + 24, true);
    const nameLen = cdView.getUint16(ptr + 28, true);
    const extraLen = cdView.getUint16(ptr + 30, true);
    const commentLen = cdView.getUint16(ptr + 32, true);
    const localHeaderOff = cdView.getUint32(ptr + 42, true);
    const entryName = decoder.decode(cdBuf.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (!entryName || entryName.endsWith('/') || entryName.includes('__MACOSX/')) continue;
    const baseName = entryName.split('/').pop() || entryName;
    const isImage = /\.(jpe?g|png|webp|heic|heif)$/i.test(baseName);
    const isJson = /\.json$/i.test(baseName) && uncompSize <= SIDECAR_MAX_BYTES && compSize <= SIDECAR_MAX_BYTES;
    if (!isImage && !isJson) continue;
    if (localHeaderOff + 30 > size) continue;

    const lfhBuf = new Uint8Array(await zipFile.slice(localHeaderOff, localHeaderOff + 30).arrayBuffer());
    const lfhView = new DataView(lfhBuf.buffer, lfhBuf.byteOffset, lfhBuf.byteLength);
    if (lfhView.getUint32(0, true) !== 0x04034b50) continue;
    const lfhNameLen = lfhView.getUint16(26, true);
    const lfhExtraLen = lfhView.getUint16(28, true);
    const dataStart = localHeaderOff + 30 + lfhNameLen + lfhExtraLen;
    if (dataStart >= size || dataStart + compSize > size) continue;

    let bytes = null;
    const cap = isJson ? SIDECAR_MAX_BYTES : EXIF_MAX_BYTES;
    if (method === 0) {
      bytes = new Uint8Array(await zipFile.slice(dataStart, dataStart + Math.min(compSize, cap)).arrayBuffer());
    } else if (method === 8) {
      bytes = await readDeflatePrefix(zipFile.slice(dataStart, dataStart + compSize), cap);
    }
    if (!bytes || bytes.length === 0) continue;

    if (isJson) {
      try {
        const parsed = JSON.parse(decoder.decode(bytes));
        const lat = Number(parsed?.geoData?.latitude ?? parsed?.geoDataExif?.latitude);
        const lng = Number(parsed?.geoData?.longitude ?? parsed?.geoDataExif?.longitude);
        const tsSec = Number(parsed?.photoTakenTime?.timestamp);
        if (baseName) {
          sidecars.set(baseName.toLowerCase(), {
            lat: Number.isFinite(lat) && Number.isFinite(lng) && !(Math.abs(lat) < 0.001 && Math.abs(lng) < 0.001) ? lat : null,
            lng: Number.isFinite(lat) && Number.isFinite(lng) && !(Math.abs(lat) < 0.001 && Math.abs(lng) < 0.001) ? lng : null,
            takenAtMs: Number.isFinite(tsSec) && tsSec > 946684800 ? tsSec * 1000 : null,
            title: typeof parsed?.title === 'string' ? parsed.title : ''
          });
        }
      } catch (_) {
        // ignore invalid json
      }
      continue;
    }

    const exif = parseExifFromArrayBuffer(bytes);
    images.push({ name: baseName, ...exif });
  }

  return { images, sidecars };
}

export async function readLocalFilesAndZips(fileList) {
  const files = Array.from(fileList || []);
  const records = [];
  let totalImages = 0;

  for (const file of files) {
    const fname = file?.name || '';
    const isZip = /\.zip$/i.test(fname) || file?.type === 'application/zip' || file?.type === 'application/x-zip-compressed';

    if (isZip) {
      const { images, sidecars } = await readZipEntries(file);
      for (const img of images) {
        totalImages += 1;
        let { lat, lng, takenDate, takenAtMs } = img;
        // 若 EXIF 缺少 GPS 或時間，嘗試以 Google Takeout sidecar JSON 補齊
        const side = sidecars.get(`${img.name}.json`.toLowerCase())
          || sidecars.get(`${img.name.replace(/\.[^.]+$/, '')}.json`.toLowerCase());
        if (side) {
          if (lat === null && side.lat !== null) {
            lat = side.lat;
            lng = side.lng;
          }
          if (!takenAtMs && side.takenAtMs) {
            takenAtMs = side.takenAtMs;
            if (!takenDate) takenDate = formatTaipeiDate(takenAtMs);
          }
        }
        const geo = lat !== null && lng !== null ? findNearestLandmarkByGps(lat, lng) : null;
        records.push({ name: img.name, lat, lng, takenDate, takenAtMs, geo });
      }
      continue;
    }

    const isImage = (file?.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|heic|heif)$/i.test(fname);
    if (!isImage) continue;

    totalImages += 1;
    const slice = file.slice(0, Math.min(file.size, EXIF_MAX_BYTES));
    const buf = await slice.arrayBuffer();
    const exif = parseExifFromArrayBuffer(buf);
    const geo = exif.lat !== null && exif.lng !== null ? findNearestLandmarkByGps(exif.lat, exif.lng) : null;
    records.push({
      name: fname,
      lat: exif.lat,
      lng: exif.lng,
      takenDate: exif.takenDate,
      takenAtMs: exif.takenAtMs,
      geo
    });
  }

  const withGps = records.filter((r) => r.geo !== null).length;
  return { totalImages, withGps, records };
}

export function matchLocalExifToStagedPhotos(localRecords, stagedPhotos, tiles = []) {
  const gpsRecords = (localRecords || []).filter((r) => r && r.geo && r.lat !== null && r.lng !== null);
  const updates = new Map();
  if (gpsRecords.length === 0 || !Array.isArray(stagedPhotos) || stagedPhotos.length === 0) {
    return { matchedCount: 0, updates };
  }

  const usedLocal = new Set();
  const usedStaged = new Set();

  const applyGeo = (sIdx, rec, source) => {
    const geo = rec.geo;
    if (geo.inTaiwan && Number.isInteger(geo.tileId)) {
      updates.set(sIdx, {
        tileId: geo.tileId,
        distanceKm: geo.distanceKm,
        locationSource: source,
        locationLabel: tiles[geo.tileId]?.shortName || '',
        takenDate: rec.takenDate || stagedPhotos[sIdx]?.takenDate || ''
      });
    } else {
      updates.set(sIdx, {
        tileId: null,
        distanceKm: null,
        locationSource: 'overseas_gps',
        locationLabel: `${geo.lat}, ${geo.lng}`,
        takenDate: rec.takenDate || stagedPhotos[sIdx]?.takenDate || ''
      });
    }
    usedStaged.add(sIdx);
  };

  // Pass 1：2 分鐘內 1 對 1 最接近拍攝時間配對
  const pairs1 = [];
  stagedPhotos.forEach((sp, sIdx) => {
    if (typeof sp?.takenAtMs !== 'number') return;
    gpsRecords.forEach((rec, lIdx) => {
      if (typeof rec.takenAtMs !== 'number') return;
      const diff = Math.abs(rec.takenAtMs - sp.takenAtMs);
      if (diff <= MATCH_TOLERANCE_MS) {
        pairs1.push({ sIdx, lIdx, diff });
      }
    });
  });
  pairs1.sort((a, b) => a.diff - b.diff);
  for (const p of pairs1) {
    if (usedStaged.has(p.sIdx) || usedLocal.has(p.lIdx)) continue;
    usedLocal.add(p.lIdx);
    applyGeo(p.sIdx, gpsRecords[p.lIdx], 'local_exif_gps');
  }

  // Pass 2：容許 1–14 小時整數時區偏移（相機/時區差異）1 對 1 配對
  const pairs2 = [];
  stagedPhotos.forEach((sp, sIdx) => {
    if (usedStaged.has(sIdx) || typeof sp?.takenAtMs !== 'number') return;
    gpsRecords.forEach((rec, lIdx) => {
      if (usedLocal.has(lIdx) || typeof rec.takenAtMs !== 'number') return;
      const diff = Math.abs(rec.takenAtMs - sp.takenAtMs);
      const nearestHour = Math.round(diff / 3_600_000);
      if (nearestHour >= 1 && nearestHour <= 14 && Math.abs(diff - nearestHour * 3_600_000) <= MATCH_TOLERANCE_MS) {
        pairs2.push({ sIdx, lIdx, residual: Math.abs(diff - nearestHour * 3_600_000) });
      }
    });
  });
  pairs2.sort((a, b) => a.residual - b.residual);
  for (const p of pairs2) {
    if (usedStaged.has(p.sIdx) || usedLocal.has(p.lIdx)) continue;
    usedLocal.add(p.lIdx);
    applyGeo(p.sIdx, gpsRecords[p.lIdx], 'local_exif_gps');
  }

  // Pass 3：同日共識後備（若該日所有含 GPS 原圖都落在同一個台灣地標，自動套給同日尚未配對的照片）
  const dayBuckets = new Map();
  for (const rec of gpsRecords) {
    if (!rec.takenDate || !rec.geo.inTaiwan || !Number.isInteger(rec.geo.tileId)) continue;
    if (!dayBuckets.has(rec.takenDate)) dayBuckets.set(rec.takenDate, []);
    dayBuckets.get(rec.takenDate).push(rec);
  }
  stagedPhotos.forEach((sp, sIdx) => {
    if (usedStaged.has(sIdx) || !sp?.takenDate) return;
    const bucket = dayBuckets.get(sp.takenDate);
    if (!bucket || bucket.length === 0) return;
    const uniqueTileIds = new Set(bucket.map((r) => r.geo.tileId));
    if (uniqueTileIds.size === 1) {
      const sample = bucket[0];
      updates.set(sIdx, {
        tileId: sample.geo.tileId,
        distanceKm: sample.geo.distanceKm,
        locationSource: 'local_exif_day',
        locationLabel: tiles[sample.geo.tileId]?.shortName || '',
        takenDate: sp.takenDate
      });
      usedStaged.add(sIdx);
    }
  });

  return { matchedCount: updates.size, updates };
}
