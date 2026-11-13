// Add-only research import. No inventory or beer master updates.
import {getDb,getClient} from './mongo.mjs';
const rows=[
 {id:'research-20261008-dragons-back',name:'香港啤酒公司 龙脊 淡色艾尔',abv:'5.3',origin:'中国香港',english:"Dragon’s Back Pale Ale",description:'香港啤酒公司（Hong Kong Beer Co.）淡色艾尔。柑橘、柠檬和葡萄柚香气，尾段带麦香；酒体适中、清爽平衡。官方 IBU 35。',status:'官方资料已核实',notes:'用户清单 ×1，数量单位待确认。官方罐／瓶装规格 330ml；本次桶装容量待供应商确认。',sources:[{label:'酒厂官方产品页',url:'https://hkbeerco.com/zh/products/dragons-back-pale-ale-craft-beer'}],image:'https://hkbeerco.com/cdn/shop/products/Dragon_sBack-PaleAle-BestHongKongCraftBeer-Can.png?v=1733009832'},
 {id:'research-20261008-coo-coo',name:'艾尔复兴 无序：咕咕嘎啾 甜点酸艾尔',abv:'',origin:'',english:'',description:'',status:'英文候选待核对',notes:'用户清单 ×1，数量单位待确认。英文候选：RaR Brewing — Out of Order: Coo Coo Ca-Choo（美国马里兰州）。候选介绍：花生酱、牛奶巧克力球、糕点奶油和乳糖。BeerAdvocate／BeerMenus 标注 5%，Untappd 标注 6%，不据此填入酒精度；需酒标确认。',sources:[{label:'候选 BeerAdvocate（5%）',url:'https://www.beeradvocate.com/beer/profile/31849/798308/'},{label:'候选 Untappd（6%）',url:'https://untappd.com/b/rar-brewing-out-of-order-coo-coo-ca-choo/6566759'},{label:'候选 BeerMenus（5%）',url:'https://www.beermenus.com/beers/579967-rar-coo-coo-ca-choo'}]},
 {id:'research-20261008-triple-nama',name:'三重生 日式拉格',abv:'',origin:'',english:'',description:'',status:'简称待核对',notes:'用户清单 ×1，数量单位待确认。候选为三得利 サントリー生ビール（トリプル生）；官方常规版 5%，2026 夏生版 5.5%。官方说明“トリプル生”指三重煎出工艺。尚未确认清单对应品牌、年份和桶装版本，候选参数暂不写入正式字段。',sources:[{label:'三得利官方产品页',url:'https://www.suntory.co.jp/beer/suntorynama/'},{label:'三得利官方名称说明',url:'https://www.suntory.co.jp/customer/faq/beer/suntorynama/'}]},
 {id:'research-20261008-dream-master',name:'梦想大师 皮尔森',abv:'',origin:'',english:'',description:'',status:'酒款身份待确认',notes:'用户清单 ×1，数量单位待确认。未找到该中文名的可靠直接对应。近似候选为三得利 The Premium Malt’s Master’s Dream（官方常规版 5%），但名称不足以确认，暂不填入该候选的参数、图片或产地。需供应商酒单或酒标。',sources:[{label:'仅供辨认的三得利候选',url:'https://www.suntory.co.jp/beer/thepremiummalts/mastersdream/index.html'}]}
];
try{
 const db=await getDb();const before=await db.collection('kegs').countDocuments();
 for(const [order,row] of rows.entries()){
  const values=Array(30).fill('');values[0]=row.name;values[1]=row.abv;values[2]=row.description;values[4]=row.origin;values[5]=row.english;values[7]=row.image||'';values[27]=row.notes;
  await db.collection('catalog_research').updateOne({_id:row.id},{$setOnInsert:{id:row.id,values,status:row.status,sources:row.sources,quantity:1,quantityUnit:null,order,researchedAt:'2026-10-08',createdAt:new Date()}},{upsert:true});
 }
 console.log(JSON.stringify({researchRows:await db.collection('catalog_research').countDocuments({_id:{$in:rows.map(r=>r.id)}}),inventoryBefore:before,inventoryAfter:await db.collection('kegs').countDocuments()}));
}finally{await (await getClient()).close();}
