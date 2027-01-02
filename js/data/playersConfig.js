/**
 * 玩家設定、等級制度與賽季規則
 * 顏色分工（color_logic）：藍 (#1D6FE2) 給廖老師，紅 (#D63638) 給冰冰。
 * 2026/12/30 拍板規則：
 * - 廖老師順時針 (+1) vs 冰冰逆時針 (-1)
 * - 線上正式局採台灣時間 (UTC+8) 每日各 3 次；同機試玩採 6 回合自動推進一日
 * - 人物等級 / XP 與景點印章、角色圖鑑、私人回憶跨季永久保留
 */
export const PLAYERS_CONFIG = [
  {
    id: 0,
    roleKey: 'liao',
    name: '廖老師',
    shortName: '廖',
    vehicle: 'civic',
    vehicleLabel: '水泥灰 Honda Civic 11 代',
    direction: 1,
    directionLabel: '順時針 ↻',
    color: '#1D6FE2',
    badgeBg: '#E6F0FD',
    startMoney: 30000,
    rollsPerDay: 3,
    initialItems: { dice2: 2, dice3: 1, tollFree: 1 },
    quotes: [
      '水泥灰 Civic 11 順時針出發！迎面遇到冰冰記得閃雙黃燈。',
      '這格地段不錯，買下來慢慢蓋成黃金摩天大樓！',
      '穩穩算好物價指數，先答題賺零用錢再決定買不買。',
      '擦身而過記得打招呼呀～不要又吵晚餐吃什麼啦！'
    ]
  },
  {
    id: 1,
    roleKey: 'bingbing',
    name: '冰冰',
    shortName: '冰',
    vehicle: 'moto',
    vehicleLabel: '黑色 150 摩托車',
    direction: -1,
    directionLabel: '逆時針 ↺',
    color: '#D63638',
    badgeBg: '#FDE9EA',
    startMoney: 30000,
    rollsPerDay: 3,
    initialItems: { dice2: 2, dice3: 1, tollFree: 1 },
    quotes: [
      '黑色 150 逆時針催下去！從西岸殺過去攔截水泥灰！',
      '哼，買下熱門夜市收過路費，順便觀光入股領每日股利。',
      '面對面擦身或同格約會，記得分我一口小吃喔～',
      '這把多骰卡開下去，一口氣跑贏順時針！'
    ]
  }
];

export const ITEM_LABELS = {
  dice2: '雙骰卡',
  dice3: '三骰卡',
  tollFree: '免過路費卡',
  stay: '停留卡',
  chooseRoll: '選點數卡'
};

export const ITEM_SHOP = {
  tileId: 33,
  prices: { stay: 2, chooseRoll: 4, dice2: 2, tollFree: 3 }
};

export const LOTTERY = {
  tileId: 3,
  scratchPrice: 250,
  ticketPrice: 200,
  jackpot: 6000,
  lastDigitPrize: 900,
  scratchPrizes: [
    { chance: 50, prize: 0 },
    { chance: 30, prize: 250 },
    { chance: 15, prize: 500 },
    { chance: 4, prize: 1000 },
    { chance: 1, prize: 2500 }
  ]
};

export const STOCK_LOT_SIZE = 100;

export const STOCK_LISTINGS = {
  TAI101: { name: '台北101', sector: '觀光地產', initialPrice: 38 },
  NIGHT: { name: '統一超商', sector: '便利商店', initialPrice: 22 },
  BUBBLE: { name: '50嵐', sector: '手搖飲', initialPrice: 25 },
  HSR: { name: '台灣高鐵', sector: '高鐵交通', initialPrice: 33 },
  CHIP: { name: '台積電', sector: '科技晶圓', initialPrice: 54 },
  PORT: { name: '長榮海運', sector: '海運物流', initialPrice: 31 },
  FARM: { name: '全聯', sector: '生鮮零售', initialPrice: 18 },
  GREEN: { name: '台達電', sector: '電源與能源', initialPrice: 27 },
  RIDE: { name: '光陽機車', sector: '機車交通', initialPrice: 29 },
  HOME: { name: '特力屋', sector: '居家修繕', initialPrice: 35 }
};

export const NPC_CONFIG = {
  caishen: { name: '財神爺', badge: '財', turns: 3, tollMultiplier: 1.5, startBonus: 1000, buildDiscount: 0.9 },
  tudigong: { name: '土地公', badge: '土', turns: 2, freeToll: true },
  qiongshen: { name: '窮神', badge: '窮', turns: 2, negative: true, maintenance: 500 },
  bad: { name: '瘟神', badge: '瘟', turns: 2, negative: true, quarrelChance: 0.7 }
};

