import {headers} from 'next/headers';
import {notFound,redirect} from 'next/navigation';
import {actor} from '@/lib/auth';
import {isDeveloper} from '@/lib/permissions';
import SystemPageFrame from '../system-page-frame';
import CounterWorkspace from './workspace';
import './counter.css';

export const dynamic='force-dynamic';

export default async function CounterOrdersPage() {
  const user=await actor(new Request('http://localhost/counter-orders',{headers:await headers()}));
  if(!user) redirect('/tap-control');
  if(!isDeveloper(user)) notFound();
  return <SystemPageFrame page="counter-orders" title="门店点单"><CounterWorkspace userId={user.id}/></SystemPageFrame>;
}
