export type GpsPoint = { latitude: number; longitude: number; accuracy: number; timestamp: number };
const EARTH_RADIUS_METRES = 6371008.8;
export function haversineMetres(a: Pick<GpsPoint, 'latitude' | 'longitude'>, b: Pick<GpsPoint, 'latitude' | 'longitude'>): number {
  const rad = (v: number) => v * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
  const lat1 = rad(a.latitude), lat2 = rad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function polygonAreaSquareMetres(ring: number[][]): number {
  const rad = Math.PI / 180; let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [lon1, lat1] = ring[i], [lon2, lat2] = ring[i + 1];
    sum += (lon2 - lon1) * rad * (2 + Math.sin(lat1 * rad) + Math.sin(lat2 * rad));
  }
  return Math.abs(sum * EARTH_RADIUS_METRES * EARTH_RADIUS_METRES / 2);
}
function orient(a: number[], b: number[], c: number[]): number { return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]); }
function intersects(a: number[], b: number[], c: number[], d: number[]): boolean {
  const o1=orient(a,b,c), o2=orient(a,b,d), o3=orient(c,d,a), o4=orient(c,d,b);
  return ((o1>0&&o2<0)||(o1<0&&o2>0)) && ((o3>0&&o4<0)||(o3<0&&o4>0));
}
export function isSelfIntersecting(ring: number[][]): boolean {
  const p=ring.slice(0,-1);
  for(let i=0;i<p.length;i+=1) for(let j=i+1;j<p.length;j+=1) {
    if(j===i || j===(i+1)%p.length || (j+1)%p.length===i) continue;
    if(intersects(p[i],p[(i+1)%p.length],p[j],p[(j+1)%p.length])) return true;
  }
  return false;
}
export function closePolygonRing(points: GpsPoint[]): number[][] {
  const ring=points.map(p=>[p.longitude,p.latitude]);
  if(ring.length && (ring[0][0]!==ring[ring.length-1][0] || ring[0][1]!==ring[ring.length-1][1])) ring.push([...ring[0]]);
  return ring;
}
export function validatePlotRing(ring: number[][]): string | null {
  if(ring.length<4) return 'Walk around the plot and collect at least three distinct corners before stopping.';
  if(!ring.every(p=>p.length>=2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0]>=-180 && p[0]<=180 && p[1]>=-90 && p[1]<=90)) return 'The GPS track contains an invalid coordinate. Please record the boundary again.';
  if(ring[0][0]!==ring[ring.length-1][0] || ring[0][1]!==ring[ring.length-1][1]) return 'The boundary could not be closed. Please record it again.';
  if(isSelfIntersecting(ring)) return 'This GPS path crosses itself. Walk the field edge again, keeping to the same direction.';
  const area=polygonAreaSquareMetres(ring);
  if(!Number.isFinite(area)||area<25||area>100000000) return 'The calculated area is outside the supported range. Check the GPS path and try again.';
  return null;
}
export function polygonCentroid(ring: number[][]): { latitude:number; longitude:number } {
  const p=ring.slice(0,-1), n=Math.max(1,p.length);
  return { longitude:p.reduce((s,v)=>s+v[0],0)/n, latitude:p.reduce((s,v)=>s+v[1],0)/n };
}
export function trackDistanceMetres(points: GpsPoint[]): number {
  return points.slice(1).reduce((sum,p,i)=>sum+haversineMetres(points[i],p),0);
}