export const BUILDING_STAGES = [
  { level: 0, name: '空地', costRatio: 0, tollMult: 0.25, desc: '尚未開發的黃金地皮' },
  { level: 1, name: '紅磚小平房', costRatio: 0.40, tollMult: 0.58, desc: '台灣傳統紅磚古厝' },
  { level: 2, name: '可愛透天厝', costRatio: 0.55, tollMult: 0.90, desc: '兩層樓溫馨騎樓透天' },
  { level: 3, name: '商業百貨', costRatio: 0.70, tollMult: 1.30, desc: '三層樓熱鬧街角商場' },
  { level: 4, name: '星級大飯店', costRatio: 0.90, tollMult: 1.75, desc: '頂樓泳池豪華度假飯店' },
  { level: 5, name: '黃金摩天大樓', costRatio: 1.15, tollMult: 2.25, desc: '閃亮亮終極地標霸主' }
];

export const FACTORY_CONFIG = {
  costRatio: 1.0,
  dailyDividendBase: 240,
  tollBonusMult: 1.15,
  label: '觀光入股',
  shortLabel: '入股',
  desc: '不佔建築空地！入股在地觀光商號，每日結算固定發放股利 $240 × 物價指數，並帶動過路費 +15%（可與升級建築或大型地標並存）！'
};

export const GRAND_BUILDINGS_CONFIG = {
  mall: {
    type: 'mall',
    name: '大型購物中心',
    shortName: '購物中心',
    icon: '🛍',
    requiredTiles: 2,
    maxLevel: 3,
    costRatio: 0.65,
    upgradeRatio: 0.45,
    tollMults: [1.60, 2.10, 2.65],
    dailyRevenueBase: 260,
    quizBonusMult: 1.0,
    museumItemChances: [0, 0, 0],
    ownLandBonusBase: 0,
    desc: '整合連續 2 格景點興建！收取高額商場消費過路費，且每日換日發放商場分紅。'
  },
  museum: {
    type: 'museum',
    name: '台灣歷史博物館',
    shortName: '博物館',
    icon: '🏛',
    requiredTiles: 2,
    maxLevel: 3,
    costRatio: 0.60,
    upgradeRatio: 0.42,
    tollMults: [1.35, 1.75, 2.20],
    dailyRevenueBase: 140,
    quizBonusMult: 1.5,
    museumItemChances: [0.45, 0.70, 0.95],
    ownLandBonusBase: 0,
    desc: '整合連續 2 格景點興建！每日換日有機率研發贈送道具卡（雙骰／三骰／免過路費），且本館景點答題獎金 +50%。'
  },
  park: {
    type: 'park',
    name: '夢幻遊樂園',
    shortName: '遊樂園',
    icon: '🎡',
    requiredTiles: 3,
    maxLevel: 3,
    costRatio: 0.70,
    upgradeRatio: 0.48,
    tollMults: [2.00, 2.55, 3.20],
    dailyRevenueBase: 440,
    quizBonusMult: 1.25,
    museumItemChances: [0, 0, 0],
    ownLandBonusBase: 500,
    desc: '整合連續 3 格景點的終極地標！超高遊園套票過路費、豐厚每日營運收益，自己停靠還能領開園慶典獎金！'
  }
};

export const LEVEL_THRESHOLDS = [
  { level: 1, xp: 0, title: '環島新手', perk: '起點旅費 $2,000' },
  { level: 2, xp: 100, title: '在地旅人', perk: '答題獎金 +10%' },
  { level: 3, xp: 240, title: '夜市美食家', perk: '起點旅費 +$300' },
  { level: 4, xp: 420, title: '台灣地產王', perk: '答題獎金 +20%' },
  { level: 5, xp: 650, title: '環島大富翁', perk: '觀光股利 +20%' }
];

export const SEASON_CONFIG = {
  seasonId: '2026-12',
  seasonName: '2026 年 12 月賽季',
  startDate: '2026-12-29',
  dayMode: 'local_6turns',
  localDayPolicy: '同機模式：雙人合計 6 回合自動換日',
  onlineDayPolicy: '線上正式局：台灣時間 (UTC+8) 每日各 3 次',
  daysPerSeason: 30,
  priceIndices: [1.0, 1.15, 1.30, 1.45]
};

export const CATCH_UP_CONFIG = {
  minGapMoney: 7500,
  maxNetWorthRatio: 0.78,
  cashAmount: 2500,
  xpBonus: 20
};

export const DATE_BOND_LEVELS = [
  { level: 1, minPoints: 0,  title: '初遇旅伴',     moneyMult: 1.0,  perk: '同格約會享對手地產過路費 5 折' },
  { level: 2, minPoints: 3,  title: '夜市好拍檔',   moneyMult: 1.15, perk: '同格約會旅費獎金 +15%' },
  { level: 3, minPoints: 7,  title: '環島默契王',   moneyMult: 1.3,  perk: '同格約會旅費獎金 +30%' },
  { level: 4, minPoints: 12, title: '台灣神仙眷侶', moneyMult: 1.5,  perk: '同格約會旅費獎金 +50%' }
];
