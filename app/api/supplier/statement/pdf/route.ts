import {supplierActor} from '@/lib/supplier-auth';
import {readSupplierStatement} from '@/lib/supplier-library';
import {supplierMedia} from '@/lib/identity-media';
import {statementPdf,pdfDownload,StatementPdfError} from '@/lib/statement-pdf';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request){try{
 const who=await supplierActor(request);if(!who)return Response.json({message:'请先登录供应商账号'},{status:401});if(who.supplierRole!=='admin')return Response.json({message:'仅供应商管理员可导出含金额账单'},{status:403});
 const response=await readSupplierStatement(request);if(!response.ok)return response;const data=await response.json();
 const logoResponse=await supplierMedia(request,'logo'),logo=logoResponse.ok?new Uint8Array(await logoResponse.arrayBuffer()):undefined;
 const pdf=await statementPdf({title:'月度供货结算单（实收统计）',supplierName:who.name,month:data.month,number:'SUPPLY-'+data.month+'-'+who.supplierId.slice(-10),version:1,status:'实际收货统计',logo,
 rows:data.receipts.map((r:any)=>({order:r.orderNumber,date:r.receivedDate,beer:r.beerName+' / '+r.liters+'L',quantity:String(r.count),unit:r.unitPrice===null?'未提供':'¥'+r.unitPrice,amount:r.amount===null?'未提供':'¥'+r.amount})),
 totals:[{label:'本月实际收货',value:data.totalCount+' 桶'},{label:'本月供货金额',value:'¥'+data.monthlySupplyAmount}],notes:['按实收归月。下列原采购累计信息不含取消、退货、抵扣等结算更正，不代表当前应付余额；最终应付和未付以首次提交月份的付款对账单为准。','本文件用于供货统计，下载不确认付款或申请审批。',...(data.orderPayments||[]).map((r:any)=>r.orderNumber+'：原采购商品金额 '+(r.orderTotal===null?'待核对':'¥'+r.orderTotal)+' / 累计实际付款 '+(r.cumulativePaid===null?'待核对':'¥'+r.cumulativePaid)+' / 原采购账面差额（未含结算更正） '+(r.cumulativeUnpaid===null?'待核对':'¥'+r.cumulativeUnpaid)),...(data.unresolvedMessage?[data.unresolvedMessage]:[])]});
 const fresh=await supplierActor(request);if(!fresh||fresh.authSessionId!==who.authSessionId||fresh.accountVersion!==who.accountVersion||fresh.supplierRole!=='admin')return Response.json({message:'登录或权限已变化，请重新下载'},{status:403});return pdfDownload(pdf,who.name+'-'+data.month+'-供货结算单');
 }catch(error){return Response.json({message:error instanceof StatementPdfError?error.message:'供货结算单暂时无法导出，请重试'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
