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
    startMoney: 18000,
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
    startMoney: 18000,
    rollsPerDay: 3,
    initialItems: { dice2: 2, dice3: 1, tollFree: 1 },
    quotes: [
      '黑色 150 逆時針催下去！從西岸殺過去攔截水泥灰！',
      '哼，買下熱門夜市收過路費，順便蓋間觀光工廠領股利。',
      '面對面擦身或同格約會，記得分我一口小吃喔～',
      '這把多骰卡開下去，一口氣跑贏順時針！'
    ]
  }
];

export const BUILDING_STAGES = [
  { level: 0, name: '空地', costRatio: 0, tollMult: 0.25, desc: '尚未開發的黃金地皮' },
  { level: 1, name: '紅磚小平房', costRatio: 0.45, tollMult: 0.55, desc: '台灣傳統紅磚古厝' },
  { level: 2, name: '可愛透天厝', costRatio: 0.60, tollMult: 0.90, desc: '兩層樓溫馨騎樓透天' },
  { level: 3, name: '商業百貨', costRatio: 0.80, tollMult: 1.35, desc: '三層樓熱鬧街角商場' },
  { level: 4, name: '星級大飯店', costRatio: 1.05, tollMult: 1.90, desc: '頂樓泳池豪華度假飯店' },
  { level: 5, name: '黃金摩天大樓', costRatio: 1.35, tollMult: 2.65, desc: '閃亮亮終極地標霸主' }
];

export const FACTORY_CONFIG = {
  costRatio: 0.85,
  dailyDividendBase: 600,
  tollBonusMult: 1.25,
  label: '觀光工廠',
  desc: '每日結算固定發放觀光工廠股利 $600 × 物價指數！'
};

export const LEVEL_THRESHOLDS = [
  { level: 1, xp: 0, title: '環島新手', perk: '起點旅費 $2,000' },
  { level: 2, xp: 100, title: '在地旅人', perk: '答題獎金 +10%' },
  { level: 3, xp: 240, title: '夜市美食家', perk: '起點旅費 +$300' },
  { level: 4, xp: 420, title: '台灣地產王', perk: '答題獎金 +20%' },
  { level: 5, xp: 650, title: '環島大富翁', perk: '工廠股利 +20%' }
];

export const SEASON_CONFIG = {
  seasonId: '2026-12',
  seasonName: '2026 年 12 月賽季',
  startDate: '2026-12-29',
  dayMode: 'local_6turns',
  localDayPolicy: '同機模式：雙人合計 6 回合自動換日',
  onlineDayPolicy: '線上正式局：台灣時間 (UTC+8) 每日各 3 次',
  daysPerSeason: 30,
  priceIndices: [1.0, 1.2, 1.5, 1.8]
};
