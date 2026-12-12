// Bitfinex BTC/USD 마진 롱·숏 포지션(pos.size)을 받아 bfx.json으로 저장 (GitHub Actions에서 실행)
// daily: UTC 자정마다의 값(그 시점 이전 마지막 1분 기록), recent: 최근 7일 1시간 간격 + 최신값
import fs from 'node:fs';
const OUT = process.argv[2] || 'bfx.json';
const API = process.env.BFX_API || 'https://api-pub.bitfinex.com/v2/stats1/pos.size:1m:tBTCUSD:';
const GAP = +(process.env.BFX_GAP || 4500);            // 공개 API 분당 15회 제한 → 4.5초 간격
const BUDGET = +(process.env.BFX_BUDGET_MIN || 270) * 60e3;
const DAY = 86400, T0 = Date.UTC(2016, 10, 7) / 1000;   // 기록 시작(2016-11-06) 다음 자정
const t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms));
let D = {};
try { D = JSON.parse(fs.readFileSync(OUT, 'utf8')) } catch (e) {}
D.daily = D.daily || { l: {}, s: {} }; D.recent = D.recent || { l: [], s: [] };
const save = () => { D.updated = new Date().toISOString(); fs.writeFileSync(OUT, JSON.stringify(D)) };
 
async function get(side, q) {
  for (let a = 0; a < 6; a++) {
    try {
      const r = await fetch(API + (side === 'l' ? 'long' : 'short') + '/hist?' + q, { headers: { 'user-agent': 'btc-radar-data' } });
      const j = r.ok ? await r.json() : null;
      if (Array.isArray(j) && j[0] !== 'error') { await sleep(GAP); return j }
      console.log('retry', side, q, r.status, JSON.stringify(j).slice(0, 80));
    } catch (e) { console.log('retry', side, q, e.message) }
    await sleep(65000);
  }
  throw new Error('Bitfinex 요청 실패: ' + side + ' ' + q);
}
const r2 = v => Math.round(v * 100) / 100;
const lastLE = (asc, ms) => { let lo = 0, hi = asc.length - 1, k = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (asc[m][0] <= ms) { k = m; lo = m + 1 } else hi = m - 1 } return k };
 
const now = Math.floor(Date.now() / 1000), today = Math.floor(now / DAY) * DAY;
for (const side of ['l', 's']) {
  // 1) 최근 7일: 1시간 간격 + 최신값, 그리고 그 안의 자정 값
  const asc = (await get(side, 'limit=10000')).reverse();
  if (asc.length) {
    const rec = [], first = asc[0][0];
    for (let h = Math.ceil(first / 36e5) * 36e5; h < asc.at(-1)[0]; h += 36e5) { const k = lastLE(asc, h); if (k >= 0) rec.push([h, r2(asc[k][1])]) }
    rec.push([asc.at(-1)[0], r2(asc.at(-1)[1])]); D.recent[side] = rec;
    for (let t = Math.ceil(first / 1000 / DAY) * DAY; t <= today; t += DAY) { const k = lastLE(asc, t * 1000); if (k >= 0) D.daily[side][t] = r2(asc[k][1]) }
  }
  // 2) 빠진 자정 값 채우기: 1만 분(약 6.9일)씩 한 번에
  const miss = []; for (let t = today; t >= T0; t -= DAY) if (D.daily[side][t] == null) miss.push(t);
  console.log(side, 'missing days', miss.length);
  while (miss.length && Date.now() - t0 < BUDGET) {
    const T = miss[0], a = (await get(side, `limit=10000&end=${T * 1000}`)).reverse();
    const lo = a.length ? a[0][0] / 1000 : T;
    for (let i = miss.length - 1; i >= 0; i--) { const t = miss[i]; if (t <= T && t >= lo) { const k = lastLE(a, t * 1000); D.daily[side][t] = k >= 0 ? r2(a[k][1]) : null; miss.splice(i, 1) } }
    if (!a.length || lo >= T) miss.shift();
    if (miss.length % 50 < 7) { save(); console.log(side, 'left', miss.length) }
  }
}
save(); console.log('saved', OUT, Object.keys(D.daily.l).length, Object.keys(D.daily.s).length);
 
