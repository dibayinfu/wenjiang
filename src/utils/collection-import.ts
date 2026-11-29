import { isMapCoordinate } from './point-fence.ts';
import { bd09ToGcj02, gcj02ToBd09, wgs84ToGcj02 } from './collection-coordinates.ts';
import { readCollectionFenceGeometry } from './collection-fence-geometry.ts';
import type { PointFence } from '../mock/operations.ts';
import { routeTimestamp, type RouteSample } from './route-playback.ts';
import { collectionPointMapCorrections } from '../mock/collection-point-map-corrections.ts';
import { isEnabledCollectionPoint, selectRegisteredCollectionPoints } from './collection-point-scope.ts';

interface CollectionImportRow {
  id: number;
  merchantName: string;
  collectionPoint: string;
  routeName: string;
  plateNumber: string;
  createTime: string;
  rfid: string;
  weight: string;
}

export interface CollectionRecord extends CollectionImportRow {
  position?: [number, number];
}

export interface CollectionImportPoint {
  position: [number, number];
  rows: CollectionImportRow[];
}

export interface CollectionFencePoint {
  position: [number, number];
  sourcePosition?: [number, number];
  mapSourcePosition?: [number, number];
  fence?: PointFence;
  geometrySource?: 'boundary' | 'configured' | 'verified' | 'reference';
  rows: {
    id?: string;
    organization?: string;
    name: string;
    merchantName: string;
    address: string;
    updateTime: string;
  }[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function coordinate(value: unknown) {
  if (typeof value === 'string' && value.trim()) return Number(value);
  return value;
}

function readPosition(longitude: unknown, latitude: unknown) {
  const position = [coordinate(longitude), coordinate(latitude)];
  if (isMapCoordinate(position) && (position[0] !== 0 || position[1] !== 0)) return position;
}

function display(value: unknown) {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '—';
}

function readData(text: string) {
  let payload: unknown;
  try {
    payload = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('文件内容不是有效的 JSON。');
  }
  if (isObject(payload) && isObject(payload.data)) return payload.data;
}

function readRecords(text: string): unknown[] {
  const records = readData(text)?.list;
  if (!Array.isArray(records)) {
    throw new Error('文件缺少 data.list 数组。');
  }
  return records;
}

export function parseCollectionRecords(text: string): CollectionRecord[] {
  return collectionRecords(readRecords(text)).map(({ position, ...row }) => ({
    ...row,
    position: position && wgs84ToGcj02(position),
  }));
}

function collectionRecords(records: unknown[]): CollectionRecord[] {
  if (records.some(record => isObject(record) && 'name' in record && 'fenceId' in record)) {
    throw new Error('这是商户收集点文件，请使用「导入商户收集点」。');
  }
  return records.flatMap((record, index) => {
    if (!isObject(record)) return [];
    const position = readPosition(record.lng, record.lat);
    return [{
      id: index,
      merchantName: display(record.merchantName),
      collectionPoint: display(record.collectionPoint),
      routeName: display(record.routeName),
      plateNumber: display(record.plateNumber),
      createTime: display(record.createTime),
      rfid: display(record.rfid),
      weight: display(record.weight),
      position,
    }];
  });
}

export function parseCollectionImport(text: string) {
  const records = readRecords(text);
  const points = new Map<string, CollectionImportPoint>();
  let skipped = records.length;
  for (const { position, ...row } of collectionRecords(records)) {
    if (!position) continue;
    skipped--;
    const key = position.join(',');
    let point = points.get(key);
    if (!point) {
      point = { position: wgs84ToGcj02(position), rows: [] };
      points.set(key, point);
    }
    point.rows.push(row);
  }
  return { total: records.length, skipped, points: [...points.values()] };
}

export function parseFenceImport(text: string, options: { legacyCorrections?: boolean; pointCoordinateSystem?: 'bd09' | 'wgs84' } = {}) {
  const records = readRecords(text);
  if (records.length && !records.some(record => isObject(record) && 'name' in record)) {
    throw new Error('文件缺少商户收集点名称（name）。');
  }

  const points = new Map<string, CollectionFencePoint>();
  let skipped = 0;
  let corrected = 0;
  for (const record of records) {
    if (!isObject(record) || typeof record.name !== 'string' || !record.name.trim()
      || ('status' in record && !isEnabledCollectionPoint(record.status))) {
      skipped++;
      continue;
    }
    const position = readPosition(record.lng, record.lat);

    // 真实系统地图使用独立的 mapPoints 数据，列表 lng/lat 并非始终同步。
    // 同时核对围栏 ID 和原坐标，避免将校正快照应用到后续已修改的位置。
    const geometry = readCollectionFenceGeometry(record.fenceLnglats, record.fenceRadius, position, options.pointCoordinateSystem);
    const correction = geometry || !position || options.legacyCorrections === false ? undefined : collectionPointMapCorrections.find(item => item.fenceId === record.fenceId
      && item.exportPosition[0] === position[0] && item.exportPosition[1] === position[1]);
    const mapPosition = geometry?.centerBd09 ?? (correction ? [...correction.mapPosition] as [number, number]
      : position ? options.pointCoordinateSystem === 'wgs84' ? gcj02ToBd09(wgs84ToGcj02(position)) : position : undefined);
    if (!mapPosition) { skipped++; continue; }
    const normalized = bd09ToGcj02(mapPosition);
    const fence = geometry?.fence ?? (correction?.radius ? { type: 'circle' as const, center: normalized, radius: correction.radius } : undefined);
    if (correction) corrected++;
    const key = `${mapPosition.join(',')}:${fence ? JSON.stringify(fence) : ''}`;
    let point = points.get(key);
    if (!point) {
      point = { position: normalized, sourcePosition: position, fence,
        geometrySource: geometry ? geometry.fromBoundary ? 'boundary' : 'configured' : correction ? 'verified' : 'reference',
        ...((geometry || correction || options.pointCoordinateSystem === 'wgs84') ? { mapSourcePosition: mapPosition } : {}), rows: [] };
      points.set(key, point);
    }
    point.rows.push({
      id: display(record.id),
      organization: display(record.org),
      name: record.name,
      merchantName: display(record.merchantName),
      address: display(record.address ?? record.location),
      updateTime: display(record.updateTime),
    });
  }

  return { total: records.length, skipped, corrected, points: [...points.values()] };
}

// 离线快照与在线 mapPoints 共用坐标和围栏规则，不套用旧导出坐标补丁。
export function parseCollectionPointSnapshot(text: string) {
  const snapshot: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!isObject(snapshot) || snapshot.pointCoordinateSystem !== 'wgs84'
    || typeof snapshot.capturedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.capturedAt))) {
    throw new Error('本地收集点快照缺少有效的坐标系或采集时间。');
  }
  if (!isObject(snapshot.data) || !Array.isArray(snapshot.data.list) || snapshot.data.totalCount !== snapshot.data.list.length) {
    throw new Error('本地收集点快照条数不完整，请重新保存完整快照。');
  }
  if (!isObject(snapshot.registry) || !Array.isArray(snapshot.registry.list)
    || snapshot.registry.totalCount !== snapshot.registry.list.length || !snapshot.registry.list.every(isObject)
    || !snapshot.data.list.every(isObject)) throw new Error('本地快照缺少完整的正式收集点档案。');
  const selected = selectRegisteredCollectionPoints(snapshot.data.list, snapshot.registry.list);
  if (selected.excluded) throw new Error('本地快照含有未通过温江正式档案核验的地图点，请更新完整快照。');
  const capturedDate = new Date(Date.parse(snapshot.capturedAt) + 8 * 3600000).toISOString().slice(0, 10);
  return {
    ...parseFenceImport(JSON.stringify({ data: { list: selected.rows } }), { legacyCorrections: false, pointCoordinateSystem: 'wgs84' }),
    fileName: `本地收集点快照 · ${capturedDate}`,
    snapshotAt: snapshot.capturedAt,
  };
}

