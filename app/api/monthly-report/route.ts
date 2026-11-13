import {actor} from '@/lib/auth';
import {isDeveloper} from '@/lib/permissions';
import {InvalidReportMonth, readMonthlyReport} from '@/lib/monthly-report';
import {validMonth} from '@/lib/monthly-period';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = (body: unknown, status = 200) => Response.json(body, {
  status, headers: {'Cache-Control': 'private, no-store', Vary: 'Cookie'}
});

export async function GET(request: Request) {
  try {
    const user = await actor(request);
    if (!user) return reply({message: '请先登录'}, 401);
    if (!isDeveloper(user)) return reply({message: '仅开发人员可查看经营月报'}, 403);
    const query = new URL(request.url).searchParams;
    const month = query.get('month');
    if ([...query.keys()].some(k => k !== 'month') || query.getAll('month').length > 1 || (month !== null && !validMonth(month))) {
      return reply({message: '月份格式须为 YYYY-MM'}, 400);
    }
    const report = await readMonthlyReport(user.id, month);
    const fresh = await actor(request);
    if (!fresh) return reply({message: '登录已失效，请重新登录'}, 401);
    if (!isDeveloper(fresh) || user.id !== fresh.id || user.authSessionId !== fresh.authSessionId ||
        user.permissionVersion !== fresh.permissionVersion) return reply({message: '账号或权限已变化，请重新读取'}, 403);
    return reply(report);
  } catch (error) {
    if (error instanceof InvalidReportMonth) return reply({message: error.message}, 400);
    return reply({message: '暂时无法读取月报，请重试'}, 503);
  }
}
