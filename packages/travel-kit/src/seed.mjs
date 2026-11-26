// Existing source-attributed photographs and project-generated regional illustrations.
// Bundlers rewrite each `new URL(..., import.meta.url)` for the browser. Server
// runtimes such as Cloudflare Workers may not expose a resolvable module URL;
// there the server supplies `assetBaseUrl` and `src` stays null.
const assetSrc = resolve => { try { return resolve().href; } catch { return null; } };
export const seedCatalog = {
  "schemaVersion": 1,
  "regions": [
    {
      "id": "yunnan",
      "name": "云南",
      "kind": "province",
      "parentId": null
    },
    {
      "id": "guangdong",
      "name": "广东",
      "kind": "province",
      "parentId": null
    },
    {
      "id": "guangxi",
      "name": "广西",
      "kind": "province",
      "parentId": null
    },
    {
      "id": "kunming",
      "name": "昆明",
      "kind": "city",
      "parentId": "yunnan"
    },
    {
      "id": "dali",
      "name": "大理",
      "kind": "city",
      "parentId": "yunnan"
    },
    {
      "id": "lijiang",
      "name": "丽江",
      "kind": "city",
      "parentId": "yunnan"
    },
    {
      "id": "zhuhai",
      "name": "珠海",
      "kind": "city",
      "parentId": "guangdong"
    },
    {
      "id": "zhaoqing",
      "name": "肇庆",
      "kind": "city",
      "parentId": "guangdong"
    },
    {
      "id": "huizhou",
      "name": "惠州",
      "kind": "city",
      "parentId": "guangdong"
    },
    {
      "id": "yangshuo",
      "name": "阳朔",
      "kind": "city",
      "parentId": "guangxi"
    },
    {
      "id": "beihai",
      "name": "北海",
      "kind": "city",
      "parentId": "guangxi"
    }
  ],
  "cards": [
    {
      "id": "kunming-cuihu",
      "placeId": "mango:kunming-cuihu",
      "name": "翠湖公园",
      "title": "翠湖公园",
      "cityName": "昆明",
      "cityId": "kunming",
      "provinceId": "yunnan",
      "assetId": "photo-kunming-cuihu",
      "aliases": [
        "翠湖公园"
      ],
      "description": "昆明城中心的湖，绕湖散步、看游船都很惬意。",
      "tags": [
        "云南",
        "慢旅行",
        "昆明"
      ]
    },
    {
      "id": "kunming-dianchi",
      "placeId": "mango:kunming-dianchi",
      "name": "滇池",
      "title": "滇池",
      "cityName": "昆明",
      "cityId": "kunming",
      "provinceId": "yunnan",
      "assetId": "photo-kunming-dianchi",
      "aliases": [
        "滇池"
      ],
      "description": "昆明南边的高原湖泊，沿岸走走、吹吹湖风；冬天常有红嘴鸥。",
      "tags": [
        "云南",
        "慢旅行",
        "昆明"
      ]
    },
    {
      "id": "dali-erhai",
      "placeId": "mango:dali-erhai",
      "name": "洱海",
      "title": "洱海",
      "cityName": "大理",
      "cityId": "dali",
      "provinceId": "yunnan",
      "assetId": "photo-dali-erhai",
      "aliases": [
        "洱海"
      ],
      "description": "大理旁的高原湖泊，蓝天下沿湖散步很舒服。",
      "tags": [
        "云南",
        "慢旅行",
        "大理"
      ]
    },
    {
      "id": "dali-old-town",
      "placeId": "mango:dali-old-town",
      "name": "大理古城",
      "title": "大理古城",
      "cityName": "大理",
      "cityId": "dali",
      "provinceId": "yunnan",
      "assetId": "photo-dali-old-town",
      "aliases": [
        "大理古城"
      ],
      "description": "城门、老街和小店，适合随意逛上半天。",
      "tags": [
        "云南",
        "慢旅行",
        "大理"
      ]
    },
    {
      "id": "lijiang-baisha",
      "placeId": "mango:lijiang-baisha",
      "name": "白沙古镇",
      "title": "白沙古镇",
      "cityName": "丽江",
      "cityId": "lijiang",
      "provinceId": "yunnan",
      "assetId": "photo-lijiang-baisha",
      "aliases": [
        "白沙古镇"
      ],
      "description": "丽江城北的安静古镇，石板巷和纳西族老房子。",
      "tags": [
        "云南",
        "慢旅行",
        "丽江"
      ]
    },
    {
      "id": "lijiang-old-town",
      "placeId": "mango:lijiang-old-town",
      "name": "丽江古城",
      "title": "丽江古城",
      "cityName": "丽江",
      "cityId": "lijiang",
      "provinceId": "yunnan",
      "assetId": "photo-lijiang-old-town",
      "aliases": [
        "丽江古城"
      ],
      "description": "水道穿城而过，夜里的灯火最好看。",
      "tags": [
        "云南",
        "慢旅行",
        "丽江"
      ]
    },
    {
      "id": "zhuhai",
      "placeId": "mango:zhuhai",
      "name": "香炉湾",
      "title": "香炉湾的海风",
      "cityName": "珠海",
      "cityId": "zhuhai",
      "provinceId": "guangdong",
      "assetId": "photo-zhuhai",
      "aliases": [
        "香炉湾"
      ],
      "description": "珠海的海边，沿着情侣路吹海风散步。",
      "tags": [
        "海边",
        "散步",
        "城市",
        "放松"
      ]
    },
    {
      "id": "zhaoqing",
      "placeId": "mango:zhaoqing",
      "name": "星湖",
      "title": "星湖边的慢日子",
      "cityName": "肇庆",
      "cityId": "zhaoqing",
      "provinceId": "guangdong",
      "assetId": "photo-zhaoqing",
      "aliases": [
        "星湖"
      ],
      "description": "肇庆的湖光山色，湖边散步很放松。",
      "tags": [
        "湖边",
        "山水",
        "散步",
        "放松"
      ]
    },
    {
      "id": "huizhou",
      "placeId": "mango:huizhou",
      "name": "惠州西湖",
      "title": "西湖边坐一下午",
      "cityName": "惠州",
      "cityId": "huizhou",
      "provinceId": "guangdong",
      "assetId": "photo-huizhou",
      "aliases": [
        "惠州西湖"
      ],
      "description": "城里的一片湖，适合坐下来慢慢待一个下午。",
      "tags": [
        "湖边",
        "城市",
        "散步",
        "放松"
      ]
    },
    {
      "id": "yangshuo",
      "placeId": "mango:yangshuo",
      "name": "遇龙河",
      "title": "把下午留给山水",
      "cityName": "阳朔",
      "cityId": "yangshuo",
      "provinceId": "guangxi",
      "assetId": "photo-yangshuo",
      "aliases": [
        "遇龙河"
      ],
      "description": "阳朔的田园山水，沿河骑车或坐竹筏都好。",
      "tags": [
        "河边",
        "山水",
        "乡野",
        "放松"
      ]
    },
    {
      "id": "beihai",
      "placeId": "mango:beihai",
      "name": "北海银滩",
      "title": "银滩上，什么也不赶",
      "cityName": "北海",
      "cityId": "beihai",
      "provinceId": "guangxi",
      "assetId": "photo-beihai",
      "aliases": [
        "北海银滩"
      ],
      "description": "细白的沙滩和海，什么也不用赶。",
      "tags": [
        "海边",
        "沙滩",
        "放松"
      ]
    },
    {
      "id": "kunming-kunming-old",
      "placeId": "mango:kunming-kunming-old",
      "name": "昆明老街",
      "title": "昆明老街",
      "cityName": "昆明",
      "cityId": "kunming",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "昆明老街"
      ],
      "description": "昆明的老街区，老房子和小吃店。",
      "tags": [
        "云南",
        "昆明"
      ]
    },
    {
      "id": "kunming-dianchi-dam",
      "placeId": "mango:kunming-dianchi-dam",
      "name": "海埂大坝",
      "title": "海埂大坝",
      "cityName": "昆明",
      "cityId": "kunming",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "海埂大坝"
      ],
      "description": "滇池边的长堤，看湖、看海鸥的好地方。",
      "tags": [
        "云南",
        "昆明"
      ]
    },
    {
      "id": "kunming-ethnic-village",
      "placeId": "mango:kunming-ethnic-village",
      "name": "云南民族村",
      "title": "云南民族村",
      "cityName": "昆明",
      "cityId": "kunming",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "云南民族村"
      ],
      "description": "集中展示云南各民族村寨和风俗的园区。",
      "tags": [
        "云南",
        "昆明"
      ]
    },
    {
      "id": "dali-erhai-longkan",
      "placeId": "mango:dali-erhai-longkan",
      "name": "龙龛码头",
      "title": "龙龛码头",
      "cityName": "大理",
      "cityId": "dali",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "龙龛码头"
      ],
      "description": "洱海西岸的小码头，很多人来这里看日出。",
      "tags": [
        "云南",
        "大理"
      ]
    },
    {
      "id": "dali-erhai-caicun",
      "placeId": "mango:dali-erhai-caicun",
      "name": "才村码头",
      "title": "才村码头",
      "cityName": "大理",
      "cityId": "dali",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "才村码头"
      ],
      "description": "洱海西岸的码头，适合沿湖散步。",
      "tags": [
        "云南",
        "大理"
      ]
    },
    {
      "id": "dali-xizhou",
      "placeId": "mango:dali-xizhou",
      "name": "喜洲古镇",
      "title": "喜洲古镇",
      "cityName": "大理",
      "cityId": "dali",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "喜洲古镇"
      ],
      "description": "白族民居保存得很好的古镇，喜洲粑粑很有名。",
      "tags": [
        "云南",
        "大理"
      ]
    },
    {
      "id": "dali-zhoucheng",
      "placeId": "mango:dali-zhoucheng",
      "name": "周城村",
      "title": "周城村",
      "cityName": "大理",
      "cityId": "dali",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "周城村",
        "周城"
      ],
      "description": "白族扎染之乡，可以看看扎染手艺。",
      "tags": [
        "云南",
        "大理"
      ]
    },
    {
      "id": "lijiang-heilongtan",
      "placeId": "mango:lijiang-heilongtan",
      "name": "黑龙潭公园",
      "title": "黑龙潭公园",
      "cityName": "丽江",
      "cityId": "lijiang",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "黑龙潭公园",
        "黑龙潭"
      ],
      "description": "丽江古城北边的公园，能远望玉龙雪山。",
      "tags": [
        "云南",
        "丽江"
      ]
    },
    {
      "id": "lijiang-shuhe",
      "placeId": "mango:lijiang-shuhe",
      "name": "束河古镇",
      "title": "束河古镇",
      "cityName": "丽江",
      "cityId": "lijiang",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "束河古镇"
      ],
      "description": "比大研古城更安静的老镇，适合慢慢走。",
      "tags": [
        "云南",
        "丽江"
      ]
    },
    {
      "id": "lijiang-zhongyi-market",
      "placeId": "mango:lijiang-zhongyi-market",
      "name": "忠义市场",
      "title": "忠义市场",
      "cityName": "丽江",
      "cityId": "lijiang",
      "provinceId": "yunnan",
      "assetId": null,
      "aliases": [
        "忠义市场",
        "丽江古城-古城忠义市场"
      ],
      "description": "丽江本地人的菜市场，烟火气很足。",
      "tags": [
        "云南",
        "丽江"
      ]
    }
  ],
  "assets": [
    {
      "id": "photo-kunming-cuihu",
      "name": "翠湖公园",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "yunnan/kunming-cuihu.webp",
      "src": assetSrc(() => new URL("../assets/yunnan/kunming-cuihu.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "kunming"
      ],
      "placeId": "mango:kunming-cuihu",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:Southwest_part_of_Cuihu_Park,_Kunming_(20240214121712).jpg",
        "author": "N509FZ",
        "license": "CC BY-SA 4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
        "changes": "EXIF orientation normalized; proportional resize to longest edge 1600 px; WebP compression. No generative changes."
      },
      "note": "翠湖公园西南部，晴天湖面与游船。"
    },
    {
      "id": "photo-kunming-dianchi",
      "name": "滇池",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "yunnan/kunming-dianchi.webp",
      "src": assetSrc(() => new URL("../assets/yunnan/kunming-dianchi.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "kunming"
      ],
      "placeId": "mango:kunming-dianchi",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:Dianchi_Lake.jpg",
        "author": "JTren2006",
        "license": "CC BY-SA 4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
        "changes": "EXIF orientation normalized; proportional resize to longest edge 1600 px; WebP compression. No generative changes."
      },
      "note": "滇池湖畔的海鸥；海鸥具有季节性，不代表到访时一定可见。未核实具体岸段。"
    },
    {
      "id": "photo-dali-erhai",
      "name": "洱海",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "yunnan/dali-erhai.webp",
      "src": assetSrc(() => new URL("../assets/yunnan/dali-erhai.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "dali"
      ],
      "placeId": "mango:dali-erhai",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:Erhai_Lake_in_2023.jpg",
        "author": "Nishino Asuka",
        "license": "CC BY-SA 4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
        "changes": "EXIF orientation normalized; proportional resize to longest edge 1600 px; WebP compression. No generative changes."
      },
      "note": "洱海湖面与蓝天白云；未核实具体岸段，不声称为龙龛码头实拍。"
    },
    {
      "id": "photo-dali-old-town",
      "name": "大理古城",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "yunnan/dali-old-town.webp",
      "src": assetSrc(() => new URL("../assets/yunnan/dali-old-town.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "dali"
      ],
      "placeId": "mango:dali-old-town",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:Dali_Ancient_Town_20260220-7.jpg",
        "author": "ShuQizhe",
        "license": "CC BY-SA 4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
        "changes": "EXIF orientation normalized; proportional resize to longest edge 1600 px; WebP compression. No generative changes."
      },
      "note": "大理古城南城门。"
    },
    {
      "id": "photo-lijiang-baisha",
      "name": "白沙古镇",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "yunnan/lijiang-baisha.webp",
      "src": assetSrc(() => new URL("../assets/yunnan/lijiang-baisha.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "lijiang"
      ],
      "placeId": "mango:lijiang-baisha",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:Baisha_Old_Town_(20572649363).jpg",
        "author": "Luca Casartelli",
        "license": "CC BY-SA 2.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/2.0",
        "changes": "EXIF orientation normalized; proportional resize to longest edge 1600 px; WebP compression. No generative changes."
      },
      "note": "白沙古镇石巷与传统民居。"
    },
    {
      "id": "photo-lijiang-old-town",
      "name": "丽江古城",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "yunnan/lijiang-old-town.webp",
      "src": assetSrc(() => new URL("../assets/yunnan/lijiang-old-town.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "lijiang"
      ],
      "placeId": "mango:lijiang-old-town",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:Old_Town_of_Lijiang_(21183527932).jpg",
        "author": "Luca Casartelli",
        "license": "CC BY-SA 2.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/2.0",
        "changes": "EXIF orientation normalized; proportional resize to longest edge 1600 px; WebP compression. No generative changes."
      },
      "note": "丽江古城夜间灯光与水道。"
    },
    {
      "id": "photo-zhuhai",
      "name": "香炉湾",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "zhuhai.webp",
      "src": assetSrc(() => new URL("../assets/zhuhai.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "zhuhai"
      ],
      "placeId": "mango:zhuhai",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:珠海香炉湾_-_2026-05-10_03.jpg",
        "author": "瑞丽江的河水",
        "license": "CC BY-SA 4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0/",
        "changes": "Existing resized WebP, reused without alteration; attribution retained from project records."
      },
      "note": "珠海香炉湾沿海散步与休息；照片为香炉湾。"
    },
    {
      "id": "photo-zhaoqing",
      "name": "星湖",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "zhaoqing.webp",
      "src": assetSrc(() => new URL("../assets/zhaoqing.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "zhaoqing"
      ],
      "placeId": "mango:zhaoqing",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:七星岩往市区方向远眺.JPG",
        "author": "Jeffery Law",
        "license": "CC BY-SA 4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0/",
        "changes": "Existing resized WebP, reused without alteration; attribution retained from project records."
      },
      "note": "肇庆星湖的湖岸与山水；照片为星湖。"
    },
    {
      "id": "photo-huizhou",
      "name": "惠州西湖",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "huizhou.webp",
      "src": assetSrc(() => new URL("../assets/huizhou.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "huizhou"
      ],
      "placeId": "mango:huizhou",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:West_Lake_in_Huizhou.jpg",
        "author": "Chintunglee",
        "license": "CC BY-SA 4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0/",
        "changes": "Existing resized WebP, reused without alteration; attribution retained from project records."
      },
      "note": "惠州西湖湖畔与城市漫步；照片为惠州西湖。"
    },
    {
      "id": "photo-yangshuo",
      "name": "遇龙河",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "yangshuo.webp",
      "src": assetSrc(() => new URL("../assets/yangshuo.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "yangshuo"
      ],
      "placeId": "mango:yangshuo",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:Yulong_River_(26248491918).jpg",
        "author": "Rutger van der Maar",
        "license": "CC BY 2.0",
        "licenseUrl": "https://creativecommons.org/licenses/by/2.0/",
        "changes": "Existing resized WebP, reused without alteration; attribution retained from project records."
      },
      "note": "阳朔遇龙河沿岸山水；照片为遇龙河。"
    },
    {
      "id": "photo-beihai",
      "name": "北海银滩",
      "kind": "photo",
      "category": "place",
      "status": "ready",
      "path": "beihai.webp",
      "src": assetSrc(() => new URL("../assets/beihai.webp", import.meta.url)),
      "style": "photograph",
      "regionIds": [
        "beihai"
      ],
      "placeId": "mango:beihai",
      "attribution": {
        "sourceUrl": "https://commons.wikimedia.org/wiki/File:Beihai_Silver_Beach_%26_Gulf_of_Tonkin.jpg",
        "author": "PQ77wd",
        "license": "CC BY-SA 4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0/",
        "changes": "Existing resized WebP, reused without alteration; attribution retained from project records."
      },
      "note": "北海银滩海岸与沙滩；照片为银滩。"
    },
    {
      "id": "motif-wake",
      "name": "自然醒",
      "kind": "illustration",
      "category": "activity",
      "status": "ready",
      "path": "journey-motifs.png",
      "src": assetSrc(() => new URL("../assets/journey-motifs.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "sprite": {
        "columns": 4,
        "rows": 2,
        "index": 0
      },
      "attribution": {
        "sourceUrl": null,
        "author": "Existing project Image Gen asset",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "Original transparent sprite reused; render with cell clipping."
      }
    },
    {
      "id": "motif-coffee",
      "name": "咖啡与休息",
      "kind": "illustration",
      "category": "activity",
      "status": "ready",
      "path": "journey-motifs.png",
      "src": assetSrc(() => new URL("../assets/journey-motifs.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "sprite": {
        "columns": 4,
        "rows": 2,
        "index": 1
      },
      "attribution": {
        "sourceUrl": null,
        "author": "Existing project Image Gen asset",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "Original transparent sprite reused; render with cell clipping."
      }
    },
    {
      "id": "motif-stay",
      "name": "住宿",
      "kind": "illustration",
      "category": "activity",
      "status": "ready",
      "path": "journey-motifs.png",
      "src": assetSrc(() => new URL("../assets/journey-motifs.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "sprite": {
        "columns": 4,
        "rows": 2,
        "index": 2
      },
      "attribution": {
        "sourceUrl": null,
        "author": "Existing project Image Gen asset",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "Original transparent sprite reused; render with cell clipping."
      }
    },
    {
      "id": "motif-train",
      "name": "列车",
      "kind": "illustration",
      "category": "transport",
      "status": "ready",
      "path": "journey-motifs.png",
      "src": assetSrc(() => new URL("../assets/journey-motifs.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "sprite": {
        "columns": 4,
        "rows": 2,
        "index": 3
      },
      "transportMode": "train",
      "attribution": {
        "sourceUrl": null,
        "author": "Existing project Image Gen asset",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "Original transparent sprite reused; render with cell clipping."
      }
    },
    {
      "id": "motif-landscape",
      "name": "山丘树木",
      "kind": "illustration",
      "category": "decoration",
      "status": "ready",
      "path": "journey-motifs.png",
      "src": assetSrc(() => new URL("../assets/journey-motifs.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "sprite": {
        "columns": 4,
        "rows": 2,
        "index": 4
      },
      "attribution": {
        "sourceUrl": null,
        "author": "Existing project Image Gen asset",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "Original transparent sprite reused; render with cell clipping."
      }
    },
    {
      "id": "motif-water",
      "name": "水边",
      "kind": "illustration",
      "category": "decoration",
      "status": "ready",
      "path": "journey-motifs.png",
      "src": assetSrc(() => new URL("../assets/journey-motifs.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "sprite": {
        "columns": 4,
        "rows": 2,
        "index": 5
      },
      "attribution": {
        "sourceUrl": null,
        "author": "Existing project Image Gen asset",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "Original transparent sprite reused; render with cell clipping."
      }
    },
    {
      "id": "motif-meal",
      "name": "通用用餐",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "journey-motifs.png",
      "src": assetSrc(() => new URL("../assets/journey-motifs.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "sprite": {
        "columns": 4,
        "rows": 2,
        "index": 6
      },
      "attribution": {
        "sourceUrl": null,
        "author": "Existing project Image Gen asset",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "Original transparent sprite reused; render with cell clipping."
      }
    },
    {
      "id": "motif-map",
      "name": "地图",
      "kind": "illustration",
      "category": "decoration",
      "status": "ready",
      "path": "journey-motifs.png",
      "src": assetSrc(() => new URL("../assets/journey-motifs.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "sprite": {
        "columns": 4,
        "rows": 2,
        "index": 7
      },
      "attribution": {
        "sourceUrl": null,
        "author": "Existing project Image Gen asset",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "Original transparent sprite reused; render with cell clipping."
      }
    },
    {
      "id": "transport-walk",
      "name": "步行",
      "kind": "illustration",
      "category": "transport",
      "status": "ready",
      "path": "illustrations/20261030/transport-walk.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/transport-walk.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "通用交通方式示意，不代表实际运营商、班次或已购票。",
      "transportMode": "walk"
    },
    {
      "id": "transport-bicycle",
      "name": "骑行",
      "kind": "illustration",
      "category": "transport",
      "status": "ready",
      "path": "illustrations/20261030/transport-bicycle.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/transport-bicycle.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "通用交通方式示意，不代表实际运营商、班次或已购票。",
      "transportMode": "bicycle"
    },
    {
      "id": "transport-car",
      "name": "自驾",
      "kind": "illustration",
      "category": "transport",
      "status": "ready",
      "path": "illustrations/20261030/transport-car.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/transport-car.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "通用交通方式示意，不代表实际运营商、班次或已购票。",
      "transportMode": "car"
    },
    {
      "id": "transport-taxi",
      "name": "出租车",
      "kind": "illustration",
      "category": "transport",
      "status": "ready",
      "path": "illustrations/20261030/transport-taxi.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/transport-taxi.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "通用交通方式示意，不代表实际运营商、班次或已购票。",
      "transportMode": "taxi"
    },
    {
      "id": "transport-bus",
      "name": "公交",
      "kind": "illustration",
      "category": "transport",
      "status": "ready",
      "path": "illustrations/20261030/transport-bus.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/transport-bus.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "通用交通方式示意，不代表实际运营商、班次或已购票。",
      "transportMode": "bus"
    },
    {
      "id": "transport-metro",
      "name": "地铁",
      "kind": "illustration",
      "category": "transport",
      "status": "ready",
      "path": "illustrations/20261030/transport-metro.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/transport-metro.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "通用交通方式示意，不代表实际运营商、班次或已购票。",
      "transportMode": "metro"
    },
    {
      "id": "transport-flight",
      "name": "飞机",
      "kind": "illustration",
      "category": "transport",
      "status": "ready",
      "path": "illustrations/20261030/transport-flight.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/transport-flight.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "通用交通方式示意，不代表实际运营商、班次或已购票。",
      "transportMode": "flight"
    },
    {
      "id": "transport-ferry",
      "name": "轮渡",
      "kind": "illustration",
      "category": "transport",
      "status": "ready",
      "path": "illustrations/20261030/transport-ferry.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/transport-ferry.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [],
      "generic": true,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "通用交通方式示意，不代表实际运营商、班次或已购票。",
      "transportMode": "ferry"
    },
    {
      "id": "food-kunming-breakfast",
      "name": "昆明 · 小锅米线",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-kunming-breakfast.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-kunming-breakfast.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "kunming"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "小锅米线",
      "mealType": "breakfast",
      "factualSources": [
        {
          "title": "穿城过巷寻觅昆明非遗美食",
          "url": "https://news.cri.cn/n/20230411/97d6a6ad-1ac4-b665-122a-4034813aa27c.html",
          "publishedAt": "2023-04-11",
          "retrievedAt": "2026-10-30",
          "claim": "云南日报报道昆明小锅米线与官渡粑粑。"
        }
      ]
    },
    {
      "id": "food-kunming-main",
      "name": "昆明 · 宜良烤鸭",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-kunming-main.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-kunming-main.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "kunming"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "宜良烤鸭",
      "mealType": "main",
      "factualSources": [
        {
          "title": "云南·昆明“生态康养 农耕文化”体验之旅",
          "url": "https://zhuanti.mct.gov.cn/xczgshsh2023/ngfp/detail_xl/3782.html",
          "publishedAt": "2023-07-17",
          "retrievedAt": "2026-10-30",
          "claim": "文化和旅游部发布的昆明路线列出宜良烤鸭、宝洪茶。"
        }
      ]
    },
    {
      "id": "food-kunming-snack",
      "name": "昆明 · 官渡粑粑",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-kunming-snack.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-kunming-snack.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "kunming"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "官渡粑粑",
      "mealType": "snack",
      "factualSources": [
        {
          "title": "穿城过巷寻觅昆明非遗美食",
          "url": "https://news.cri.cn/n/20230411/97d6a6ad-1ac4-b665-122a-4034813aa27c.html",
          "publishedAt": "2023-04-11",
          "retrievedAt": "2026-10-30",
          "claim": "云南日报报道昆明小锅米线与官渡粑粑。"
        }
      ]
    },
    {
      "id": "food-kunming-drink",
      "name": "昆明 · 宝洪茶",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-kunming-drink.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-kunming-drink.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "kunming"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "宝洪茶",
      "mealType": "drink",
      "factualSources": [
        {
          "title": "云南·昆明“生态康养 农耕文化”体验之旅",
          "url": "https://zhuanti.mct.gov.cn/xczgshsh2023/ngfp/detail_xl/3782.html",
          "publishedAt": "2023-07-17",
          "retrievedAt": "2026-10-30",
          "claim": "文化和旅游部发布的昆明路线列出宜良烤鸭、宝洪茶。"
        }
      ]
    },
    {
      "id": "food-dali-breakfast",
      "name": "大理 · 喜洲粑粑",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-dali-breakfast.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-dali-breakfast.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "dali"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "喜洲粑粑",
      "mealType": "breakfast",
      "factualSources": [
        {
          "title": "云南省丨寻味非遗美食，领略大理风情",
          "url": "https://zhuanti.mct.gov.cn/fymstslvxlzs/xl_detail/9701.html",
          "publishedAt": "2026-02-06",
          "retrievedAt": "2026-10-30",
          "claim": "文化和旅游部线路列出大理酸辣鱼、烤乳扇、喜洲粑粑和白族三道茶。"
        }
      ]
    },
    {
      "id": "food-dali-main",
      "name": "大理 · 大理酸辣鱼",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-dali-main.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-dali-main.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "dali"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "大理酸辣鱼",
      "mealType": "main",
      "factualSources": [
        {
          "title": "云南省丨寻味非遗美食，领略大理风情",
          "url": "https://zhuanti.mct.gov.cn/fymstslvxlzs/xl_detail/9701.html",
          "publishedAt": "2026-02-06",
          "retrievedAt": "2026-10-30",
          "claim": "文化和旅游部线路列出大理酸辣鱼、烤乳扇、喜洲粑粑和白族三道茶。"
        }
      ]
    },
    {
      "id": "food-dali-snack",
      "name": "大理 · 烤乳扇",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-dali-snack.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-dali-snack.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "dali"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "烤乳扇",
      "mealType": "snack",
      "factualSources": [
        {
          "title": "云南省丨寻味非遗美食，领略大理风情",
          "url": "https://zhuanti.mct.gov.cn/fymstslvxlzs/xl_detail/9701.html",
          "publishedAt": "2026-02-06",
          "retrievedAt": "2026-10-30",
          "claim": "文化和旅游部线路列出大理酸辣鱼、烤乳扇、喜洲粑粑和白族三道茶。"
        }
      ]
    },
    {
      "id": "food-dali-drink",
      "name": "大理 · 白族三道茶",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-dali-drink.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-dali-drink.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "dali"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "白族三道茶",
      "mealType": "drink",
      "factualSources": [
        {
          "title": "云南省丨寻味非遗美食，领略大理风情",
          "url": "https://zhuanti.mct.gov.cn/fymstslvxlzs/xl_detail/9701.html",
          "publishedAt": "2026-02-06",
          "retrievedAt": "2026-10-30",
          "claim": "文化和旅游部线路列出大理酸辣鱼、烤乳扇、喜洲粑粑和白族三道茶。"
        }
      ]
    },
    {
      "id": "food-lijiang-breakfast",
      "name": "丽江 · 丽江粑粑",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-lijiang-breakfast.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-lijiang-breakfast.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "lijiang"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "丽江粑粑",
      "mealType": "breakfast",
      "factualSources": [
        {
          "title": "霞客行之江山多娇·游学云南 | 丽江：于古城之窗 窥见玉龙腾跃",
          "url": "https://www.lijiang.cn/article/116698.html",
          "publishedAt": "2023-09-18",
          "retrievedAt": "2026-10-30",
          "claim": "云南网游学云南报道丽江粑粑及其当地饮食文化。"
        }
      ]
    },
    {
      "id": "food-lijiang-main",
      "name": "丽江 · 腊排骨火锅",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-lijiang-main.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-lijiang-main.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "lijiang"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "腊排骨火锅",
      "mealType": "main",
      "factualSources": [
        {
          "title": "丽江radio | 舌尖上的春天：又“鲜”又“野”的丽江",
          "url": "https://www.lijiang.cn/article/147467.html",
          "publishedAt": "2025-03-20",
          "retrievedAt": "2026-10-30",
          "claim": "丽江融媒访谈报道腊排骨火锅、鸡豆凉粉和当地纳西酥油茶搭配。酥油茶源自藏族饮食，并非丽江独有。"
        }
      ]
    },
    {
      "id": "food-lijiang-snack",
      "name": "丽江 · 鸡豆凉粉",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-lijiang-snack.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-lijiang-snack.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "lijiang"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "鸡豆凉粉",
      "mealType": "snack",
      "factualSources": [
        {
          "title": "丽江radio | 舌尖上的春天：又“鲜”又“野”的丽江",
          "url": "https://www.lijiang.cn/article/147467.html",
          "publishedAt": "2025-03-20",
          "retrievedAt": "2026-10-30",
          "claim": "丽江融媒访谈报道腊排骨火锅、鸡豆凉粉和当地纳西酥油茶搭配。酥油茶源自藏族饮食，并非丽江独有。"
        }
      ]
    },
    {
      "id": "food-lijiang-drink",
      "name": "丽江 · 酥油茶",
      "kind": "illustration",
      "category": "food",
      "status": "ready",
      "path": "illustrations/20261030/food-lijiang-drink.png",
      "src": assetSrc(() => new URL("../assets/illustrations/20261030/food-lijiang-drink.png", import.meta.url)),
      "style": "pencil-watercolor",
      "regionIds": [
        "lijiang"
      ],
      "generic": false,
      "attribution": {
        "sourceUrl": null,
        "author": "ManGo · OpenAI Image Gen",
        "license": "project-generated",
        "licenseUrl": null,
        "changes": "独立生成的透明底手绘插画，非实拍；保留原始 PNG 与透明通道。"
      },
      "generation": {
        "tool": "image_gen built-in",
        "createdAt": "2026-10-30",
        "promptRecord": "illustrations/20261030/production.json",
        "width": 1254,
        "height": 1254
      },
      "note": "插画仅用于行程辨识，不代表具体店铺、价格或实物保证。餐次标签是编排分类，并非限定食用时段。",
      "dishName": "酥油茶",
      "mealType": "drink",
      "factualSources": [
        {
          "title": "丽江radio | 舌尖上的春天：又“鲜”又“野”的丽江",
          "url": "https://www.lijiang.cn/article/147467.html",
          "publishedAt": "2025-03-20",
          "retrievedAt": "2026-10-30",
          "claim": "丽江融媒访谈报道腊排骨火锅、鸡豆凉粉和当地纳西酥油茶搭配。酥油茶源自藏族饮食，并非丽江独有。"
        }
      ]
    }
  ]
};
