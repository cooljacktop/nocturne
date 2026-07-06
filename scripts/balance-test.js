// ============================================================
//  平衡測試  ─  npm run balance
//
//  從 index.html 抽出遊戲核心(剝離 DOM),用 AI 攻守雙方
//  反覆對打,回報各時長的攻方勝率。目標區間 40–60%。
//
//  改完數值後跑這支,確認沒有把某個時長或某位指揮官
//  調到失衡。純 Node、無外部相依。
// ============================================================
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf-8');
const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));

// 抽出「純模擬核心」:從常數宣告到「大廳 → 備戰 → 開戰流程」段落之前
// (用完整段落標題當錨點,避免其他註解偶然含「大廳」二字時誤切)
let core = script.slice(script.indexOf('const W=960'), script.indexOf('大廳 → 備戰'));
core = core.slice(0, core.lastIndexOf('/* ==='));
// 剝離 DOM 相依
core = core.replace(/const \$=.*\n/, '');
core = core.replace(/const cv=.*\n/, '');
core = core.replace(/ctx\.imageSmoothingEnabled.*\n/, '');
core = core.replace(/function toast\(t\)\{[\s\S]*?\}\n/, 'function toast(){}\n');
core = core.replace(/function show\(id\)\{[\s\S]*?\}\n/, 'function show(){}\n');

// 提供最小 DOM/瀏覽器樁
globalThis.$ = () => ({ classList: { toggle() {}, add() {}, remove() {} }, style: {}, textContent: '', firstElementChild: { textContent: '' } });
globalThis.window = {};
globalThis.location = { protocol: 'file:' };
globalThis.performance = { now: () => Date.now() };

