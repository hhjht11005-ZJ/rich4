/**
 * 機會卡、新聞挑戰卡、擦身事件、同格約會事件與角色圖鑑資料
 * 角色圖只放去背本體，說明文字全部由程式 HTML/CSS 排版。
 */
export const CHARACTER_PROFILES = [
  {
    key: 'tudigong',
    name: '土地公',
    title: '慈祥守護神',
    mood: 'good',
    summary: '保佑旅途平安與地產興旺，出現時常贈送旅費補助、免費蓋房或免過路費卡。'
  },
  {
    key: 'caishen',
    name: '財神爺',
    title: '大元寶財運王',
    mood: 'good',
    summary: '懷抱超大金元寶報喜！發放現金紅包、多骰加速卡，偶爾也會讓觀光買氣大爆發。'
  },
  {
    key: 'qiongshen',
    name: '窮神',
    title: '衰運烏雲客',
    mood: 'bad',
    summary: '頭頂飄著烏雲與小雨！一旦遇見容易破財維修或繳交意外支出，記得快點祈福閃開。'
  },
  {
    key: 'villain',
    name: '壞人',
    title: '炸彈搗蛋鬼',
    mood: 'bad',
    summary: '拿著點火炸彈四處亂晃！觸發時可能要付修繕費，或讓物價指數突然暴衝。'
  },
  {
    key: 'dog',
    name: '台灣土狗',
    title: '巷口兇狠守護犬',
    mood: 'wild',
    summary: '露出尖牙狂吠追著車跑！有時嚇得你連衝 3 格，有時只好丟點零食費脫身。'
  }
];

export const CHANCE_CARDS = [
  {
    id: 'ch_1', character: 'tudigong', title: '土地公保佑平安',
    text: '路過轉角土地公廟拜拜求好運，獲得旅途平安紅包 $2,000！',
    effect: { type: 'money', amount: 2000 }
  },
  {
    id: 'ch_2', character: 'caishen', title: '財神爺撒金元寶',
    text: '財神爺笑呵呵遞出大元寶，你立刻獲得發財獎金 $2,800！',
    effect: { type: 'money', amount: 2800 }
  },
  {
    id: 'ch_3', character: 'caishen', title: '旅遊補助核准！',
    text: '環島觀光局加碼補助，贈送你一張「雙骰卡」與 $1,200 零用錢！',
    effect: { type: 'itemAndMoney', item: 'dice2', count: 1, amount: 1200 }
  },
  {
    id: 'ch_4', character: 'tudigong', title: '熱心鄉親指路',
    text: '在地阿伯教你走省道捷徑，額外獲得「三骰卡」1 張！',
    effect: { type: 'item', item: 'dice3', count: 1 }
  },
  {
    id: 'ch_5', character: 'tudigong', title: '免費升級券降臨',
    text: '土地公讚賞你經營用心，隨機一筆名下房地產免費升 1 級（若尚無土地則改領 $1,800）。',
    effect: { type: 'freeUpgrade', fallbackMoney: 1800 }
  },
  {
    id: 'ch_6', character: 'caishen', title: 'VIP 通關券入手',
    text: '獲得「免過路費卡」1 張！下次踩到對方地塊可自動折抵一次過路費。',
    effect: { type: 'item', item: 'tollFree', count: 1 }
  },
  {
    id: 'ch_7', character: 'caishen', title: '夜市刮刮樂中獎',
    text: '吃消夜順手買一張刮刮樂竟然刮中 $3,000，今晚加菜！',
    effect: { type: 'money', amount: 3000 }
  },
  {
    id: 'ch_8', character: 'tudigong', title: '地產紅利配息',
    text: '名下每擁有一塊土地，土地公就幫你發放 $550 獎勵金（最低保證 $1,100）。',
    effect: { type: 'perLandBonus', amount: 550, min: 1100 }
  },
  {
    id: 'ch_9', character: 'caishen', title: '連假人潮衝一波',
    text: '旅遊人氣飆升！你獲得 $1,500 與 45 點旅遊經驗值。',
    effect: { type: 'moneyAndXp', amount: 1500, xp: 45 }
  },
  {
    id: 'ch_10', character: 'tudigong', title: '雙倍加油小確幸',
    text: '剛好遇到油價大降，省下車資 $1,600，順便多拿一張雙骰卡！',
    effect: { type: 'itemAndMoney', item: 'dice2', count: 1, amount: 1600 }
  }
];

