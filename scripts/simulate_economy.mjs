#!/usr/bin/env node
/**
 * 台灣地圖大富翁 — 多局經濟平衡蒙地卡羅模擬腳本
 * 用法：node scripts/simulate_economy.mjs [--games=200] [--days=30]
 */
import { GameState } from '../js/engine/gameState.js';
import { CATCH_UP_CONFIG } from '../js/data/playersConfig.js';

function parseArg(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const val = Number(hit.split('=')[1]);
  return Number.isFinite(val) && val > 0 ? Math.floor(val) : fallback;
}

const GAMES = parseArg('games', 200);
const DAYS = parseArg('days', 30);

function simulateGame({ policy = 'balanced', enableCatchUp = false, days = DAYS } = {}) {
  const gs = new GameState({ persistLocal: false });
  gs.state.mode = 'local';
  gs.state.account.localHotseat = true;
  gs.state.seasonStartDate = '2026-01-01'; // 31 天，確保完整跑滿 30 天不中途換月

  let passByCount = 0;
  let passByZeroFloors = 0;
  let dateCount = 0;
  let tollCount = 0;
  let tollZeroFloors = 0;
  let bankruptCount = 0;
  let catchUpUses = [0, 0];

  const totalTollPaid = [0, 0];
  const totalQuizEarned = [0, 0];
  const totalDividends = [0, 0];
  const totalGrandRev = [0, 0];

  let day10Gap = 1;
  let day15Gap = 1;
  let day20Gap = 1;
  let day15Leader = -1;
  let lastLeader = -1;
  let leadChanges = 0;

  for (let d = 1; d <= days; d++) {
    for (let turn = 0; turn < 6; turn++) {
      const idx = gs.state.currentPlayer;
      const p = gs.state.players[idx];
      if (p.rollsLeft <= 0) break;

      if (enableCatchUp && gs.getCatchUpStatus(idx).eligible) {
        const choice = p.money < 3500 ? 'cash' : p.items.tollFree === 0 && Math.random() < 0.45 ? 'tollFree' : 'cash';
        if (gs.claimCatchUp(idx, choice)) {
          catchUpUses[idx] += 1;
        }
      }

      if (p.items.dice3 > 0 && Math.random() < 0.25) gs.setSelectedDiceCount(3);
      else if (p.items.dice2 > 0 && Math.random() < 0.35) gs.setSelectedDiceCount(2);

      const pt = gs.beginTurnRoll();
      if (!pt) break;

      let safety = 0;
      while (gs.state.pendingTurn && gs.state.pendingTurn.stepQueue.length > 0 && safety++ < 20) {
        const step = gs.state.pendingTurn.stepQueue[0];
        if (step.kind === 'passBy') {
          passByCount += 1;
          if (step.event.signed < 0 && (gs.state.players[0].money === 0 || gs.state.players[1].money === 0)) {
            passByZeroFloors += 1;
          }
          gs.shiftPendingStep();
        } else if (step.kind === 'date') {
          dateCount += 1;
          const opts = step.event.options;
          gs.resolveDateOption(opts[Math.floor(Math.random() * opts.length)], idx, step.tileId, step.event);
          gs.shiftPendingStep();
        } else if (step.kind === 'info' || step.kind === 'card') {
          const isDog = step.kind === 'card' && step.effect?.type === 'advance';
          const dogSteps = isDog ? step.effect.steps : 0;
          gs.shiftPendingStep();
          if (isDog) gs.applyDogAdvance(dogSteps);
        } else if (step.kind === 'buyLand') {
          const tile = gs.state.tiles[step.tileId];
          if (!step.quizDone && Math.random() < 0.75) {
            const qs = gs.getTileQuizzes(tile.id);
            const cnt = Math.min(qs.length, Math.random() < 0.5 ? 2 : 1);
            for (let k = 0; k < cnt; k++) {
              totalQuizEarned[idx] += gs.recordQuizReward(idx, tile.id, qs[k].reward || 450, Math.random() < 0.75);
            }
            step.quizDone = true;
          }
          if (p.money >= tile.price + 1200 || (p.money >= tile.price && gs.state.tiles.filter((t) => t.owner === idx).length < 4)) {
            gs.buyLand(tile.id, idx);
            gs.replaceCurrentPendingStep({ kind: 'ownLand', tileId: tile.id, justBought: true, quizDone: true });
          } else {
            gs.shiftPendingStep();
          }
        } else if (step.kind === 'ownLand') {
          const tile = gs.state.tiles[step.tileId];
          const gOpt = gs.getGrandBuildOptions(tile.id, idx);
          if (gOpt.existingGrand?.type === 'park' && !step.parkBonusClaimed) {
            gs.claimParkFestivalBonus(gOpt.existingGrand.id, idx);
            step.parkBonusClaimed = true;
          }
          const pol =
            policy === 'asymmetric'
              ? idx === 0
                ? 'sharehold'
                : 'upgrade'
              : policy === 'asymmetricRev'
                ? idx === 0
                  ? 'upgrade'
                  : 'sharehold'
                : policy;
          const keepCash = 1800;
          let acted = false;

          if (gOpt.existingGrand) {
            const up = gs.getGrandUpgradeCost(gOpt.existingGrand.id);
            if (gOpt.canExpandToPark && p.money >= gOpt.costs.expandPark + keepCash) {
              gs.buildGrandBuilding('park', gOpt.expandTileIds, idx, { expandFromGrandId: gOpt.expandFromGrandId });
              acted = true;
            } else if (up > 0 && p.money >= up + keepCash) {
              gs.upgradeGrandBuilding(gOpt.existingGrand.id, idx);
              acted = true;
            }
          } else if (gOpt.tripleTileIds && p.money >= gOpt.costs.park + keepCash) {
            gs.buildGrandBuilding('park', gOpt.tripleTileIds, idx);
            acted = true;
          } else if (gOpt.canExpandToPark && p.money >= gOpt.costs.expandPark + keepCash) {
            gs.buildGrandBuilding('park', gOpt.expandTileIds, idx, { expandFromGrandId: gOpt.expandFromGrandId });
            acted = true;
          } else if (gOpt.pairTileIds && p.money >= gOpt.costs.mall + keepCash) {
            gs.buildGrandBuilding(Math.random() < 0.5 ? 'mall' : 'museum', gOpt.pairTileIds, idx);
            acted = true;
          }

          if (!acted) {
            const fac = gs.getFactoryCost(tile);
            const up = gs.getLandUpgradeCost(tile);
            const preferFac = pol === 'sharehold' ? true : pol === 'upgrade' ? false : !tile.isFactory && Math.random() < 0.45;
            if (preferFac && !tile.isFactory && p.money >= fac + keepCash) gs.buildFactory(tile.id, idx);
            else if (!tile.grandId && tile.level < 5 && up > 0 && p.money >= up + keepCash) gs.upgradeLand(tile.id, idx);
            else if (!tile.isFactory && p.money >= fac + keepCash) gs.buildFactory(tile.id, idx);
          }
          gs.shiftPendingStep();
        } else if (step.kind === 'tollPaid') {
          tollCount += 1;
          totalTollPaid[idx] += step.pay.paid;
          if (step.pay.paid > 0 && p.money === 0) tollZeroFloors += 1;
          if (!step.pay.usedPass && !step.quizDone && Math.random() < 0.6) {
            const qs = gs.getTileQuizzes(step.tileId);
            if (qs.length > 0) {
              totalQuizEarned[idx] += gs.recordQuizReward(idx, step.tileId, qs[0].reward || 450, Math.random() < 0.75);
            }
          }
          gs.shiftPendingStep();
        } else {
          gs.shiftPendingStep();
        }
      }

      if (gs.state.players[0].bankrupt || gs.state.players[1].bankrupt) bankruptCount += 1;
      let dayInfo = gs.completePendingTurn();
      while (gs.state.stockWindow) {
        dayInfo = gs.resolveStockWindow(gs.stockWindowPlayer, gs.state.stockWindow.id, { side: 'pass' });
      }
      if (dayInfo?.newDayTriggered) {
        totalDividends[0] += dayInfo.dividends[0];
        totalDividends[1] += dayInfo.dividends[1];
        totalGrandRev[0] += dayInfo.grandRevenue[0];
        totalGrandRev[1] += dayInfo.grandRevenue[1];
      }
    }

    const nw0 = gs.getNetWorth(0);
    const nw1 = gs.getNetWorth(1);
    const leader = nw0 > nw1 ? 0 : nw1 > nw0 ? 1 : lastLeader;
    if (lastLeader !== -1 && leader !== lastLeader) leadChanges += 1;
    lastLeader = leader;
    const gap = Math.max(nw0, nw1) / Math.max(1, Math.min(nw0, nw1));
    if (d === 10) day10Gap = gap;
    if (d === 15) {
      day15Gap = gap;
      day15Leader = leader;
    }
    if (d === 20) day20Gap = gap;
  }

  const nw0 = gs.getNetWorth(0);
  const nw1 = gs.getNetWorth(1);
  const finalLeader = nw0 >= nw1 ? 0 : 1;
  const grands = Object.values(gs.state.grandBuildings || {});
  return {
    nw0,
    nw1,
    cash0: gs.state.players[0].money,
    cash1: gs.state.players[1].money,
    lands0: gs.state.tiles.filter((t) => t.owner === 0).length,
    lands1: gs.state.tiles.filter((t) => t.owner === 1).length,
    fac0: gs.state.tiles.filter((t) => t.owner === 0 && t.isFactory).length,
    fac1: gs.state.tiles.filter((t) => t.owner === 1 && t.isFactory).length,
    grands0: grands.filter((g) => g.owner === 0).length,
    grands1: grands.filter((g) => g.owner === 1).length,
    winner: nw0 > nw1 ? 0 : nw1 > nw0 ? 1 : -1,
    ratio: Math.max(nw0, nw1) / Math.max(1, Math.min(nw0, nw1)),
    day10Gap,
    day15Gap,
    day20Gap,
    comeback: day15Leader !== -1 && finalLeader !== day15Leader,
    leadChanges,
    passByCount,
    passByZeroFloors,
    dateCount,
    bondPts: gs.state.collection.bondPoints,
    tollCount,
    tollZeroFloors,
    bankruptCount,
    catchUpTotal: catchUpUses[0] + catchUpUses[1],
    totalQuizEarned,
    totalDividends,
    totalGrandRev,
    totalTollPaid,
    finalPriceIndex: gs.priceIndex
  };
}