// 平衡對局引擎(AI 攻方囤魔傾洩 / 快攻;AI 守方覆蓋率建塔)
const HARNESS = `
function slotCoverage(slot,rng){
  const [sx,sy]=SLOTS[slot]; let c=0;
  for(let d=0;d<PATHLEN;d+=22){ const [x,y]=posAt(d); if(Math.hypot(x-sx,y-sy)<=rng) c++; }
  return c;
}
function play(mapIdx,dur,dC,aC,atkStrat){
  MAPSEL=mapIdx; buildMapGeo(mapIdx); DUR=dur;
  MOD=computeMods(dC,aC);
  const sim=newSim();
  const cover=SLOTS.map((_,i)=>slotCoverage(i,128*MOD.twRng)).map((c,i)=>({i,c})).sort((a,b)=>b.c-a.c);
  let vnow=Date.now(); const realNow=Date.now;
  let dCd=vnow+9000, aCd=vnow+10000, steps=0, dClock=0;
  while(!sim.result && steps<dur*30+600){
    vnow+=33; Date.now=()=>vnow;
    simTick(sim,1/30);
    (atkStrat==='rush'?rush:smart)(sim);
    smartDef(sim,1/30);
    steps++;
  }
  Date.now=realNow; return sim;
  function castA(s){ if(vnow>=aCd){ castSkill(s,'atk',aC); aCd=vnow+ATK_CMDRS[aC].cd*1000; } }
  function cap(s){ return 300+s.t*.5; }
  function smart(s){
    const cost=i=>Math.round(UNITS[i].cost*MOD.uCost[i]);
    if(s.t<Math.min(36,dur*.2)){ const c=60*Math.pow(1.8,s.manaUp);
      if(s.manaUp<2 && s.mana>=c){ s.mana-=c; applyCmd(s,{type:'manaup'}); } return; }
    if(s.mana>=Math.min(280+s.t*.35, cap(s)-8)){
      while(s.mana>=cost(4)){ s.mana-=cost(4); applyCmd(s,{type:'spawn',u:4}); }
      while(s.mana>=cost(1)){ s.mana-=cost(1); applyCmd(s,{type:'spawn',u:1}); }
      if(s.mana>=70){ s.mana-=70; applyCmd(s,{type:'horn'}); }
      castA(s);
    }
    if(s.t>dur*.83 && s.mana>=cost(5)){ s.mana-=cost(5); applyCmd(s,{type:'spawn',u:5}); }
  }
  function rush(s){
    const cost=i=>Math.round(UNITS[i].cost*MOD.uCost[i]);
    if(s.mana>=120){
      while(s.mana>=cost(2)){ s.mana-=cost(2); applyCmd(s,{type:'spawn',u:2}); }
      while(s.mana>=cost(1)){ s.mana-=cost(1); applyCmd(s,{type:'spawn',u:1}); }
      if(s.mana>=70&&s.monsters.length>4){ s.mana-=70; applyCmd(s,{type:'horn'}); }
      castA(s);
    }
  }
  function smartDef(s,dt){
    dClock-=dt; if(dClock>0) return;
    dClock=.6;
    if(vnow>=dCd && (s.monsters.length>=4 || s.monsters.some(m=>m.u>=4))){
      castSkill(s,'def',dC); dCd=vnow+DEF_CMDRS[dC].cd*1000; }
    if(s.hp<CASTLE_HP*.55 && s.gold>=s.repCost){ s.gold-=s.repCost; s.repCost+=25;
      s.hp=Math.min(CASTLE_HP,s.hp+150); return; }
    const seq=[0,0,2,1,3,0,1,3,2,0,3,1];
    const n=s.towers.length;
    if(n<seq.length){
      const ti=seq[n];
      const c=Math.round(TOWERS[ti].cost*MOD.twCost);
      if(s.gold>=c){
        const free=cover.find(x=>!s.towers.some(t=>t.slot===x.i));
        if(free){ buildTower(s,free.i,ti); return; }
      }
      if(n<4) return;
    }
    const ups=s.towers.filter(t=>t.lv<3).sort((a,b)=>slotCoverage(b.slot,999)-slotCoverage(a.slot,999));
    for(const t of ups){ if(s.gold>=upgCostOf(t)){ upgradeTower(s,t); return; } }
  }
}
globalThis.play=play;
globalThis.DURS=DURS; globalThis.MAPS=MAPS; globalThis.DEF_CMDRS=DEF_CMDRS; globalThis.ATK_CMDRS=ATK_CMDRS;
globalThis.computeMods=computeMods; globalThis.buildMapGeo=buildMapGeo;
globalThis.newSim=newSim; globalThis.simTick=simTick; globalThis.castSkill=castSkill;
globalThis.spawnMonster=spawnMonster; globalThis.buildTower=buildTower;
`;

eval(core + '\n' + HARNESS);

// ---- 執行 ----
const N = Number(process.argv[2]) || 100; // 每時長對局數
console.log(`\n  夜襲城塞 ・ 平衡測試(每時長 ${N} 局,確定性配對)\n`);

let allOk = true;
for (const [dur, label] of DURS) {
  let a = 0, total = 0;
  // 確定性配對:掃過地圖 × 指揮官組合,消除隨機方差
  outer:
  for (let m = 0; m < 20; m++) {
    for (let s = 0; s < 5; s++) {
      const dC = (m * 3 + s * 7) % 20;
      const aC = (m * 11 + s * 5 + 3) % 20;
      const strat = dur <= 120 && s % 2 ? 'rush' : 'smart';
      if (play(m, dur, dC, aC, strat).result === 'attacker') a++;
      if (++total >= N) break outer;
    }
  }
  const pct = Math.round((a / total) * 100);
  const ok = pct >= 40 && pct <= 60;
  if (!ok) allOk = false;
  const bar = '█'.repeat(Math.round(pct / 5)).padEnd(20, '░');
  console.log(`  ${label}  攻方 ${String(pct).padStart(2)}%  ${bar}  ${ok ? '✓' : '⚠ 偏' + (pct < 40 ? '守' : '攻')}`);
}
console.log(`\n  ${allOk ? '★ 全時長平衡達標(40–60%)' : '⚠ 有時長超出目標區間,請調整數值'}\n`);
process.exit(allOk ? 0 : 1);