export const NEWS_CARDS = [
  {
    id: 'nw_1', character: 'qiongshen', title: '窮神烏雲飄過來',
    text: '突然下起傾盆大雨，淋成落湯雞只好買雨衣兼熱薑茶，支出 $1,500。',
    effect: { type: 'money', amount: -1500 }
  },
  {
    id: 'nw_2', character: 'villain', title: '壞人丟出煙霧彈！',
    text: '路面突然砰一聲冒白煙，緊急洗車與檢查維修費支出 $2,200。',
    effect: { type: 'money', amount: -2200 }
  },
  {
    id: 'nw_3', character: 'dog', title: '台灣土狗狂追！',
    text: '巷口大土狗「汪汪！」一路追著跑，嚇得你油門催下去往前衝 3 格！',
    effect: { type: 'advance', steps: 3 }
  },
  {
    id: 'nw_4', character: 'dog', title: '土狗攔路收保護費',
    text: '兇狠土狗盯著你手上的鹹酥雞不放，只好買罐頭安撫牠，花費 $1,100。',
    effect: { type: 'money', amount: -1100 }
  },
  {
    id: 'nw_5', character: 'caishen', title: '觀光大旺季・物價上漲',
    text: '連假訂房大爆滿！全台物價指數提高一級，所有過路費與觀光股利跟著飆升！',
    effect: { type: 'priceIndex', delta: 1 }
  },
  {
    id: 'nw_6', character: 'tudigong', title: '政府推出國旅平抑方案',
    text: '物價指數下降一級，大家喘口氣，順便領取小額補貼 $800！',
    effect: { type: 'priceIndexAndMoney', delta: -1, amount: 800 }
  },
  {
    id: 'nw_7', character: 'villain', title: '壞人偷改路邊罰單',
    text: '莫名其妙被貼一張超瞎罰單，雖然氣呼呼還是得繳 $1,800（最低扣到 $0）。',
    effect: { type: 'money', amount: -1800 }
  },
  {
    id: 'nw_8', character: 'qiongshen', title: '輪胎壓到圖釘！',
    text: '窮神露出尷尬苦笑，只好牽車去補胎，支出 $1,200。',
    effect: { type: 'money', amount: -1200 }
  },
  {
    id: 'nw_9', character: 'caishen', title: '觀光快報：攝影比賽得獎',
    text: '隨手拍的環島風景照獲選本週推薦！雙人各領獎金 $1,000！',
    effect: { type: 'bothMoney', amount: 1000 }
  },
  {
    id: 'nw_10', character: 'villain', title: '全台商圈突發修繕潮',
    text: '壞人惡作劇炸壞路燈，物價指數拉升一級，大家荷包要抓緊啦！',
    effect: { type: 'priceIndex', delta: 1 }
  }
];

export const PASS_BY_EVENTS = [
  // 開心加錢（兩人都加）
  { mood: 'happy', title: '擦身・雙黃燈打招呼', text: 'Civic 11 閃雙黃燈、黑 150 按兩聲喇叭，互請飲料心情超好！' },
  { mood: 'happy', title: '擦身・路上巧遇分零食', text: '停等紅燈剛好並排，順手遞出一袋現炸地瓜球，幸運加成！' },
  { mood: 'happy', title: '擦身・順便拍張背影照', text: '在海邊公路擦身而過互相揮手，打卡獲得旅費讚助！' },
  { mood: 'happy', title: '擦身・一起找到免費停車格', text: '默契滿分互相報位，省下一筆停車費還賺到好心情！' },
  // 吵架扣錢（兩人都扣，最低扣到 $0 不破產）
  { mood: 'quarrel', sprite: 'villain', title: '擦身・誰開太快吵起來', text: '黑 150 嫌 Civic 開太慢，Civic 說騎太靠邊，吵到喝珍奶消氣！' },
  { mood: 'quarrel', sprite: 'qiongshen', title: '擦身・導航路線大爭辯', text: '一個堅持走西濱、一個堅持走省道，各自多繞路燒了油錢！' },
  { mood: 'quarrel', sprite: 'villain', title: '擦身・晚餐吃什麼僵持', text: '「隨便」之戰再次開打，最後兩人都多買了一堆宵夜！' },
  { mood: 'quarrel', sprite: 'dog', title: '擦身・忘記帶安全帽內襯', text: '互相碎唸一頓，只好順路各自買小物補血！' }
];

export const DATE_EVENTS = [
  {
    id: 'date_1',
    title: '同格約會・夜市牽手吃一輪',
    text: '兩台愛車同時停在同一個景點！正好一起逛夜市吹吹晚風。',
    options: [
      { label: '甜蜜合照打卡（各得 +$900 / +50 XP）', bothMoney: 900, xp: 50, desc: '獲得超讚紀念照與滿滿旅遊能量！' },
      { label: '大請客吃豪華海鮮（自己 -$600、各 +80 XP）', selfCost: 600, xp: 80, desc: '吃得超級滿足，默契經驗值暴增！' }
    ]
  },
  {
    id: 'date_2',
    title: '同格約會・夕陽咖啡時間',
    text: '水泥灰 Civic 11 旁停著黑色 150，兩人在景觀咖啡廳巧遇看海！',
    options: [
      { label: '點雙人下午茶（各得 +$600 / +60 XP）', bothMoney: 600, xp: 60, desc: '悠閒看夕陽聊下一站想去哪。' },
      { label: '順便買伴手禮（自己 -$500、雙方拿雙骰卡）', selfCost: 500, bothItem: 'dice2', xp: 40, desc: '戰利品滿滿，下次出發跑得更快！' }
    ]
  },
  {
    id: 'date_3',
    title: '同格約會・街角轉蛋大挑戰',
    text: '停好車發現超可愛的台灣地標扭蛋機，乾脆一起來抽一顆！',
    options: [
      { label: '幸運抽中隱藏版（各得 +$1,200 / +45 XP）', bothMoney: 1200, xp: 45, desc: '手氣大爆發，立刻變賣重複款回本！' },
      { label: '交換收藏徽章（各 +70 XP）', bothMoney: 0, xp: 70, desc: '收集冊多了一份共同回憶！' }
    ]
  }
];
