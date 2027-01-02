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
    id: 'ch_stay', character: 'tudigong', title: '廟口歇腳',
    text: '獲得停留卡與 2 點券。停留卡可以在自己的回合原地停一次。',
    effect: { type: 'item', item: 'stay', count: 1, shopPoints: 2 }
  },
  {
    id: 'ch_choose_roll', character: 'caishen', title: '環島自選路線',
    text: '獲得選點數卡與 2 點券。下次可自選 1 到 6 步。',
    effect: { type: 'item', item: 'chooseRoll', count: 1, shopPoints: 2 }
  },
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
    id: 'nw_stay', character: 'tudigong', title: '命運・行程延後',
    text: '旅遊服務站送你一張停留卡與 2 點券，等準備好了再出發。',
    effect: { type: 'item', item: 'stay', count: 1, shopPoints: 2 }
  },
  {
    id: 'nw_choose_roll', character: 'caishen', title: '命運・旅遊路線抽獎',
    text: '獲得選點數卡與 2 點券。點券可在新竹城隍廟道具商店使用。',
    effect: { type: 'item', item: 'chooseRoll', count: 1, shopPoints: 2 }
  },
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
    effect: { type: 'priceIndex', delta: 1 },
    stocks: { TAI101: 8, NIGHT: 7, HSR: 5 }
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
    effect: { type: 'priceIndex', delta: 1 },
    stocks: { HOME: 7, NIGHT: -4 }
  },
  {
    id: 'nw_port_weather', character: 'qiongshen', title: '颱風停航',
    text: '港口因風浪暫停作業，明日開盤前市場將消化停航消息。',
    effect: { type: 'marketNews' },
    stocks: { PORT: -9, FARM: -6, HSR: 4 }
  },
  {
    id: 'nw_local_festival', character: 'caishen', title: '在地市集開張',
    text: '農產展與飲料節聯合開張，明日開盤前市場將消化訂單成長的消息。',
    effect: { type: 'marketNews' },
    stocks: { FARM: 8, BUBBLE: 7, NIGHT: 5 }
  },
  {
    id: 'nw_clean_transport', character: 'tudigong', title: '綠色交通試辦',
    text: '環島綠能車隊開始營運，帶動機車、能源與晶片需求。',
    effect: { type: 'marketNews' },
    stocks: { GREEN: 8, RIDE: 8, CHIP: 6 }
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
  // ── 8 個經典地標專屬約會情境 ──
  {
    id: 'date_101',
    tileIds: [2],
    title: '台北101・高空景觀台看夜景',
    text: '水泥灰 Civic 11 剛停好，就看到黑色 150 在信義區街角閃雙黃燈！難得同時來到台北 101，乾脆一起衝上景觀台看萬家燈火。',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '金色阻尼器前雙人打卡',
        summary: '各 +$950 · +50 XP · 默契 +1',
        bothMoney: 950, xp: 50, bondGain: 1,
        outcomeTitle: '雲端放閃照片成功！',
        desc: '兩人靠在 660 公噸大金球旁比愛心，路人幫拍的構圖意外超像雜誌封面！',
        liaoLine: '這張直接設成手機鎖屏，不準反對！',
        bingLine: '好啦看在你沒拍我閉眼，准你存相簿～'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '搶買高空雙人紀念套票',
        summary: '自己 -$600 · 對方 +$800 · 雙方 +80 XP · 默契 +2',
        selfCost: 600, otherMoney: 800, xp: 80, bondGain: 2,
        outcomeTitle: 'VIP 窗邊夜景席！',
        desc: '主動包辦門票和紀念飲料，兩人坐在窗邊一路聊到台北夜景亮燈。',
        liaoLine: '停車費我都付了，這場我請客剛剛好。',
        bingLine: '耶～下次去夜市換我買雞排補償你！'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '猜對今晚煙火試放方向',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1450, xp: 60, bondGain: 2,
            outcomeTitle: '猜中！獲贈觀景台禮券',
            desc: '兩人默契指向同一側，剛好遇上館方快閃有獎活動抱回大禮包！',
            liaoLine: '不愧是我們，方向感完全同步！',
            bingLine: '早說我騎車認路很準吧，快分紅～'
          },
          {
            bothMoney: 420, xp: 90, bondGain: 2,
            outcomeTitle: '猜錯方向卻遇見彩虹晚霞',
            desc: '雖然沒等到試放，但轉角意外看見粉橘色夕陽灑滿信義區，超值得！',
            liaoLine: '沒有煙火，這片晚霞好像更讚耶。',
            bingLine: '嗯！以後每年都要再來拍一次喔。'
          }
        ]
      }
    ]
  },
  {
    id: 'date_jiufen',
    tileIds: [4],
    title: '九份老街・山城紅燈籠芋圓約會',
    text: '霧氣緩緩飄過基隆山，紅燈籠一盞盞亮起，兩人在石階旁同時認出彼此的愛車。來一碗熱騰騰的手工芋圓吧！',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '燈籠海階梯牽手散步',
        summary: '各 +$850 · +50 XP · 默契 +1',
        bothMoney: 850, xp: 50, bondGain: 1,
        outcomeTitle: '神隱少女氛圍滿點！',
        desc: '趁著人潮空檔拍下超美背影照，老闆還熱情多送兩匙地瓜圓！',
        liaoLine: '走慢一點啦，霧氣配燈籠超像拍電影。',
        bingLine: '幫我抓好安全帽，等一下我要吃雙倍芋圓！'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '包場海景茶樓配芋圓',
        summary: '自己 -$550 · 雙方雙骰卡 ×1 · +80 XP · 默契 +2',
        selfCost: 550, bothItem: 'dice2', xp: 80, bondGain: 2,
        outcomeTitle: '茶香配山海能量滿格！',
        desc: '一邊吹山風喝熱高山茶，一邊規劃好下一站順風加速路線。',
        liaoLine: '看海喝茶太舒服，差點不想開車下山了。',
        bingLine: '謝謝請客～這張雙骰卡我們一起衝下一站！'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '挑戰盲猜芋圓口味',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1300, xp: 60, bondGain: 2,
            outcomeTitle: '全部答對！老闆招待伴手禮',
            desc: '芋頭、地瓜、抹茶通通秒猜中，老闆開心送出滿袋名產兌換券！',
            liaoLine: '吃貨的直覺果然從來不會出錯。',
            bingLine: '那當然，我平時夜市功課做很足的！'
          },
          {
            bothMoney: 380, xp: 90, bondGain: 2,
            outcomeTitle: '誤把紫薯猜成芋頭笑翻',
            desc: '雖然猜錯一顆，但兩人在茶樓笑到眼淚快掉出來，回憶無價！',
            liaoLine: '哈哈這個紫紫的真的長得超像嘛！',
            bingLine: '罰你下一碗全部幫我挑好地瓜圓～'
          }
        ]
      }
    ]
  },
  {
    id: 'date_jiaoxi',
    tileIds: [6],
    title: '礁溪溫泉・美人湯泡腳暖心時光',
    text: '開／騎過雪山與北宜累了一整天，兩人居然同時停進礁溪溫泉廣場！先一起泡泡碳酸氫鈉美人湯放鬆一下吧。',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '並排泡腳拍蒸汽暖照',
        summary: '各 +$800 · +50 XP · 默契 +1',
        bothMoney: 800, xp: 50, bondGain: 1,
        outcomeTitle: '暖呼呼充飽電！',
        desc: '腳丫暖起來瞬間忘記旅途疲勞，還分享了一杯冰涼溫泉番茄汁。',
        liaoLine: '哇，開長途後泡腳真的整個人活過來。',
        bingLine: '吹了一整路風，現在超級療癒～'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '升級溫泉蛋＋雙人足湯券',
        summary: '自己 -$500 · 對方 +$700 · 雙方 +80 XP · 默契 +2',
        selfCost: 500, otherMoney: 700, xp: 80, bondGain: 2,
        outcomeTitle: '溫泉蛋配蔥油餅太享受！',
        desc: '貼心多買幾顆半熟溫泉蛋和熱毛巾，旅伴心情好到飛起來。',
        liaoLine: '小心燙喔，這顆流心最漂亮的留給你。',
        bingLine: '欸突然這麼溫柔，我會加倍珍惜的啦！'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '溫泉魚咬腳挑戰賽',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothItem: 'tollFree', xp: 60, bondGain: 2,
            outcomeTitle: '淡定撐過三分鐘！獲贈通行券',
            desc: '兩人笑歸笑居然同時撐完挑戰，老闆笑稱太有默契，送出免過路費卡！',
            liaoLine: '剛開始超級癢，幸好有你一起撐住。',
            bingLine: '我的腳應該比較受小魚歡迎吧哈哈！'
          },
          {
            bothMoney: 420, xp: 90, bondGain: 2,
            outcomeTitle: '兩秒同時彈腳笑成一團',
            desc: '小魚一靠近兩人同時大叫把腳抽出來，全場遊客都被逗笑了！',
            liaoLine: '這比被土狗追還刺激耶！',
            bingLine: '哈哈哈不准把剛才那段影片發給別人！'
          }
        ]
      }
    ]
  },
  {
    id: 'date_brown',
    tileIds: [13],
    title: '伯朗大道・稻浪單車並肩漫遊',
    text: '筆直的田間小路沒有半根電線桿，金黃稻浪在微風中翻滾。Civic 11 和黑 150 同時停在入口，一起換騎協力車兜風吧！',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '稻田邊拍陽光跳躍照',
        summary: '各 +$900 · +50 XP · 默契 +1',
        bothMoney: 900, xp: 50, bondGain: 1,
        outcomeTitle: '青春感爆棚明信片！',
        desc: '藍天配翠綠稻海怎麼拍都零死角，兩人連拍十幾張都捨不得刪。',
        liaoLine: '預備——三、二、一，跳！哇這張超帥！',
        bingLine: '這次真的沒拍歪耶，你攝影技術進步了喔～'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '請吃池上便當＋電動敞篷車',
        summary: '自己 -$600 · 雙方雙骰卡 ×1 · +80 XP · 默契 +2',
        selfCost: 600, bothItem: 'dice2', xp: 80, bondGain: 2,
        outcomeTitle: '台東慢活 VIP 旅程！',
        desc: '木片池上便當香氣撲鼻，不用流汗踩踏板直接輕鬆繞完稻田！',
        liaoLine: '坐車吹風吃便當才是環島正確打開方式。',
        bingLine: '耶～雞腿便當好好吃，等一下換我幫你剝橘子！'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '尋找隱藏版幸運大樹',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1350, xp: 60, bondGain: 2,
            outcomeTitle: '發現秘境攝影點獲小紅包！',
            desc: '剛好遇上在地農會取材徵稿，兩人的單車剪影照當場被買下授權！',
            liaoLine: '我們隨手拍居然也能賺到旅費！',
            bingLine: '這叫旅遊界的天生模特兒懂不懂～'
          },
          {
            bothMoney: 400, xp: 90, bondGain: 2,
            outcomeTitle: '騎錯小路卻遇到超萌小牛',
            desc: '雖然多繞了一大圈，但路邊牧場的小牛探頭看兩人，可愛度爆表！',
            liaoLine: '繞遠路果然藏著最可愛的驚喜。',
            bingLine: '下次還想跟你一起把花東每條小路都騎完！'
          }
        ]
      }
    ]
  },
  {
    id: 'date_kenting',
    tileIds: [19, 20],
    title: '南國墾丁・海風與燈塔日落',
    text: '陽光、白沙、純白鵝鑾鼻燈塔配上一望無際的藍海！兩人在國境之南再度同格相遇，怎能不來場熱帶小約會？',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '海邊夕陽愛心剪影',
        summary: '各 +$900 · +50 XP · 默契 +1',
        bothMoney: 900, xp: 50, bondGain: 1,
        outcomeTitle: '南國日落超級浪漫！',
        desc: '金紅色餘暉染滿整個海平面，浪聲替這段環島日記按下最溫柔的節拍。',
        liaoLine: '南台灣的天氣真的無敵，看夕陽看到發呆。',
        bingLine: '海風吹得頭髮亂七八糟，但跟你一起就很開心！'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '請喝芒果冰沙＋墨鏡情侶款',
        summary: '自己 -$600 · 對方 +$800 · 雙方 +80 XP · 默契 +2',
        selfCost: 600, otherMoney: 800, xp: 80, bondGain: 2,
        outcomeTitle: '消暑度假風全開！',
        desc: '冰涼芒果冰沙配新墨鏡，兩人在墾丁大街走路都有風。',
        liaoLine: '太陽這麼烈，這杯最大的給你先喝一口！',
        bingLine: '哇超甜超冰！戴墨鏡拍照簡直巨星出場～'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '沙灘套圈圈默契對決',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1500, xp: 60, bondGain: 2,
            outcomeTitle: '連中三圈！抱回最大獎玩偶',
            desc: '兩人一左一右同時套中頭獎格子，攤位老闆傻眼直呼情侶加成太誇張！',
            liaoLine: '手感來了連落山風都幫我們吹進去！',
            bingLine: '太強了吧！這隻玩偶要放在你的 Civic 後座！'
          },
          {
            bothMoney: 380, xp: 90, bondGain: 2,
            outcomeTitle: '全數落空獲贈可愛貝殼吊飾',
            desc: '雖然沒套中大獎，但兩人互相嘲笑姿勢歪掉，還是拿了可愛紀念品。',
            liaoLine: '一定是海風太大把我的圈圈吹歪了啦！',
            bingLine: '少來～明明你剛剛丟超偏哈哈！'
          }
        ]
      }
    ]
  },
  {
    id: 'date_kaohsiung',
    tileIds: [22, 23],
    title: '港都高雄・旋轉橋與蓮池潭散步',
    text: '高雄港的微風吹過紅磚倉庫與蓮池潭雙塔，兩台愛車不約而同停在同一格！正好一起欣賞大港橋緩緩旋轉。',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '港邊看大港橋旋轉合影',
        summary: '各 +$900 · +50 XP · 默契 +1',
        bothMoney: 900, xp: 50, bondGain: 1,
        outcomeTitle: '港都電影海報誕生！',
        desc: '白色橋身配藍天白雲倒映港灣，逛完再去龍虎塔討個平安好彩頭。',
        liaoLine: '記住口訣喔，龍口進、虎口出，好運通通來！',
        bingLine: '有你陪我逛港邊，今天一整天運氣肯定超好。'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '搭渡輪吃大碗公冰＋海鮮',
        summary: '自己 -$600 · 雙方免過路費卡 ×1 · +80 XP · 默契 +2',
        selfCost: 600, bothItem: 'tollFree', xp: 80, bondGain: 2,
        outcomeTitle: '熱血港都美食補給站！',
        desc: '海風配冰沙再逛完駁二文創小店，旅途好心情一路飆升！',
        liaoLine: '高雄的冰沙份量真的沒在客氣，兩人分剛好。',
        bingLine: '還順便拿到免過路費卡，太賺啦～'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '龍虎塔開運求籤小遊戲',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1400, xp: 60, bondGain: 2,
            outcomeTitle: '雙雙抽到「上上大吉」！',
            desc: '籤詩寫著「旅途平安、財源廣進」，立刻收到觀光活動好運獎金！',
            liaoLine: '果然乖乖龍進虎出很靈驗！',
            bingLine: '快把籤詩夾進收集冊當護身符！'
          },
          {
            bothMoney: 420, xp: 90, bondGain: 2,
            outcomeTitle: '抽到「慢遊為貴・多陪對方」',
            desc: '雖然不是發財籤，但兩人看了忍不住相視而笑，乾脆牽手慢慢散步。',
            liaoLine: '聽見沒？籤詩叫我不要開太快，要多陪你。',
            bingLine: '好喔～那我的黑 150 也乖乖放慢速度！'
          }
        ]
      }
    ]
  },
  {
    id: 'date_tainan',
    tileIds: [25, 26],
    title: '府城台南・古蹟與夜市大胃王',
    text: '紅磚古蹟的夕陽配上「大大武花」的熱鬧旗海！兩人在台南同格巧遇，這場府城美食約會絕對不能錯過。',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '赤崁樓紅磚牆甜蜜打卡',
        summary: '各 +$850 · +50 XP · 默契 +1',
        bothMoney: 850, xp: 50, bondGain: 1,
        outcomeTitle: '古都微糖浪漫時光！',
        desc: '順便點了台南微甜飲品解渴，連飲料都充滿甜甜的戀愛味道。',
        liaoLine: '台南空氣聞起來都是香甜的耶！',
        bingLine: '你點全糖我點微糖，中和起來剛剛好～'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '牛肉湯＋夜市一條龍請客',
        summary: '自己 -$650 · 對方 +$900 · 雙方 +80 XP · 默契 +2',
        selfCost: 650, otherMoney: 900, xp: 80, bondGain: 2,
        outcomeTitle: '府城美食大滿貫！',
        desc: '從溫體牛肉湯吃到棺材板與拔絲地瓜，兩人都撐到捧肚子笑不停。',
        liaoLine: '今晚不用減肥了，台南好吃的東西太多啦！',
        bingLine: '太幸福了吧！你是最棒的台南導遊～'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '挑戰台南美食口訣默契答',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothItem: 'dice2', xp: 65, bondGain: 2,
            outcomeTitle: '答出「大大武花大武花」全中！',
            desc: '攤主一聽兩人異口同聲唸對口訣，驚喜贈送加碼雙骰旅行好禮！',
            liaoLine: '星期幾開哪間夜市，我早就倒背如流！',
            bingLine: '耶～多虧我們平時最愛逛夜市！'
          },
          {
            bothMoney: 450, xp: 90, bondGain: 2,
            outcomeTitle: '唸成「武大郎花花」笑瘋攤主',
            desc: '一個唸快一個搶拍結果大舌頭，攤主笑翻順便多塞幾顆地瓜球！',
            liaoLine: '哈哈不要急著搶答，嘴都打結啦！',
            bingLine: '管他的，地瓜球好吃才是最重要的！'
          }
        ]
      }
    ]
  },
  {
    id: 'date_mountain',
    tileIds: [27, 29],
    title: '山湖秘境・雲海茶香慢約會',
    text: '高山霧氣、紅色小火車與碧綠湖面交織成明信片風景！兩人在這裡放慢油門與節奏，好好享受一段安靜美好的雙人時光。',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '湖畔／鐵道邊並肩看雲海',
        summary: '各 +$900 · +50 XP · 默契 +1',
        bothMoney: 900, xp: 50, bondGain: 1,
        outcomeTitle: '森林系滿分合照！',
        desc: '空氣中都是檜木與紅茶清香，每一張照片都像療癒系旅遊廣告。',
        liaoLine: '深呼吸一口氣，感覺煩惱全部吹散了。',
        bingLine: '以後有空我們每年都要安排一趟山林小旅行喔！'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '請喝阿薩姆紅茶配手做點心',
        summary: '自己 -$550 · 雙方免過路費卡 ×1 · +80 XP · 默契 +2',
        selfCost: 550, bothItem: 'tollFree', xp: 80, bondGain: 2,
        outcomeTitle: '山林下午茶能量滿點！',
        desc: '暖手紅茶配上湖風輕拂，老闆還貼心送了兩張沿途觀光優惠券。',
        liaoLine: '這杯紅茶回甘超順，我幫你多買一罐帶回家。',
        bingLine: '哇超貼心！這樣整路都不怕口渴了～'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '同步祈願好天氣',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1400, xp: 65, bondGain: 2,
            outcomeTitle: '雲層瞬間散開！金光灑滿山谷',
            desc: '剛許完願太陽就探出頭，剛好趕上最珍貴的黃金時刻還賺到旅拍獎金！',
            liaoLine: '哇快看！整片山谷突然亮起來了！',
            bingLine: '運氣也太好了吧，我們真的是晴男晴女組合！'
          },
          {
            bothMoney: 400, xp: 90, bondGain: 2,
            outcomeTitle: '小雨濛濛一起躲亭子喝熱茶',
            desc: '意外遇見一場高山午後陣雨，兩人並肩聽雨聲聊天反而超級浪漫。',
            liaoLine: '下雨也沒關係，躲在一起喝熱茶更舒服。',
            bingLine: '對啊～放慢步調才叫真正的環島旅行！'
          }
        ]
      }
    ]
  },

  // ── 6 個區域與特殊格通用約會情境（涵蓋其餘全部地塊） ──
  {
    id: 'date_north',
    regions: ['north'],
    title: '北台灣漫遊・街角咖啡與散步',
    text: '難得在北台灣同一站停下來！把 Civic 11 和黑 150 並排停好，找間溫馨老街小店坐下來歇歇腳。',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '老街招牌下輕鬆自拍',
        summary: '各 +$750 · +50 XP · 默契 +1',
        bothMoney: 750, xp: 50, bondGain: 1,
        outcomeTitle: '都市小確幸紀錄完成！',
        desc: '買了兩杯手沖咖啡與在地點心，替北台灣行程留下可愛注記。',
        liaoLine: '這家街角咖啡意外好喝，記進口袋名單！',
        bingLine: '嗯～等一下還可以順便逛逛旁邊的文創小店。'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '請客雙人點心盤與飲料',
        summary: '自己 -$500 · 對方 +$650 · 雙方 +80 XP · 默契 +2',
        selfCost: 500, otherMoney: 650, xp: 80, bondGain: 2,
        outcomeTitle: '甜點補血雙人滿分！',
        desc: '分享一塊溫熱蛋糕，順便討論下一段海岸線怎麼走最順。',
        liaoLine: '最後一口草莓給你吃～',
        bingLine: '算你識相！下次輪到我請你喝珍奶！'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '老街轉蛋機一發入魂',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1300, xp: 60, bondGain: 2,
            outcomeTitle: '轉出稀有台灣地標隱藏款！',
            desc: '沒想到一抽就中金色限量款，路過收藏迷當場高價交換！',
            liaoLine: '我們今天手氣旺到可以去買樂透了吧！',
            bingLine: '太誇張啦，快把好運留到下一局！'
          },
          {
            bothMoney: 360, xp: 90, bondGain: 2,
            outcomeTitle: '轉到一模一樣的情侶款',
            desc: '兩人笑翻居然連續轉到同一隻可愛小柴犬，一人掛一隻超剛好！',
            liaoLine: '一隻放車鑰匙，一隻給你掛機車！',
            bingLine: '可愛爆了～完全是命中注定的一對。'
          }
        ]
      }
    ]
  },
  {
    id: 'date_east',
    regions: ['east'],
    title: '花東海岸・太平洋兜風巧遇',
    text: '藍色太平洋一路相伴！水泥灰 Civic 11 和黑 150 居然在同一個東部景點會合，快一起停下來聽聽海浪聲。',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '湛藍海平線前雙人比耶',
        summary: '各 +$800 · +50 XP · 默契 +1',
        bothMoney: 800, xp: 50, bondGain: 1,
        outcomeTitle: '太平洋蔚藍系回憶！',
        desc: '乾淨的海風與層次分明的藍海，把兩人的笑容襯得格外明亮。',
        liaoLine: '花東的藍天怎麼拍都像套了濾鏡耶。',
        bingLine: '這張我要傳回家炫耀我們玩得多開心！'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '買現切水果＋冰飲消暑',
        summary: '自己 -$500 · 雙方雙骰卡 ×1 · +80 XP · 默契 +2',
        selfCost: 500, bothItem: 'dice2', xp: 80, bondGain: 2,
        outcomeTitle: '東岸公路元氣滿格！',
        desc: '吃飽喝足心情大好，還順便獲贈下一段環島加速雙骰卡！',
        liaoLine: '吃點冰西瓜，等一下沿著海線繼續衝。',
        bingLine: '好啊，你開前面幫我看海景喔！'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '海邊疊石頭祈願挑戰',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1350, xp: 60, bondGain: 2,
            outcomeTitle: '七顆石頭一次站穩不倒！',
            desc: '兩人默契輪流放石頭居然疊成一座小塔，引來旁邊遊客鼓掌歡呼！',
            liaoLine: '我的平衡感配你的細心，無敵組合！',
            bingLine: '許個願：下次再一起環島吃遍台灣！'
          },
          {
            bothMoney: 380, xp: 90, bondGain: 2,
            outcomeTitle: '第三顆就嘩啦啦倒光',
            desc: '兩個人相視大笑乾脆改去撿心形石頭拍照，一樣超級滿足！',
            liaoLine: '沒關係，這一定是太平洋的海風在鬧脾氣。',
            bingLine: '哈哈至少這顆愛心石頭超標準的！'
          }
        ]
      }
    ]
  },
  {
    id: 'date_south',
    regions: ['south'],
    title: '熱帶南台灣・冰品與海風約會',
    text: '南台灣的陽光熱情又燦爛！兩人在同一站遇見彼此，趕快找間涼爽的冰店或古厝蔭下聊聊天。',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '陽光街角墨鏡雙人拍',
        summary: '各 +$800 · +50 XP · 默契 +1',
        bothMoney: 800, xp: 50, bondGain: 1,
        outcomeTitle: '南國夏日大片完成！',
        desc: '耀眼日光加上俏皮表情，收集冊裡又多了一張超高能量合照。',
        liaoLine: '這張陽光打超剛好，帥度直接加十分。',
        bingLine: '好啦我們兩個都是主角，分不出勝負～'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '大方請吃綠豆蒜／芒果挫冰',
        summary: '自己 -$500 · 對方 +$700 · 雙方 +80 XP · 默契 +2',
        selfCost: 500, otherMoney: 700, xp: 80, bondGain: 2,
        outcomeTitle: '透心涼甜蜜加倍！',
        desc: '一口挫冰消散所有暑氣，邊吃邊笑討論等一下還要吃哪攤。',
        liaoLine: '我把黑糖多淋了一圈，是不是超懂你？',
        bingLine: '超懂！這碗根本一百分滿分！'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '抽一支南國幸運冰棒',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1350, xp: 60, bondGain: 2,
            outcomeTitle: '雙雙咬出「再來一支」中獎！',
            desc: '兩個人同一秒驚呼看冰棒棍，連店長都驚呆加送觀光獎勵金！',
            liaoLine: '這機率也太神奇了吧！',
            bingLine: '太棒啦，我們果然是超級幸運組！'
          },
          {
            bothMoney: 380, xp: 90, bondGain: 2,
            outcomeTitle: '冰棒沒中卻抽到溫馨金句',
            desc: '木棒上寫著「一起吃的冰最甜」，兩人拍了照留作紀念。',
            liaoLine: '好吧，這句話說得挺有道理的。',
            bingLine: '甜滋滋的，比再來一支還讓人開心！'
          }
        ]
      }
    ]
  },
  {
    id: 'date_west',
    regions: ['west'],
    title: '雲嘉南漫遊・人情味小吃約會',
    text: '西海岸的黃昏特別溫暖，兩台愛車在同一座城鎮停靠，空氣裡飄著滿滿古早味美食香氣！',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '古早味招牌前打卡紀錄',
        summary: '各 +$780 · +50 XP · 默契 +1',
        bothMoney: 780, xp: 50, bondGain: 1,
        outcomeTitle: '人情味滿分明信片！',
        desc: '熱情阿姨還主動幫忙找角度，送兩人一句「感情真好喔」！',
        liaoLine: '阿姨眼光真好，還知道要幫我們抓好光線。',
        bingLine: '嘻嘻被誇獎心情瞬間超好～'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '掃街請吃人氣伴手禮',
        summary: '自己 -$500 · 對方 +$680 · 雙方 +80 XP · 默契 +2',
        selfCost: 500, otherMoney: 680, xp: 80, bondGain: 2,
        outcomeTitle: '戰利品滿滿滿載而歸！',
        desc: '蝦餅、甜點、飲品提了兩大袋，車廂跟機車腳踏板都快裝不下。',
        liaoLine: '沒關係， Civic 後車廂很大，全塞進來！',
        bingLine: '耶～太棒了，回程路上不怕嘴饞了！'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '老闆加菜猜謎挑戰',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1320, xp: 60, bondGain: 2,
            outcomeTitle: '在地冷知識答對拿紅包！',
            desc: '兩人互相提醒答案一舉答對，老店老闆豪氣送上滿桌試吃與優惠！',
            liaoLine: '幸好有你剛剛小聲提示那兩個字！',
            bingLine: '團隊合作當然是天下無敵的啦！'
          },
          {
            bothMoney: 380, xp: 90, bondGain: 2,
            outcomeTitle: '默契答出同一個搞笑答案',
            desc: '雖然答錯但兩人答案一模一樣，全桌客人忍不住鼓掌笑開懷！',
            liaoLine: '我們怎麼連誤會的方向都完全一樣？',
            bingLine: '這叫心有靈犀，只是剛好沒答對而已～'
          }
        ]
      }
    ]
  },
  {
    id: 'date_central',
    regions: ['central'],
    title: '中彰投慢旅・夜市與湖畔時光',
    text: '不快不慢的中台灣節奏最舒服！兩人在台中周邊同格相遇，快趁傍晚微涼一起吃吃喝喝拍美照。',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '湖畔／商圈霓虹雙人自拍',
        summary: '各 +$800 · +50 XP · 默契 +1',
        bothMoney: 800, xp: 50, bondGain: 1,
        outcomeTitle: '中台灣暖心打卡成功！',
        desc: '順便買了一人一杯清爽果茶，把整條街的可愛氣氛都打包進相簿。',
        liaoLine: '每次來台中都覺得特別放鬆好逛。',
        bingLine: '真的～吃飽還可以慢慢散步消食！'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '請吃爆漿蛋餅＋地瓜球',
        summary: '自己 -$500 · 雙方雙骰卡 ×1 · +80 XP · 默契 +2',
        selfCost: 500, bothItem: 'dice2', xp: 80, bondGain: 2,
        outcomeTitle: '小吃能量雙倍補滿！',
        desc: '排隊名店剛出爐香酥到不行，兩人瞬間充滿繼續環島的幹勁！',
        liaoLine: '趁熱快吃，這包地瓜球剛炸起鍋！',
        bingLine: '唔～超 Q 彈，吃完我可以再跑三格！'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '夜市射氣球雙人協力',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothMoney: 1380, xp: 60, bondGain: 2,
            outcomeTitle: '神準清空一排！帶走大獎',
            desc: '兩人一個穩控、一個補槍居然射破全部氣球，收穫滿滿驚喜獎金！',
            liaoLine: '喔喔喔剛剛最後那一發簡直神射！',
            bingLine: '耶～擊掌！今晚夜市戰績超輝煌！'
          },
          {
            bothMoney: 380, xp: 90, bondGain: 2,
            outcomeTitle: '擦邊氣球晃半天不破笑翻',
            desc: '氣球頑強晃來晃去笑到兩人手抖，老闆佛心多送兩顆安慰獎。',
            liaoLine: '這氣球一定偷練過閃避技能啦！',
            bingLine: '哈哈沒關係，跟你一起玩超舒壓的～'
          }
        ]
      }
    ]
  },
  {
    id: 'date_special',
    regions: ['special'],
    title: '旅途奇遇・剛好同一秒轉進休息站',
    text: '真是太巧啦！不論是起點、機會格還是新聞站，水泥灰 Civic 11 跟黑色 150 竟然又停在同一個位置！',
    options: [
      {
        tag: '甜蜜合照', tone: 'sweet',
        label: '休息站愛車並排大合照',
        summary: '各 +$780 · +50 XP · 默契 +1',
        bothMoney: 780, xp: 50, bondGain: 1,
        outcomeTitle: '雙車環島默契紀念！',
        desc: '把兩台代表座駕一起收進鏡頭，順便檢查一下胎壓與油量再出發。',
        liaoLine: 'Civic 跟黑 150 停在一起意外超搭耶！',
        bingLine: '拍好看一點，我們都是這趟旅程的主角～'
      },
      {
        tag: '大方請客', tone: 'treat',
        label: '請喝超商咖啡與熱茶點',
        summary: '自己 -$500 · 對方 +$680 · 雙方 +80 XP · 默契 +2',
        selfCost: 500, otherMoney: 680, xp: 80, bondGain: 2,
        outcomeTitle: '補給完成安心上路！',
        desc: '暖心飲料握在手裡，互相叮嚀下一段路注意安全不要開太快。',
        liaoLine: '提神一下，遇到轉彎記得減速喔。',
        bingLine: '收到！你也要開穩穩的，終點見～'
      },
      {
        tag: '默契驚喜', tone: 'surprise',
        label: '盲選下一站幸運飲料',
        summary: '隨機雙人驚喜 · 默契 +2',
        surprisePool: [
          {
            bothItem: 'tollFree', xp: 60, bondGain: 2,
            outcomeTitle: '一轉身挑中完全同一款！',
            desc: '連口味都一模一樣，幸運之神眷顧兩人各獲得一張免過路費卡！',
            liaoLine: '不會吧，我拿的跟你手上竟然同一瓶！',
            bingLine: '這叫環島默契滿分，不愧是我們～'
          },
          {
            bothMoney: 380, xp: 90, bondGain: 2,
            outcomeTitle: '一個拿甜一個拿酸乾杯交換',
            desc: '交換喝了一口反而覺得雙倍驚喜，充滿元氣繼續下一段冒險！',
            liaoLine: '欸你那瓶喝起來意外不錯耶，換一半！',
            bingLine: '好呀，那我們一起把環島地圖跑完吧！'
          }
        ]
      }
    ]
  }
];

export function pickDateScenario(tile) {
  let matched = null;
  if (tile && typeof tile.id === 'number') {
    matched = DATE_EVENTS.filter((e) => Array.isArray(e.tileIds) && e.tileIds.includes(tile.id));
  }
  if ((!matched || matched.length === 0) && tile && tile.region) {
    matched = DATE_EVENTS.filter((e) => Array.isArray(e.regions) && e.regions.includes(tile.region));
  }
  const pool = matched && matched.length > 0 ? matched : DATE_EVENTS;
  const tpl = pool[Math.floor(Math.random() * pool.length)];
  return {
    ...JSON.parse(JSON.stringify(tpl)),
    tileId: tile?.id ?? null,
    tileName: tile?.name || '台灣環島路'
  };
}