function summarize(title, runs) {
  const n = runs.length;
  const avg = (fn) => runs.reduce((s, r) => s + fn(r), 0) / n;
  const pct = (fn) => `${((runs.filter(fn).length / n) * 100).toFixed(1)}%`;
  const ratios = runs.map((r) => r.ratio).sort((a, b) => a - b);
  const totalBankrupt = runs.reduce((s, r) => s + r.bankruptCount, 0);

  console.log(`\n=== ${title} (N=${n}, ${DAYS} days) ===`);
  console.log(`Win rate: 廖(CW) ${pct((r) => r.winner === 0)} | 冰(CCW) ${pct((r) => r.winner === 1)} | Tie ${pct((r) => r.winner === -1)}`);
  console.log(`Avg NetWorth: 廖 $${Math.round(avg((r) => r.nw0)).toLocaleString()} vs 冰 $${Math.round(avg((r) => r.nw1)).toLocaleString()}`);
  console.log(`Avg Cash:     廖 $${Math.round(avg((r) => r.cash0)).toLocaleString()} vs 冰 $${Math.round(avg((r) => r.cash1)).toLocaleString()}`);
  console.log(`Avg Assets:   Lands ${avg((r) => r.lands0).toFixed(1)}/${avg((r) => r.lands1).toFixed(1)} | Sharehold ${avg((r) => r.fac0).toFixed(1)}/${avg((r) => r.fac1).toFixed(1)} | Grands ${avg((r) => r.grands0).toFixed(1)}/${avg((r) => r.grands1).toFixed(1)}`);
  console.log(`Gap (Hi/Lo):  D10=${avg((r) => r.day10Gap).toFixed(2)}x | D15=${avg((r) => r.day15Gap).toFixed(2)}x | D20=${avg((r) => r.day20Gap).toFixed(2)}x | D30 med=${ratios[Math.floor(n / 2)].toFixed(2)}x p90=${ratios[Math.floor(n * 0.9)].toFixed(2)}x`);
  console.log(`Balance:      >=2.0x: ${pct((r) => r.ratio >= 2.0)} | >=3.0x: ${pct((r) => r.ratio >= 3.0)} | Comeback D15+: ${pct((r) => r.comeback)} | LeadChg: ${avg((r) => r.leadChanges).toFixed(1)}`);
  console.log(`Income/player: Quiz $${Math.round(avg((r) => (r.totalQuizEarned[0] + r.totalQuizEarned[1]) / 2)).toLocaleString()} | Div $${Math.round(avg((r) => (r.totalDividends[0] + r.totalDividends[1]) / 2)).toLocaleString()} | Grand $${Math.round(avg((r) => (r.totalGrandRev[0] + r.totalGrandRev[1]) / 2)).toLocaleString()} | Toll $${Math.round(avg((r) => (r.totalTollPaid[0] + r.totalTollPaid[1]) / 2)).toLocaleString()}`);
  console.log(`Safety:       PassBy ${avg((r) => r.passByCount).toFixed(1)} ($0-floor ${avg((r) => r.passByZeroFloors).toFixed(2)}) | Toll ${avg((r) => r.tollCount).toFixed(1)} ($0-floor ${avg((r) => r.tollZeroFloors).toFixed(2)}) | Dates ${avg((r) => r.dateCount).toFixed(1)} | Bankrupt: ${totalBankrupt} | CatchUp: ${avg((r) => r.catchUpTotal).toFixed(1)} | EndPriceIdx: ${avg((r) => r.finalPriceIndex).toFixed(2)}x`);
}

console.log(`台灣地圖大富翁經濟平衡模擬（應援門檻：差距 >= $${CATCH_UP_CONFIG.minGapMoney.toLocaleString()} 且 <= ${Math.round(CATCH_UP_CONFIG.maxNetWorthRatio * 100)}%）`);
summarize('1. Balanced vs Balanced (No Catch-Up)', Array.from({ length: GAMES }, () => simulateGame({ policy: 'balanced', enableCatchUp: false })));
summarize('2. Balanced vs Balanced (With Voluntary Catch-Up)', Array.from({ length: GAMES }, () => simulateGame({ policy: 'balanced', enableCatchUp: true })));
summarize('3. Asymmetric: 廖(Shareholding) vs 冰(Upgrade)', Array.from({ length: GAMES }, () => simulateGame({ policy: 'asymmetric', enableCatchUp: true })));
summarize('4. Asymmetric Mirror: 廖(Upgrade) vs 冰(Shareholding)', Array.from({ length: GAMES }, () => simulateGame({ policy: 'asymmetricRev', enableCatchUp: true })));
