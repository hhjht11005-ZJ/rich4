/**
 * 台灣地圖大富翁 — 36 格環島景點資料（邏輯世界座標 1600x900）
 * Schema: { id, name, shortName, region, type, x, y, price, level, isFactory, owner, hx, hy, desc, quizzes, photoQuizSlot }
 * 2026/12/30 階段一修正：
 * - 36 格地理順序與底圖地標（中正紀念堂、台北101、鵝鑾鼻燈塔、高雄龍虎塔、台南赤崁樓、台中公園湖心亭）逐一校準對齊。
 * - 房屋基座 (hx, hy) 全部內移至本島陸地草坪／路肩，不再漂浮在海岸外海面上。
 */
export const WORLD_WIDTH = 1600;
export const WORLD_HEIGHT = 900;

export const REGION_INFO = {
  north:   { name: '北北基桃竹', color: '#2F855A', bonusText: '同區 2 格起過路費 ×1.2' },
  east:    { name: '宜花東縱谷', color: '#2B6CB0', bonusText: '同區 2 格起過路費 ×1.2' },
  south:   { name: '高屏墾丁',   color: '#C05621', bonusText: '同區 2 格起過路費 ×1.2' },
  west:    { name: '雲嘉南',     color: '#B7791F', bonusText: '同區 2 格起過路費 ×1.2' },
  central: { name: '中彰投',     color: '#6B46C1', bonusText: '同區 2 格起過路費 ×1.2' },
  special: { name: '特殊事件',   color: '#718096', bonusText: '觸發事件或領取獎勵' }
};

