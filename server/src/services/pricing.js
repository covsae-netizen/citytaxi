import { ctx } from '../ctx.js';
import {
  calcSuggested,
  calcWaitingFee,
  calcTotal,
  clampBoost,
  boostMin,
} from '../../../shared/tariffs.js';

const t = () => ctx.cfg.tariff;

export const pricing = {
  suggested: (distanceM, durationS) => calcSuggested({ distanceM, durationS }, t()),

  freeWaitingUntil: (arrivedAt) => arrivedAt + t().waiting.freeSec * 1000,

  /** Сколько «платных» секунд ожидания набежало с момента прибытия. */
  waitingSecondsAt(nowMs, arrivedAt) {
    if (!arrivedAt) return 0;
    const elapsed = Math.max(0, (nowMs - arrivedAt) / 1000);
    return Math.max(0, Math.floor(elapsed - t().waiting.freeSec));
  },

  /** Плата за ожидание: 5 ₽ за каждую начатую минуту после бесплатных 3:00. */
  feeForWaitingSeconds: (waitingSeconds) =>
    Math.ceil(Math.max(0, waitingSeconds) / 60) * t().waiting.perMin,

  waitingFeeFromArrival: (nowMs, arrivedAt) =>
    calcWaitingFee(Math.max(0, (nowMs - arrivedAt) / 1000), t()),

  freeSec: () => t().waiting.freeSec,

  cancelFee: (status) => (status === 'arrived' ? t().cancel.passengerFeeAfterArrived : 0),

  total: calcTotal,

  clampBoost: (current, delta) => clampBoost(current, delta, t()),

  boostFloor: () => boostMin(t()),

  maxBoost: () => t().boost.max,
};
