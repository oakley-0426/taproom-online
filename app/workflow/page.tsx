import './workflow.css';

const steps=[
 {id:'approval',number:'01',title:'飞书完成业务审批',where:'飞书 · 系统外',action:'完成采购或付款审批，保留审批实例与完整单据。',record:'审批通过、实际付款是两件事。飞书自动接收尚待真实租户接入；当前可在本机补录或识别订购图片。',href:null,label:null},
 {id:'order',number:'02',title:'核对订购信息',where:'采购与到货 → 单据信息核对',action:'以订购单号建立单头，逐款核对酒款ID、供应商、每桶容量、桶数与每桶实付价，再确认登记。',record:'一个审批可关联多张订购单，一张订购单可含多款酒。系统以实际订购单及其明细为准；逐款独立保存，不猜关联或复制首款参数。此时不增加库存；空价可登记，定价前补齐。',href:'/procurement',label:'进入采购与到货'},
 {id:'price',number:'03',title:'从这笔订单比较杯价',where:'订单工作台 → 算价并保存杯型',action:'核对本单成本与容量，比较各杯型测算价。',record:'只使用明确采购ID的数据。缺价、未知容量、不支持的规格或超出规则范围会显示待补原因；不改成20L或借用另一单价格。',href:'/procurement',label:'从订单选择'},
 {id:'cup',number:'04',title:'确认杯型并保存准备方案',where:'本单定价与准备 → 杯型',action:'人工选择定价杯型，再明确关联资料杯型字典；核对后保存。',record:'保存采购来源、规则版本、输入结果、杯型对应与操作人。刷新后可恢复；准备价不会静默覆盖已发布售价。',href:null,label:null},
 {id:'beer',number:'05',title:'确认同一酒款资料',where:'本单准备 → 编辑当前酒款资料',action:'完善酒名、酒厂、酒型、产地、酒精度与酒标，返回本单确认。',record:'沿用原酒款ID，不重复建档。酒款资料后续变化时重新核对，历史快照保留。',href:null,label:null},
 {id:'poster',number:'06',title:'制作海报并备存版本',where:'本单准备 → 制作并备存海报',action:'人工选择适合实物杯型的模板，将本单杯型和价格写入指定文字区，核对后保存。',record:'保存可恢复的模板、文字、素材引用与版本；可归档PNG/PSD。重新打开恢复对应方案，原件进入私有备份范围。',href:null,label:null},
 {id:'arrival',number:'07',title:'记录本次实际到货',where:'采购与到货 → 实际到店收货',action:'输入这次实际到店桶数、批次、生产与到期日期，核对新增桶数后确认。',record:'支持分批。未收部分继续属于同一采购单、留在店外；收货不改变付款状态。提前到货也应如实登记，准备缺项继续提示。',href:'/procurement',label:'登记实收'},
 {id:'stock',number:'08',title:'核验独立桶号，等待上枪',where:'实物库存 → 桶号详情',action:'核对每桶效期与实物标签，按权限分配合适的销售位，按需打印桶码。',record:'只有实收才生成实物库存；每桶独立编号。未知效期保持未知；已知过期不能上枪。',href:'/?view=stock',label:'进入实物库存'},
 {id:'tap',number:'09',title:'现场扫码核验并上枪',where:'酒头 → 选择空闲酒头',action:'取出指定实物桶，核对桶码、物理酒头和销售位，确认实际绑定。',record:'20个物理酒头与20个销售位独立；同款不同时占两个酒头。再次上枪保留首次上枪时间。',href:'/?view=taps',label:'进入酒头'},
 {id:'finish',number:'10',title:'明确售罄下枪，选择下一款',where:'酒桶详情 → 售罄下枪 → 下一桶',action:'现场确认已售罄，结束本次绑定；选择下一款及对应实物桶，重新核验上枪。',record:'无传感器自动计量，不按时间推定售罄。下一款仍沿用自己的准备方案、酒款ID、杯型与海报版本。',href:'/?view=taps',label:'处理在售酒桶'},
];
export default function WorkflowPage(){return <main className="workflow-guide">
 <header><a href="/procurement">← 返回系统工作台</a><p className="workflow-overline">桶与酒头 · V0.8</p><h1>从一张订购单，到下一款上新</h1><p>完整用户使用路径 · 按订购单逐款办理，语音可随时切换</p><div className="workflow-legend"><span>飞书外部审批</span><span>系统内准备</span><span>现场实物操作</span></div></header>
 <section className="workflow-voice-map" aria-label="语音办理与多酒款流程图">
  <div className="workflow-voice-hub"><span aria-hidden="true">◉</span><div><h2>随时打开语音办理</h2><p>说出订购单、酒款和动作 → 显示逐款候选 → 人工核对 → 执行并回执</p></div><a href="/tap-control">打开语音助手 →</a></div>
  <div className="workflow-order-map"><div className="workflow-order-source"><b>已确认订购单</b><small>审批作为来源关联</small><span>↓ 按明细分别展开</span></div><div className="workflow-order-lanes">{['酒款 A','酒款 B','酒款 C …'].map(name=><div key={name}><b>{name}</b><span>独立成本 / 容量 / 杯型</span><span>测价 → 资料 → 海报</span><span>实收 → 桶号 → 上下枪</span><small>此款确认 · 修改 · 跳过</small></div>)}</div></div>
  <p className="workflow-voice-note">可办理任意已具备条件的步骤，也可切换另一订购单。缺项只影响对应酒款；原工单、历史版本和未确认回执继续保留。实收数量、实际付款、实物连接与海报成图仍需人工核对。</p>
 </section>
 <div className="workflow-layout"><section className="workflow-main" aria-label="完整用户操作流程图">{steps.map((step,index)=><div key={step.id} className="workflow-segment"><article id={step.id} className={'workflow-node '+(index===0?'workflow-external':index>5?'workflow-physical':'')}><div className="workflow-node-heading"><span className="workflow-number">{step.number}</span><div><p>{step.where}</p><h2>{step.title}</h2></div></div><p>{step.action}</p><details><summary>记录与边界</summary><p>{step.record}</p></details>{step.href&&<a href={step.href}>{step.label} →</a>}</article>{index<steps.length-1&&<div className="workflow-arrow" aria-hidden="true">↓</div>}</div>)}<div className="workflow-loop">↺ 下一款回到第 09 步现场核验上枪；准备未完成时先回第 03–06 步。</div></section>
 <aside aria-label="分支与异常路径"><h2>这些分支，单独办理</h2><article><h3>实际付款</h3><p>有明确支付事实 → 采购单登记已付。付款审批本身不自动等于已付；收货也不改变付款。</p></article><article><h3>缺价 / 不支持的规格</h3><p>保留采购 → 显示待补 → 核对成本或补充规则后再计算。不能猜价、改规格或借用另一单。</p></article><article><h3>分批收货</h3><p>本次实收生成独立桶号 → 未收部分回到第07步，继续关联原单。付款与准备版本各自保留。</p></article><article><h3>暂停供应</h3><p>暂停 → 保留当前有效绑定、桶号和首次上枪时间 → 恢复供应。</p></article><article><h3>临时下枪</h3><p>保留余酒 → 返回冷库 → 现场重新核验上枪。首次上枪时间不重置。</p></article><article><h3>异常下枪</h3><p>停止供应 → 异常待处理 → 按权限明确报废或退货。不能按售罄处理。</p></article><article><h3>盘点发现差异</h3><p>逐桶记录差异 → 人工核查。盘点不会自动修改库存。</p></article><article><h3>库存缺备用</h3><p>查看销售位缺口 → 判断是否需要订购。缺备用数量不自动转换为采购量。</p></article><article><h3>资料或成本后来变更</h3><p>保留旧版本 → 工作台提示重新核对 → 保存新准备与海报版本。已发布售价保持独立。</p></article><article><h3>员工权限不足</h3><p>当前账号只进入已获授权页面；保存仍由服务端核验。由管理员调整必要权限后继续。</p></article></aside></div>
 <footer>本页是操作导航。实际完成状态以订单工作台、准备记录、海报版本和实物事件为准。真实飞书接收、手机麦克风及打印机仍需各自现场联调。</footer>
 </main>;}
