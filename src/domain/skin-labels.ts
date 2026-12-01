// Indonesian UI labels for LineVu values (PRD §13 rule 4).
import type { Grade, Metric, SkinType } from '../pdf/types';

export const METRIC_LABEL: Record<Metric, string> = {
  pores: 'Pori-pori',
  wrinkles: 'Kerutan',
  hidden_wrinkles: 'Kerutan tersembunyi',
  pigmentation: 'Pigmentasi',
  melanin: 'Melanin',
  red: 'Kemerahan',
  brown: 'Noda coklat',
  sebum: 'Sebum',
  porphyrin: 'Porfirin',
  skin_tone: 'Warna kulit',
  radiance: 'Kecerahan',
};

export const SKIN_TYPE_LABEL: Record<SkinType, string> = { dry: 'Kering', normal: 'Normal', oily: 'Berminyak', combination: 'Kombinasi' };
export const GRADE_LABEL: Record<Grade, string> = { good: 'Baik', normal: 'Normal', bad: 'Buruk' };
export const SEBUM_LEVEL_LABEL = ['Kering', 'Agak kering', 'Normal', 'Agak berminyak', 'Berminyak'];
export const GENDER_LABEL = { female: 'Perempuan', male: 'Laki-laki' } as const;
