import {headers} from 'next/headers';
import {notFound, redirect} from 'next/navigation';
import {actor} from '@/lib/auth';
import {isDeveloper} from '@/lib/permissions';
import MonthlyPanel from './panel';

export const dynamic = 'force-dynamic';

export default async function MonthlyReportPage() {
  const user = await actor(new Request('http://localhost/monthly-report', {headers: await headers()}));
  if (!user) redirect('/tap-control');
  if (!isDeveloper(user)) notFound();
  return <MonthlyPanel/>;
}
