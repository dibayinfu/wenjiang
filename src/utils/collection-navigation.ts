export function collectionNavigationUrl([longitude, latitude]: [number, number], openApp: boolean) {
  const url = new URL('https://uri.amap.com/navigation');
  url.search = new URLSearchParams({
    from: '',
    to: `${longitude.toFixed(6)},${latitude.toFixed(6)}`,
    mode: 'car',
    callnative: openApp ? '1' : '0',
    src: 'wenjiang',
  }).toString();
  return url.href;
}
