import type { CollectionFencePoint, CollectionImportPoint } from './collection-import.ts';
import { fenceContains } from './point-fence.ts';
import { collectionFenceGeometry } from './collection-fence-geometry.ts';

function merchantName(value: string) {
  const name = value.trim();
  return name === '—' ? '' : name;
}

export function collectionMerchantNames(rows: { merchantName: string }[]) {
  return [...new Set(rows.map(row => merchantName(row.merchantName)).filter(Boolean))];
}

export function uniqueCollectionMerchant(position: CollectionImportPoint['position'], fences: CollectionFencePoint[]) {
  let match: CollectionFencePoint['rows'][number] | undefined;
  for (const point of fences) {
    // 核验地图的参考圆只用于查看，不作为正式命中。
    if (!point.fence || !fenceContains(point.fence, position)) continue;
    // 相同几何可能合并显示，同一商户的不同收集点仍分别计数。
    if (match || point.rows.length !== 1) return;
    match = point.rows[0];
  }
  return match ? merchantName(match.merchantName) || undefined : undefined;
}

// 输入坐标均已在导入时统一为 GCJ-02。按商户索引，避免逐点扫描全部围栏。
export function unmatchedCollectionRows(points: CollectionImportPoint[], fences: CollectionFencePoint[], radius: number | null = null) {
  const result = new Map<CollectionImportPoint, CollectionImportPoint['rows']>();
  if (!fences.length) return result;

  const byMerchant = new Map<string, CollectionFencePoint[]>();
  for (const fence of fences) {
    for (const name of collectionMerchantNames(fence.rows)) {
      const candidates = byMerchant.get(name) ?? [];
      candidates.push(fence);
      byMerchant.set(name, candidates);
    }
  }
  for (const point of points) {
    const matched = new Set(collectionMerchantNames(point.rows).filter(name =>
      byMerchant.get(name)?.some(fence => fenceContains(collectionFenceGeometry(fence, radius), point.position)),
    ));
    result.set(point, point.rows.filter(row => !matched.has(merchantName(row.merchantName))));
  }
  return result;
}

export function unmatchedCollectionCounts(points: CollectionImportPoint[], fences: CollectionFencePoint[], radius: number | null = null) {
  return new Map([...unmatchedCollectionRows(points, fences, radius)].map(([point, rows]) => [point, rows.length]));
}
