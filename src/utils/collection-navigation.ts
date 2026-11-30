export function collectionNavigationUrl([longitude, latitude]: [number, number]) {
  const url = new URL('https://uri.amap.com/navigation');
  url.search = new URLSearchParams({
    from: '',
    to: `${longitude.toFixed(6)},${latitude.toFixed(6)}`,
    mode: 'car',
    callnative: '1',
    src: 'wenjiang',
  }).toString();
  return url.href;
}