export function parseRouteImport(text: string) {
  const positions: unknown = readData(text)?.positions;
  if (!Array.isArray(positions)) {
    throw new Error('文件缺少 data.positions 轨迹数组。');
  }

  const validPositions: [number, number][] = [];
  const samples: RouteSample[] = [];
  let skipped = 0;
  for (const row of positions as unknown[]) {
    // 轨迹导出的 valid / validPos 可能全为 false，绘图以坐标值为准。
    const position = isObject(row) ? readPosition(row.longitude, row.latitude) : undefined;
    if (!position) {
      skipped++;
      continue;
    }
    const normalized = wgs84ToGcj02(position);
    validPositions.push(normalized);
    const timestamp = isObject(row) ? routeTimestamp(row.fixTime) ?? routeTimestamp(row.deviceTime) : undefined;
    if (timestamp !== undefined && isObject(row)) {
      const course = coordinate(row.course);
      samples.push({ position: normalized, timestamp, course: typeof course === 'number' && Number.isFinite(course) ? (course % 360 + 360) % 360 : undefined });
    }
  }
  samples.sort((a, b) => a.timestamp - b.timestamp);
  const completeTimes = samples.length === validPositions.length;
  const orderedPositions = completeTimes ? samples.map(sample => sample.position) : validPositions;
  const path = orderedPositions.filter((position, index) => index === 0 || position[0] !== orderedPositions[index - 1]![0] || position[1] !== orderedPositions[index - 1]![1]);
  if (path.length < 2) {
    throw new Error('路线至少需要两个不同的有效坐标点。');
  }

  const playbackIssue = !completeTimes ? '部分轨迹点缺少有效时间，当前仅显示路线。'
    : samples.at(-1)!.timestamp <= samples[0]!.timestamp ? '轨迹起止时间相同，无法播放。' : undefined;
  return { total: positions.length, skipped, path, samples: playbackIssue ? [] : samples, playbackIssue };
}