export const INITIAL_BOARD_TILES = [
  // ── 0..5 北部（起點 → 中正紀念堂 → 台北101 → 基隆 → 九份） ──
  {
    id: 0, name: '台北車站起點', shortName: '台北車站', region: 'special', type: 'start',
    x: 1000, y: 123, hx: 1000, hy: 123, price: 0, level: 0, isFactory: false, owner: null,
    desc: '廖老師順時針 ↻、冰冰逆時針 ↺ 出發！經過或停在起點領取環島補助 $2,000（Lv3 起 $2,300）。'
  },
  {
    id: 1, name: '中正紀念堂', shortName: '中正堂', region: 'north', type: 'land',
    x: 1065, y: 119, hx: 1086, hy: 204, labelDir: [-0.25, -0.97], price: 3200, level: 0, isFactory: false, owner: null,
    desc: '藍頂白牆的宏偉廣場，兩廳院藝文氣息滿滿。',
    quizzes: [
      { q: '中正紀念堂廣場兩側的表演場館合稱為什麼？', options: ['兩廳院', '小巨蛋', '松菸館'], answer: 0, reward: 500, fact: '國家戲劇院與國家音樂廳合稱「國家兩廳院」。' },
      { q: '中正紀念堂主建築最經典的屋頂顏色是？', options: ['翠綠色', '琉璃藍', '亮橘色'], answer: 1, reward: 450, fact: '藍頂白牆八角屋頂在藍天下非常醒目！' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 2, name: '台北101', shortName: '台北101', region: 'north', type: 'land',
    x: 1131, y: 121, hx: 1138, hy: 226, labelDir: [0.05, -1.0], price: 4200, level: 0, isFactory: false, owner: null,
    desc: '台北指標摩天樓，跨年煙火與觀景台必訪地標。',
    quizzes: [
      { q: '台北101大樓含塔尖的總高度約為多少公尺？', options: ['388 公尺', '508 公尺', '620 公尺'], answer: 1, reward: 600, fact: '台北101總高 508 公尺，曾為世界最高大樓！' },
      { q: '台北101內部減緩強風與地震搖晃的金色大球叫什麼？', options: ['阻尼器', '穩壓球', '風力鐘'], answer: 0, reward: 550, fact: '重達 660 公噸的調諧質塊阻尼器是全球少見對外開放參觀的阻尼器。' },
      { q: '台北101外觀節節高升的靈感源自哪種植物？', options: ['榕樹', '竹子', '椰子樹'], answer: 1, reward: 500, fact: '8 個斗狀節塊象徵台灣文化中「節節高升」的竹節與吉祥數字 8。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 3, name: '基隆廟口夜市', shortName: '基隆廟口', region: 'north', type: 'land',
    x: 1196, y: 126, hx: 1205, hy: 194, labelDir: [0.35, -0.94], price: 2200, level: 0, isFactory: false, owner: null,
    desc: '整排黃燈籠照亮港都夜空，鼎邊趖、營養三明治超誘人。',
    quizzes: [
      { q: '基隆廟口最具標誌性的街景裝飾是什麼？', options: ['成排黃燈籠', '紅色鳥居', '彩色風車'], answer: 0, reward: 450, fact: '整排印著攤位編號與菜名的黃色燈籠是基隆廟口經典風景。' },
      { q: '「天婦羅、泡泡冰、鼎邊趖」最常在哪個夜市一起吃到？', options: ['基隆廟口', '六合夜市', '東大門'], answer: 0, reward: 450, fact: '這三樣都是基隆廟口人氣必吃清單。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 4, name: '九份老街', shortName: '九份老街', region: 'north', type: 'land',
    x: 1259, y: 141, hx: 1244, hy: 208, labelDir: [0.78, -0.62], price: 2800, level: 0, isFactory: false, owner: null,
    desc: '山城紅燈籠與海景階梯，芋圓配熱茶超療癒。',
    quizzes: [
      { q: '九份早年是因為開採什麼礦產而繁榮起來？', options: ['金礦', '鑽石', '硫磺'], answer: 0, reward: 500, fact: '九份曾是北台灣最知名的黃金礦山城。' },
      { q: '到九份必吃的經典甜品組合是什麼？', options: ['手工芋圓', '愛玉冰', '豆花油條'], answer: 0, reward: 450, fact: '邊看山海夜景邊吃 Q 彈芋圓是經典行程。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 5, name: '機會・土地公廟', shortName: '土地公廟', region: 'special', type: 'chance',
    x: 1305, y: 183, hx: 1305, hy: 183, price: 0, level: 0, isFactory: false, owner: null,
    desc: '拜拜求平安！抽出土地公或財神爺的機會祝福卡。'
  },

  // ── 6..17 東部宜花東 ──
  {
    id: 6, name: '礁溪溫泉', shortName: '礁溪溫泉', region: 'east', type: 'land',
    x: 1283, y: 237, hx: 1246, hy: 224, price: 2500, level: 0, isFactory: false, owner: null,
    desc: '台灣少見的平地碳酸氫鈉美人湯，泡完皮膚滑溜溜。',
    quizzes: [
      { q: '礁溪溫泉屬於哪一種知名溫泉類型？', options: ['碳酸氫鈉泉', '海水溫泉', '泥漿溫泉'], answer: 0, reward: 450, fact: '碳酸氫鈉泉無色無味，素有「美人湯」之稱！' },
      { q: '礁溪位在台灣的哪一個縣市？', options: ['宜蘭縣', '花蓮縣', '新竹縣'], answer: 0, reward: 450, fact: '過雪山隧道很快就能到宜蘭礁溪泡溫泉。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 7, name: '羅東夜市', shortName: '羅東夜市', region: 'east', type: 'land',
    x: 1233, y: 278, hx: 1198, hy: 258, price: 2200, level: 0, isFactory: false, owner: null,
    desc: '三星蔥餅、羊肉湯與包心粉圓排隊名店雲集！',
    quizzes: [
      { q: '宜蘭羅東夜市最常搭配使用的在地名產食材是？', options: ['三星蔥', '大甲芋頭', '古坑咖啡'], answer: 0, reward: 450, fact: '香甜多汁的三星蔥做成蔥油餅超受歡迎！' },
      { q: '哪一道甜品是羅東夜市的招牌？', options: ['包心粉圓', '蜜地瓜', '花生捲冰淇淋'], answer: 0, reward: 450, fact: '包心粉圓冷熱交錯、外 Q 內香是許多人必排小吃。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 8, name: '蘇澳冷泉', shortName: '蘇澳冷泉', region: 'east', type: 'land',
    x: 1194, y: 328, hx: 1160, hy: 304, price: 2400, level: 0, isFactory: false, owner: null,
    desc: '終年維持約 22°C 的碳酸氣泡冷泉，夏天泡下去超消暑！',
    quizzes: [
      { q: '蘇澳冷泉的泉水最讓人驚喜的體感特色是什麼？', options: ['冰涼且會冒小氣泡', '滾燙硫磺味', '鹹鹹的海水味'], answer: 0, reward: 500, fact: '富含二氧化碳的弱酸性低溫冷泉，泡起來就像泡在汽水裡！' },
      { q: '早期蘇澳居民曾利用當地的冷泉水來製作什麼飲料？', options: ['彈珠汽水（羊羹）', '珍珠奶茶', '烏梅汁'], answer: 0, reward: 450, fact: '早期蘇澳冷泉曾被用來製作知名的彈珠汽水與冷泉羊羹。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 9, name: '清水斷崖', shortName: '清水斷崖', region: 'east', type: 'land',
    x: 1138, y: 363, hx: 1110, hy: 336, price: 2600, level: 0, isFactory: false, owner: null,
    desc: '太平洋層次藍海直拍峭壁，蘇花公路最壯麗的一段。',
    quizzes: [
      { q: '清水斷崖緊鄰台灣哪一片海域？', options: ['太平洋', '台灣海峽', '巴士海峽'], answer: 0, reward: 500, fact: '太平洋的深藍與淺藍漸層拍打在垂直大理岩峭壁上。' },
      { q: '清水斷崖是哪一條知名公路上的代表景觀？', options: ['蘇花公路', '南橫公路', '陽金公路'], answer: 0, reward: 450, fact: '開車或騎車沿蘇花改與蘇花公路都能欣賞斷崖景致。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 10, name: '太魯閣峽谷', shortName: '太魯閣', region: 'east', type: 'land',
    x: 1086, y: 402, hx: 1054, hy: 380, price: 3400, level: 0, isFactory: false, owner: null,
    desc: '鬼斧神工的大理石峽谷與溪流，世界級自然地標。',
    quizzes: [
      { q: '太魯閣峽谷最主要的岩石組成是？', options: ['大理岩', '花崗岩', '珊瑚礁'], answer: 0, reward: 550, fact: '立霧溪長年切割厚層大理岩形成壯闊峽谷。' },
      { q: '切割出太魯閣峽谷的河流叫什麼名字？', options: ['立霧溪', '濁水溪', '愛河'], answer: 0, reward: 500, fact: '立霧溪溪水湛藍清澈，與峽谷相映成趣。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 11, name: '七星潭', shortName: '七星潭', region: 'east', type: 'land',
    x: 1047, y: 453, hx: 1020, hy: 430, price: 2300, level: 0, isFactory: false, owner: null,
    desc: '月牙形礫石海灣，聽浪聲疊石頭超級放空。',
    quizzes: [
      { q: '花蓮七星潭其實屬於什麼地形景觀？', options: ['礫石海灣', '高山湖泊', '珊瑚潟湖'], answer: 0, reward: 450, fact: '名字有「潭」，其實是面朝太平洋的美麗月牙海灣！' },
      { q: '在七星潭海邊常提醒遊客不要帶走什麼？', options: ['鵝卵石', '貝殼沙', '珊瑚礁'], answer: 0, reward: 450, fact: '把圓潤的鵝卵石留在海灘上，才能保護海岸景觀。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 12, name: '新聞・環島快報', shortName: '新聞快報', region: 'special', type: 'news',
    x: 1002, y: 501, hx: 1002, hy: 501, price: 0, level: 0, isFactory: false, owner: null,
    desc: '突發新聞與挑戰事件！窮神、壞人、台灣土狗隨時出沒！'
  },
  {
    id: 13, name: '伯朗大道', shortName: '伯朗大道', region: 'east', type: 'land',
    x: 950, y: 541, hx: 920, hy: 512, price: 2700, level: 0, isFactory: false, owner: null,
    desc: '無電線桿的筆直稻浪小路，池上便當配單車慢遊。',
    quizzes: [
      { q: '伯朗大道位在台東哪一個以好米聞名的鄉鎮？', options: ['池上鄉', '關山鎮', '卑南鄉'], answer: 0, reward: 500, fact: '池上米香氣濃郁，騎完車吃池上便當是絕配。' },
      { q: '伯朗大道上最著名的茄苳樹暱稱是什麼？', options: ['金城武樹', '許願榕樹', '神木爺爺'], answer: 0, reward: 450, fact: '因廣告取景而聲名大噪，成為台東必拍地標。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 14, name: '鹿野高台', shortName: '鹿野高台', region: 'east', type: 'land',
    x: 895, y: 576, hx: 868, hy: 546, price: 2400, level: 0, isFactory: false, owner: null,
    desc: '夏季熱氣球嘉年華主場，俯瞰縱谷草坡好遼闊。',
    quizzes: [
      { q: '台東鹿野高台每年夏天最盛大的活動是什麼？', options: ['熱氣球嘉年華', '國際燈會', '風箏節'], answer: 0, reward: 500, fact: '色彩繽紛的造型熱氣球在清晨升空非常壯觀！' },
      { q: '除了熱氣球，鹿野周邊也盛產什麼知名茶葉？', options: ['紅烏龍', '文山包種', '東方美人'], answer: 0, reward: 450, fact: '紅烏龍茶湯橙紅明亮，果香回甘。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 15, name: '三仙台', shortName: '三仙台', region: 'east', type: 'land',
    x: 838, y: 608, hx: 814, hy: 576, price: 2500, level: 0, isFactory: false, owner: null,
    desc: '八拱跨海步橋迎向第一道曙光，太平洋海風超舒服。',
    quizzes: [
      { q: '連接台灣本島與三仙台小島的紅色長橋共有幾拱？', options: ['八拱', '五拱', '十二拱'], answer: 0, reward: 500, fact: '波浪造型的「八拱跨海步橋」宛如巨龍跨越海面。' },
      { q: '相傳哪三位八仙神明曾登臨三仙台？', options: ['呂洞賓、李鐵拐、何仙姑', '張果老、韓湘子、藍采和', '鍾離權、曹國舅、呂洞賓'], answer: 0, reward: 450, fact: '因此這座海蝕離岸島被稱為「三仙台」。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 16, name: '機會・財神報喜', shortName: '財神報喜', region: 'special', type: 'chance',
    x: 781, y: 639, hx: 781, hy: 639, price: 0, level: 0, isFactory: false, owner: null,
    desc: '財神爺駕到！有機會拿到獎金、升級券或多骰卡。'
  },
  {
    id: 17, name: '多良車站', shortName: '多良車站', region: 'east', type: 'land',
    x: 723, y: 671, hx: 700, hy: 640, price: 2600, level: 0, isFactory: false, owner: null,
    desc: '紅欄杆月台直眺無邊際太平洋，被譽為全台最美車站！',
    quizzes: [
      { q: '台東多良車站最具標誌性的攝影畫面是什麼？', options: ['紅色欄杆＋蔚藍海景與火車', '高山櫻花隧道', '歐風鐘樓月台'], answer: 0, reward: 500, fact: '火車穿越紅色欄杆上方與湛藍海景同框，超像電影畫面！' },
      { q: '多良車站位在哪一條環島鐵路路線上？', options: ['南迴線', '內灣線', '平溪線'], answer: 0, reward: 450, fact: '南迴線沿著東海岸行駛，處處都能看海。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },

  // ── 18..23 南部（恆春 → 墾丁 → 鵝鑾鼻 → 高雄駁二 → 高雄龍虎塔） ──
  {
    id: 18, name: '恆春古城', shortName: '恆春古城', region: 'south', type: 'land',
    x: 666, y: 703, hx: 644, hy: 672, price: 2500, level: 0, isFactory: false, owner: null,
    desc: '保存完整的清代四座古城門，漫步老街配綠豆蒜冰超愜意。',
    quizzes: [
      { q: '恆春古城最知名的在地消暑甜品是什麼？', options: ['綠豆蒜', '胡椒餅', '芋頭酥'], answer: 0, reward: 450, fact: '去殼綠豆蒸煮後加黑糖與配料，溫熱或挫冰都超讚！' },
      { q: '台灣電影《海角七號》的主要取景古城是哪裡？', options: ['恆春古城', '鹿港', '九份'], answer: 0, reward: 500, fact: '阿嘉的家就在恆春鎮上，是許多影迷必訪地標。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 19, name: '墾丁大街', shortName: '墾丁大街', region: 'south', type: 'land',
    x: 607, y: 730, hx: 590, hy: 696, price: 3000, level: 0, isFactory: false, owner: null,
    desc: '南國海風與熱鬧夜市，沙灘、冰沙與音樂一路嗨到晚。',
    quizzes: [
      { q: '墾丁位於台灣哪一個縣市？', options: ['屏東縣', '高雄市', '台東縣'], answer: 0, reward: 450, fact: '屏東恆春半島是國旅超人氣的南國度假勝地。' },
      { q: '墾丁除了玩水，秋冬最知名的自然現象是什麼？', options: ['落山風', '海霧雪', '冰雹雨'], answer: 0, reward: 500, fact: '強勁的落山風吹過恆春半島，塑造出獨特植栽景觀。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 20, name: '鵝鑾鼻燈塔', shortName: '鵝鑾鼻', region: 'south', type: 'land',
    x: 543, y: 745, hx: 562, hy: 704, labelDir: [0.85, 0.52], price: 2800, level: 0, isFactory: false, owner: null,
    desc: '台灣最南端純白燈塔，藍天碧草配無敵海景。',
    quizzes: [
      { q: '鵝鑾鼻燈塔最著名的歷史特色是什麼？', options: ['全台光力最強的武裝燈塔', '全台最高木造燈塔', '全台唯一黑色燈塔'], answer: 0, reward: 500, fact: '素有「東亞之光」美譽，早期設有防禦圍牆與槍眼。' },
      { q: '鵝鑾鼻燈塔位於台灣哪一座半島最南端？', options: ['恆春半島', '野柳岬', '鼻頭角'], answer: 0, reward: 450, fact: '站在恆春半島最南端可以同時感受海峽與太平洋氣勢。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 21, name: '新聞・物價大新聞', shortName: '物價新聞', region: 'special', type: 'news',
    x: 483, y: 719, hx: 483, hy: 719, price: 0, level: 0, isFactory: false, owner: null,
    desc: '物價指數隨時波動！房租與過路費跟著大起大落！'
  },
  {
    id: 22, name: '駁二藝術特區', shortName: '駁二特區', region: 'south', type: 'land',
    x: 436, y: 674, hx: 434, hy: 640, labelDir: [-0.72, 0.69], price: 2900, level: 0, isFactory: false, owner: null,
    desc: '老倉庫化身港口文創聚落，大港橋旋轉超吸睛。',
    quizzes: [
      { q: '駁二藝術特區的前身是什麼建築？', options: ['港口倉庫群', '糖廠宿舍', '軍事碉堡'], answer: 0, reward: 500, fact: '由高雄港第二號接駁碼頭的舊倉庫改造而成！' },
      { q: '連結駁二與棧貳庫、會旋轉的白色橋梁叫什麼？', options: ['大港橋', '情人橋', '西子橋'], answer: 0, reward: 450, fact: '大港橋是台灣首座水平旋轉景觀橋。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 23, name: '高雄龍虎塔', shortName: '龍虎塔', region: 'south', type: 'land',
    x: 403, y: 617, hx: 430, hy: 594, labelDir: [-0.92, 0.38], price: 3200, level: 0, isFactory: false, owner: null,
    desc: '蓮池潭七層雙塔，「龍口進、虎口出」趨吉避凶。',
    quizzes: [
      { q: '參觀高雄龍虎塔的傳統開運口訣是什麼？', options: ['龍口進、虎口出', '虎口進、龍口出', '左進右出'], answer: 0, reward: 500, fact: '「入龍喉、出虎口」象徵消災解厄、好運連連！' },
      { q: '龍虎塔坐落在高雄哪一座風景區湖畔？', options: ['蓮池潭', '澄清湖', '愛河'], answer: 0, reward: 450, fact: '蓮池潭位於高雄左營，周邊還有春秋閣等廟宇地標。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },

  // ── 24..28 雲嘉南（安平 → 台南赤崁樓 → 花園夜市 → 阿里山） ──
  {
    id: 24, name: '安平古堡', shortName: '安平古堡', region: 'west', type: 'land',
    x: 402, y: 552, hx: 436, hy: 556, labelDir: [-0.98, 0.18], price: 2800, level: 0, isFactory: false, owner: null,
    desc: '紅牆樹屋配蝦餅蜜餞，見證台灣最早的海港貿易。',
    quizzes: [
      { q: '安平古堡原名「熱蘭遮城」，是哪一國人所建？', options: ['荷蘭人', '西班牙人', '英國人'], answer: 0, reward: 500, fact: '1624 年荷蘭東印度公司建造熱蘭遮城作為貿易據點。' },
      { q: '逛安平老街最容易買到的伴手禮是？', options: ['安平蝦餅', '太陽餅', '牛舌餅'], answer: 0, reward: 450, fact: '現爆香酥蝦餅是逛安平老街人手一袋的美味！' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 25, name: '台南赤崁樓', shortName: '赤崁樓', region: 'west', type: 'land',
    x: 406, y: 487, hx: 440, hy: 462, labelDir: [-0.98, -0.18], price: 3300, level: 0, isFactory: false, owner: null,
    desc: '府城百年歷史古蹟，紅磚漢式樓閣超好拍。',
    quizzes: [
      { q: '台南赤崁樓在荷治時期被稱為什麼？', options: ['普羅民遮城', '熱蘭遮城', '聖多明哥城'], answer: 0, reward: 550, fact: '熱蘭遮城是安平古堡，普羅民遮城則是赤崁樓！' },
      { q: '赤崁樓庭院裡九座石碑底座是什麼神獸造型？', options: ['贔屭（龜形神獸）', '麒麟', '貔貅'], answer: 0, reward: 500, fact: '乾隆御碑底座由九隻贔屭馱著，是府城知名景象。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 26, name: '花園夜市', shortName: '花園夜市', region: 'west', type: 'land',
    x: 426, y: 427, hx: 486, hy: 444, labelDir: [-0.92, -0.39], price: 2400, level: 0, isFactory: false, owner: null,
    desc: '「大大武花大武花」經典口訣，旗海攤位超壯觀。',
    quizzes: [
      { q: '台南夜市口訣「大大武花大武花」中，「花」代表哪幾天營業？', options: ['四、六、日', '一、三、五', '每天'], answer: 0, reward: 500, fact: '花園夜市在週四、週六、週日營業！' },
      { q: '以下哪個是台南經典的傳統小吃？', options: ['牛肉湯與棺材板', '刈包湯圓', '蒜味肉羹'], answer: 0, reward: 450, fact: '台南清晨牛肉湯配夜市小吃，怎麼吃都不會膩。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 27, name: '阿里山神木', shortName: '阿里山', region: 'west', type: 'land',
    x: 474, y: 384, hx: 522, hy: 416, labelDir: [-0.82, -0.57], price: 3600, level: 0, isFactory: false, owner: null,
    desc: '紅色森林小火車穿越雲海，五奇景色一次收藏。',
    quizzes: [
      { q: '阿里山「五奇」包含日出、雲海、晚霞、森林與什麼？', options: ['鐵道', '溫泉', '冰川'], answer: 0, reward: 550, fact: '阿里山林業鐵路是世界少見的登山窄軌火車！' },
      { q: '阿里山最知名的春季賞花主角是？', options: ['櫻花', '鬱金香', '薰衣草'], answer: 0, reward: 450, fact: '吉野櫻盛開搭配蒸汽小火車，宛如童話明信片。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 28, name: '新聞・旅途挑戰', shortName: '旅途挑戰', region: 'special', type: 'news',
    x: 530, y: 350, hx: 530, hy: 350, price: 0, level: 0, isFactory: false, owner: null,
    desc: '隨機遇到台灣土狗追趕、壞人炸彈或全台物價波動！'
  },

  // ── 29..32 中彰投（日月潭 → 台中公園湖心亭 → 逢甲夜市） ──
  {
    id: 29, name: '日月潭', shortName: '日月潭', region: 'central', type: 'land',
    x: 587, y: 318, hx: 598, hy: 374, labelDir: [-0.72, -0.69], price: 3800, level: 0, isFactory: false, owner: null,
    desc: '碧綠湖面環山倒影，阿薩姆紅茶與環湖車道超浪漫。',
    quizzes: [
      { q: '日月潭湖中央把潭面分成「日」與「月」的小島叫什麼？', options: ['拉魯島', '綠島', '龜山島'], answer: 0, reward: 550, fact: '拉魯島是邵族祖靈聖地，也是日月潭的地理中心。' },
      { q: '南投魚池鄉日月潭周邊最著名的茶種是？', options: ['紅茶（紅玉／阿薩姆）', '龍井茶', '鐵觀音'], answer: 0, reward: 450, fact: '台茶 18 號紅玉帶有天然肉桂與薄荷清香。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 30, name: '台中公園湖心亭', shortName: '湖心亭', region: 'central', type: 'land',
    x: 644, y: 286, hx: 622, hy: 334, labelDir: [-0.62, -0.78], price: 3100, level: 0, isFactory: false, owner: null,
    desc: '紅頂白亭倒映日月湖面，百年歷史的台中代表地標。',
    quizzes: [
      { q: '台中公園湖心亭最初是為了慶祝哪項建設全線通車而建？', options: ['台灣縱貫鐵路', '高速鐵路', '台中捷運'], answer: 0, reward: 550, fact: '1908 年台灣縱貫鐵路全線通車時興建，至今已逾百年！' },
      { q: '湖心亭的招牌雙拼屋頂是什麼顏色？', options: ['朱紅色', '靛藍色', '金黃色'], answer: 0, reward: 450, fact: '划小船從湖面望向雙併尖頂紅色湖心亭超級可愛。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 31, name: '逢甲夜市', shortName: '逢甲夜市', region: 'central', type: 'land',
    x: 701, y: 255, hx: 776, hy: 300, labelDir: [-0.55, -0.83], price: 2900, level: 0, isFactory: false, owner: null,
    desc: '創意小吃發源地，明倫蛋餅、地瓜球一路排不停。',
    quizzes: [
      { q: '哪一個大學商圈催生了全台灣最知名的夜市之一「逢甲夜市」？', options: ['逢甲大學', '成功大學', '清華大學'], answer: 0, reward: 450, fact: '許多台灣爆紅的創意夜市小吃都是從逢甲發跡！' },
      { q: '逛逢甲夜市時，下列哪種口感點心最受年輕人歡迎？', options: ['大腸包小腸與地瓜球', '麻油雞麵線', '鹹酥鴨舌'], answer: 0, reward: 450, fact: '香酥大腸包小腸與現炸地瓜球幾乎每次必買。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 32, name: '機會・西部福運', shortName: '西部福運', region: 'special', type: 'chance',
    x: 761, y: 227, hx: 761, hy: 227, price: 0, level: 0, isFactory: false, owner: null,
    desc: '路過轉角土地公廟求平安！抽出土地公或財神爺的機會祝福卡。'
  },

  // ── 33..35 新竹 → 桃園大溪 → 淡水老街回台北 ──
  {
    id: 33, name: '新竹城隍廟', shortName: '新竹城隍', region: 'north', type: 'land',
    x: 821, y: 201, hx: 862, hy: 244, labelDir: [-0.45, -0.89], price: 2600, level: 0, isFactory: false, owner: null,
    desc: '百年古廟前小吃聚集，貢丸米粉配風城晚風剛剛好。',
    quizzes: [
      { q: '提到新竹城隍廟口美食，最有名的經典組合是？', options: ['貢丸與米粉', '雞排與珍奶', '蚵仔煎與豆花'], answer: 0, reward: 450, fact: '強勁九降風造就了彈牙香醇的新竹米粉！' },
      { q: '新竹市因冬季強風聞名，常被稱為什麼城市？', options: ['風城', '雨都', '山城'], answer: 0, reward: 450, fact: '東北季風經過台灣海峽加速吹拂，讓「風城」名符其實。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 34, name: '大溪老街', shortName: '大溪老街', region: 'north', type: 'land',
    x: 880, y: 173, hx: 908, hy: 222, labelDir: [-0.42, -0.91], price: 2400, level: 0, isFactory: false, owner: null,
    desc: '巴洛克雕花牌樓超迷人，現滷大溪豆干一定要帶一份。',
    quizzes: [
      { q: '大溪老街最具建築特色的立面風格是什麼？', options: ['巴洛克式雕花牌樓', '玻璃帷幕', '日式木屋'], answer: 0, reward: 500, fact: '和平老街兩排精雕細琢的牌樓訴說著昔日商貿榮景。' },
      { q: '桃園大溪老街最知名的招牌伴手禮是？', options: ['大溪黑豆干', '鳳梨酥', '麻糬'], answer: 0, reward: 450, fact: '焦糖與五香滷製的黑豆干香氣濃郁超涮嘴。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  },
  {
    id: 35, name: '淡水老街', shortName: '淡水老街', region: 'north', type: 'land',
    x: 938, y: 143, hx: 950, hy: 196, labelDir: [-0.38, -0.92], price: 2600, level: 0, isFactory: false, owner: null,
    desc: '河岸夕陽配阿給與魚丸湯，散步騎車都很愜意。',
    quizzes: [
      { q: '以下哪一種是淡水最具代表性的必吃小吃？', options: ['淡水阿給', '棺材板', '貢糖'], answer: 0, reward: 450, fact: '阿給源自日文「油豆腐」，內塞冬粉再淋上特製醬料！' },
      { q: '從淡水老街搭渡輪過河最常去對岸哪裡？', options: ['八里左岸', '旗津島', '澎湖'], answer: 0, reward: 450, fact: '搭藍色公路渡輪往返淡水與八里只要約 10 分鐘。' }
    ],
    photoQuizSlot: { locked: true, note: '待接 Google 相簿真實旅遊照片題（僅雙人可見）' }
  }
];


// 車道使用細格線；只有這 36 個景點會觸發停靠結算。
const BOARD_ROAD_GRID = 10;
const STONE_STOP_OVERRIDES = {
  1: { y: 120 },
  2: { x: 1170, y: 120 },
  3: { x: 1210, y: 120 },
  25: { x: 400 }
};
for (const tile of INITIAL_BOARD_TILES) {
  tile.x = Math.round(tile.x / BOARD_ROAD_GRID) * BOARD_ROAD_GRID;
  tile.y = Math.round(tile.y / BOARD_ROAD_GRID) * BOARD_ROAD_GRID;
  Object.assign(tile, STONE_STOP_OVERRIDES[tile.id]);
}

export function getBoardRoadLink(from, to) {
  const between = (a, b) => Math.round((a + b) / (2 * BOARD_ROAD_GRID)) * BOARD_ROAD_GRID;
  if (from.x === to.x || from.y === to.y) return [from, to];
  if (Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)) {
    const x = between(from.x, to.x);
    return [from, { x, y: from.y }, { x, y: to.y }, to];
  }
  const y = between(from.y, to.y);
  return [from, { x: from.x, y }, { x: to.x, y }, to];
}
