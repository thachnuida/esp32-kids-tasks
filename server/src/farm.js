import { addDays } from './time.js';

export const PLOTS = 3;
export const DEFAULT_WATER_COST = 1;
export const DEFAULT_WEEKLY_CAP = 10;
export const DEFAULT_CROPS = [
  { key: 'cai', name: 'Rau cải', seed: 1, days: 2, sell: 4 },
  { key: 'carot', name: 'Cà rốt', seed: 2, days: 3, sell: 7 },
  { key: 'bi', name: 'Bí ngô', seed: 3, days: 4, sell: 10 },
];

export { addDays };

export function plotView(plot, today) {
  if (!plot) {
    return { state: 'empty', wilted: false, wateredToday: false, stage: null, crop: null, watered: 0, days: 0,
      crop_name: null, sell: 0, water_cost: 0 };
  }
  const base = {
    wateredToday: plot.last_watered_date === today,
    crop: plot.crop, watered: plot.watered, days: plot.days,
    // Prices and name as planted (the plot's snapshot), for the screen labels.
    crop_name: plot.crop_name ?? null, sell: plot.sell ?? 0, water_cost: plot.water_cost ?? 0,
  };
  const ripe = plot.watered >= plot.days && plot.last_watered_date < today;
  if (ripe) return { ...base, state: 'ripe', wilted: false, stage: 'ripe' };
  if (today >= addDays(plot.last_care, 3)) return { ...base, state: 'dead', wilted: false, stage: 'dead' };
  const wilted = today >= addDays(plot.last_care, 2);
  let stage = 'seed';
  if (plot.watered > 0) stage = plot.watered / plot.days <= 0.5 ? 'sprout' : 'young';
  return { ...base, state: 'growing', wilted, stage };
}

export function sellPayout(cost, sell, profitThisWeek, cap) {
  if (sell < cost) return { payout: sell, profit: 0 };
  const profit = Math.min(Math.max(0, sell - cost), Math.max(0, cap - profitThisWeek));
  return { payout: cost + profit, profit };
}
