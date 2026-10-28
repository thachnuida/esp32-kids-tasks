// Pet progression (requirement.md): 50 levels reached in about one year, shown with 20 animal forms.

export const MAX_LEVEL = 50;
export const ANIMAL_FORMS = 20;
// Each star of a completed task is worth this much EXP.
export const EXP_PER_STAR = 100;
// Going from level L to L + 1 costs LEVEL_STEP_EXP * L EXP (140, 280, ... 6860).
// About 480 EXP/day (~80% of six 1-star tasks) reaches level 50 in roughly a year.
export const LEVEL_STEP_EXP = 140;

/** Total EXP needed to reach `level` (level 1 = 0 EXP). */
export function expForLevel(level) {
  const capped = Math.min(MAX_LEVEL, Math.max(1, Math.trunc(level)));
  return LEVEL_STEP_EXP * (capped - 1) * capped / 2;
}

export function levelForExp(exp) {
  let level = 1;
  while (level < MAX_LEVEL && exp >= expForLevel(level + 1)) level++;
  return level;
}

export function taskExp(stars) {
  return Math.max(0, Math.trunc(stars)) * EXP_PER_STAR;
}

/** Animal picture 1..20 for a level 1..50: about 2.5 levels per picture. */
export function animalForm(level) {
  const capped = Math.min(MAX_LEVEL, Math.max(1, Math.trunc(Number(level)) || 1));
  return 1 + Math.floor((capped - 1) * (ANIMAL_FORMS - 1) / (MAX_LEVEL - 1));
}

/** Evolution stage follows the picture: egg = form 1, baby 2-4, adult 5-9, ultimate 10+. */
export function petStage(level) {
  const form = animalForm(level);
  if (form <= 1) return 'egg';
  if (form <= 4) return 'baby';
  if (form <= 9) return 'adult';
  return 'ultimate';
}
