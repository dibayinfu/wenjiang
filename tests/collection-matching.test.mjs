import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { collectionMerchantNames, uniqueCollectionMerchant, unmatchedCollectionCounts, unmatchedCollectionRows } from '../src/utils/collection-matching.ts';
import { parseCollectionImport, parseFenceImport } from '../src/utils/collection-import.ts';
import { gcj02ToBd09 } from '../src/utils/collection-coordinates.ts';

const position = [103.8, 30.7];
const fence = { position, rows: [{ merchantName: '商户甲' }, { merchantName: '商户乙' }] };

test('只把唯一命中的正式收集点判为确定商户，同商户点位重叠也属于多命中', () => {
  const official = {
    position, fence: { type: 'circle', center: position, radius: 30 },
    rows: [{ id: 'point-1', merchantName: '商户甲' }],
  };
  const second = { ...official, rows: [{ id: 'point-2', merchantName: '商户甲' }] };
  const reference = { position, rows: [{ id: 'reference', merchantName: '商户乙' }] };
  const merged = { ...official, rows: [...official.rows, ...second.rows] };
  assert.equal(uniqueCollectionMerchant(position, [official, reference]), '商户甲');
  assert.equal(uniqueCollectionMerchant(position, [reference]), undefined);
  assert.equal(uniqueCollectionMerchant(position, [official, second]), undefined);
  assert.equal(uniqueCollectionMerchant(position, [merged]), undefined);
  assert.equal(uniqueCollectionMerchant([103.801, 30.7], [official]), undefined);
});

test('261111 学院 D 附近的重合收运点：学院匹配，唐记未匹配，应区分逐条结果', () => {
  const load = name => readFileSync(new URL(`../src/mock/collection-history/261111/${name}261111.json`, import.meta.url), 'utf8');
  const points = parseCollectionImport(load('收运明细')).points;
  const fences = parseFenceImport(load('商户收集点')).points;
  const point = points.find(point => {
    const bd = gcj02ToBd09(point.position);
    return bd[0].toFixed(6) === '103.817999' && bd[1].toFixed(6) === '30.705853';
  });
  assert.ok(point);
  assert.equal(point.rows.length, 2);
  const unmatched = unmatchedCollectionRows([point], fences, 50).get(point);
  assert.deepEqual(unmatched.map(row => row.merchantName), ['温江区满意唐记生椒牛肉面']);
  assert.equal(unmatched.includes(point.rows.find(row => row.rfid === '5350445A5725010000029651')), false);
  assert.equal(unmatchedCollectionCounts([point], fences, 50).get(point), 1);
});

test('按商户名称和空间同时匹配，重合坐标逐条判断，缺少商户名计未匹配', () => {
  const point = { position, rows: [' 商户甲 ', '商户乙', '商户丙', '—', ''].map(merchantName => ({ merchantName })) };
  const result = unmatchedCollectionCounts([point], [fence], 50);
  assert.equal(result.get(point), 3);
  assert.deepEqual(collectionMerchantNames([...point.rows, { merchantName: '商户乙' }]), ['商户甲', '商户乙', '商户丙']);
  assert.equal(unmatchedCollectionCounts([point], [], 50).size, 0);
});

test('同名商户也必须位于当前半径内，重叠围栏任意一个符合即匹配', () => {
  const point = { position: [position[0], position[1] + 60 / 6371000 * 180 / Math.PI], rows: [{ merchantName: '商户甲' }] };
  assert.equal(unmatchedCollectionCounts([point], [fence], 30).get(point), 1);
  assert.equal(unmatchedCollectionCounts([point], [fence], 50).get(point), 1);
  assert.equal(unmatchedCollectionCounts([point], [fence], 100).get(point), 0);
  const containing = { position: point.position, rows: [{ merchantName: '商户丙' }] };
  assert.equal(unmatchedCollectionCounts([point], [fence, containing], 50).get(point), 1);
  assert.equal(unmatchedCollectionCounts([point], [fence, { ...containing, rows: [{ merchantName: '商户甲' }] }], 50).get(point), 0);
});
