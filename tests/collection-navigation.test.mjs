import assert from 'node:assert/strict';
import test from 'node:test';
import { collectionNavigationUrl } from '../src/utils/collection-navigation.ts';

test('导航和网页版使用同一 GCJ-02 收运点，起点交给高德定位', () => {
  const position = [103.8012341, 30.7012342];
  const app = new URL(collectionNavigationUrl(position, true));
  const web = new URL(collectionNavigationUrl(position, false));
  assert.equal(app.origin + app.pathname, 'https://uri.amap.com/navigation');
  assert.equal(app.searchParams.get('from'), '');
  assert.equal(app.searchParams.get('to'), '103.801234,30.701234');
  assert.equal(app.searchParams.get('mode'), 'car');
  assert.equal(app.searchParams.get('callnative'), '1');
  assert.equal(web.searchParams.get('callnative'), '0');
  app.searchParams.set('callnative', '0');
  assert.equal(app.href, web.href);
});
