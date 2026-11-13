import {readStoreWithRelated} from '@/db/store';
import {monthlySupply} from './monthly-supply';
import {monthlyFinance, type MonthlyShortageDecision} from './monthly-finance';
import {adjacentMonth, monthlyPeriod, validMonth} from './monthly-period';

export class InvalidReportMonth extends Error {}

export async function readMonthlyReport(userId: string, requested: string | null) {
  const {state, related} = await readStoreWithRelated(userId, async (db, session) => {
    const decisions = await db.collection('supplier_intake_submissions').aggregate<MonthlyShortageDecision>([
      {$match: {realm: 'supplier', 'logisticDecisions.decision': 'cancel'}},
      {$unwind: '$logisticDecisions'},
      {$replaceWith: '$logisticDecisions'},
      {$match: {decision: 'cancel'}},
      {$project: {_id: 0, purchaseId: 1, decision: 1, cancelCount: 1, at: 1}}
    ], {session}).toArray();
    return decisions;
  });
  const now = Date.now();
  const currentMonth = state.businessDay.slice(0, 7);
  const month = requested ?? currentMonth;
  if (!validMonth(month) || month > currentMonth) throw new InvalidReportMonth('请选择有效且已开始的营业月份');
  const calculate = (month: string) => {
    const period = monthlyPeriod(state, month, now);
    return {month, period, supply: monthlySupply(state, period), finance: monthlyFinance(state, period, related)};
  };
  const result = calculate(month);
  const previous = calculate(adjacentMonth(month, -1));
  return {...result, currentMonth, previous: {month: previous.month, period: previous.period,
    supply: {hours: previous.supply.hours, finished: previous.supply.finished, active: previous.supply.active},
    finance: {summary: previous.finance.summary}}};
}

export type MonthlyReport = Awaited<ReturnType<typeof readMonthlyReport>>;
