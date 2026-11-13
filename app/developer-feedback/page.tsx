import {headers} from 'next/headers';
import {actor} from '@/lib/auth';
import {isDeveloper} from '@/lib/permissions';
import SystemPageFrame from '../system-page-frame';
import FeedbackPanel from '../feedback-panel';
export const dynamic='force-dynamic';
export default async function DeveloperFeedbackPage(){
 const user=await actor(new Request('http://localhost/developer-feedback',{headers:await headers()}));
 return <SystemPageFrame page="developer-feedback" title="开发者工单工作台" description="跟进门店与供应商的全部使用反馈。"><main className="team-page">{!user||!isDeveloper(user)?<p role="alert">仅开发人员可访问此工作台。</p>:<FeedbackPanel workspace userId={user.id}/>}</main></SystemPageFrame>;
}
