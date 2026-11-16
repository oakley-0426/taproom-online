'use client';
import {can} from '@/lib/permissions';
import StaffPreparationWorkspace from './staff-preparation-workspace';
import SystemPageFrame from '../system-page-frame';
import PreparationWorkspace from './preparation-workspace';
export default function PreparationPage(){return <SystemPageFrame page="preparation" title="酒款信息确认" description="对照原单，准备资料、杯型和海报。做完一步，接着下一步。" renderAuthenticated={user=>can(user,'prep.order')&&!user.isOwner&&!user.isDeveloper&&!can(user,'beer.edit')?<StaffPreparationWorkspace identity={user}/>:<PreparationWorkspace/>}/>;}
