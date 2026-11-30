import assert from 'node:assert/strict';
import test from 'node:test';
import { collectionNavigationUrl } from '../src/utils/collection-navigation.ts';

test('导航使用 GCJ-02 收运点作为终点，起点交给高德定位并尝试打开客户端', () => {
  const position = [103.8012341, 30.7012342];
  const app = new URL(collectionNavigationUrl(position));
  assert.equal(app.origin + app.pathname, 'https://uri.amap.com/navigation');
  assert.equal(app.searchParams.get('from'), '');
  assert.equal(app.searchParams.get('to'), '103.801234,30.701234');
  assert.equal(app.searchParams.get('mode'), 'car');
  assert.equal(app.searchParams.get('callnative'), '1');
});
