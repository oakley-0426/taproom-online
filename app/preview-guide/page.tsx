import {systemAssistantModelStatus,systemAssistantMediaStatus} from '@/lib/system-assistant-tencent';
import {createTapTencentRuntime} from '@/lib/tap-control-tencent-runtime';
import {notFound} from 'next/navigation';
import {BUILD_INFO} from '@/lib/build-info';
export const dynamic='force-dynamic';
const scenarios=[
 {number:'01',title:'按订单收货，接着打印桶码',text:'找到“正常人”订购记录，填写本次实际收到的桶数。收货后可直接查看本批酒桶、批量准备桶码；店外数量只剩未收到的部分。',href:'/orders',action:'打开订购单'},
 {number:'02',title:'先准备资料、杯型与海报',text:'从订购单进入准备中心，核对酒款资料并主动检索来源，选择杯型后自动保存方案。继续完成海报与归档；共享主档更新后，工作表会读取相同资料，订单成本与已发布价格分别保留。',href:'/preparation',action:'打开准备中心'},
 {number:'03',title:'盘点每桶的位置，再看具体差异',text:'开始盘点，逐桶输入实见位置。每次成功后清空桶号和位置；账面与实见位置不一致时单独标出，盘点不会直接修改库存。',href:'/?view=count',action:'打开周盘点'},
 {number:'04',title:'说到一半，稍后接着办',text:'助手中的收货草稿会保留已填字段。切换明细、短暂切后台或业务更新后，先恢复内容，再重新核对生成可执行预览。文字与语音服务状态见本页提示；业务修改仍需最终确认。',href:'/tap-control',action:'打开语音助手'},
 {number:'05',title:'误触关闭时保留填写',text:'在入库或其他业务弹窗中修改内容，再点击关闭或遮罩。选择继续填写时应留在当前表单；明确放弃后才关闭。',href:'/?view=stock',action:'试填一笔入库'},
 {number:'06',title:'收店与新营业日',text:'收店后补收货会要求补录原因。开始新营业日会提供可用的日期；当日已结束时明确说明需要等待新的自然日。',href:'/?view=reports',action:'打开营业日报'},
];
export default function PreviewGuide(){
 if(BUILD_INFO.environment==='production'||process.env.APP_DEPLOYMENT_ENV==='production')notFound();
 const text=systemAssistantModelStatus().configured,audio=createTapTencentRuntime().capabilities.audio,image=systemAssistantMediaStatus().image;
 return <main className="preview-guide"><p className="preview-guide-label">V0.9 / 独立运营测试</p><h1>把一笔货从头到尾顺着办完</h1><p>本运营测试版承接原3158版本的资料快照，使用独立数据库。测试中的修改保留在本实例，原版本与原服务继续运行。六个主入口为语音工作台、订购单、准备中心、酒库、库存和酒头管理，其余功能可从页内标签或“更多”进入。</p>
  <p role="status">当前配置：文字模型{text?'已启用':'未启用'} · 语音转写{audio?'已启用':'未启用'} · 图片识别{image?'已启用':'未启用'}。{text||audio||image?'使用已启用的服务时，输入内容会发送给对应服务，并可能消耗接口额度。':'可先使用原业务表单；真实服务需在本体验实例中单独加载。'}</p>
  <div className="preview-guide-grid">{scenarios.map(item=><section className="preview-guide-card" key={item.number}><span className="preview-guide-label">{item.number}</span><h2>{item.title}</h2><p>{item.text}</p><a href={item.href}>{item.action} →</a></section>)}</div><p>保留既有权限、事务、版本检查、幂等和人工确认。余单取消、退货等业务规则未扩展；手机麦克风、实体打印和真实模型准确率需要另行现场确认。</p></main>;
}
