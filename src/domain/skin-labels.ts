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

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
/**
 * Fitzpatrick type from the stored skin_tone_level (1–6 = left to right on LineVu page 3). The scale there runs dark
 * ("easy to tan") → light ("easy to burn"), Fitzpatrick the other way: level 1 = Tipe VI, level 6 = Tipe I.
 */
export const fitzpatrickLabel = (level: number | null | undefined) =>
  level && level >= 1 && level <= 6 ? `Tipe ${ROMAN[6 - level]}` : '—';

/** Dark circle 1–4 (the coloured scale on the skin tone page). */
export const DARK_CIRCLE_LABEL = ['Level 1 · hijau (paling ringan)', 'Level 2 · kuning', 'Level 3 · oranye', 'Level 4 · merah (paling berat)'];
export const darkCircleLabel = (level: number | null | undefined) => (level && level >= 1 && level <= 4 ? DARK_CIRCLE_LABEL[level - 1] : '—');
