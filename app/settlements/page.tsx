import SystemPageFrame from '../system-page-frame';
import SettlementsClient from './client';
export default function Page(){return <SystemPageFrame page="suppliers" title="供应商付款与月结对账" description="付款对账按供应商首次正式提交月份归属；发货、实收、审批与实际付款分别核对。"><SettlementsClient/></SystemPageFrame>;}
