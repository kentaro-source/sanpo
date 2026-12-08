// Road paths far longer than the straight line through their stops (Google detours).
import { readFileSync, readdirSync } from 'node:fs';
import { decodePath } from '../src/utils/polyline';
const R=6371,r=Math.PI/180; const hv=(a:any,b:any)=>2*R*Math.asin(Math.sqrt(Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lng-a.lng)*r/2)**2));
const rows:any[]=[];
for (const f of readdirSync('public/route-geometry')) {
  const d = JSON.parse(readFileSync('public/route-geometry/'+f,'utf8'));
  for (const [key, enc] of Object.entries(d)) {
    const stops = key.split('|').map(s=>{const [lat,lng]=s.split(',').map(Number);return {lat,lng};});
    let direct=0; for(let i=1;i<stops.length;i++) direct+=hv(stops[i-1],stops[i]);
    const p = decodePath(enc as string); let km=0; for(let i=1;i<p.length;i++) km+=hv(p[i-1],p[i]);
    rows.push({f, stops:stops.length, direct:Math.round(direct), road:Math.round(km), ratio:+(km/Math.max(direct,1)).toFixed(2)});
  }
}
rows.sort((a,b)=>b.ratio-a.ratio);
console.log('entries',rows.length); console.table(rows.slice(0,15));
const hist=[1.5,2,2.5,3,5].map(t=>[t,rows.filter(x=>x.ratio>t).length]); console.log('ratio > t counts', JSON.stringify(hist));
