export const METRICS = [
  'pores',
  'wrinkles',
  'hidden_wrinkles',
  'pigmentation',
  'melanin',
  'red',
  'brown',
  'sebum',
  'porphyrin',
  'skin_tone',
  'radiance',
] as const;
export type Metric = (typeof METRICS)[number];
export type Grade = 'good' | 'normal' | 'bad';
export type SkinType = 'dry' | 'normal' | 'oily' | 'combination';

/** An extracted value plus how sure we are (0–1) and why it may be wrong. */
export interface Field<T> {
  value: T | null;
  confidence: number;
  issues: string[];
}

export interface ZoneValue {
  zone: string;
  value: Field<number>;
  ageGroupValue: Field<number>;
  /** Skin-tone index printed under the zone label (skin_tone only). */
  skinToneIndex?: Field<number>;
}

export interface MetricResult {
  metric: Metric;
  avg: Field<number>;
  ageGroupAvg: Field<number>;
  /** good/normal/bad — null for sebum, which uses `level`. */
  grade: Field<Grade> | null;
  /** Sebum level 1 (Dry) … 5 (Oily). */
  level: Field<number> | null;
  zones: ZoneValue[];
}

export interface LinevuExtraction {
  measuredAt: Field<string>; // ISO date YYYY-MM-DD
  name: Field<string>;
  gender: Field<'female' | 'male'>;
  birthDate: Field<string>; // ISO date
  skinAge: Field<number>;
  rednessLevel: Field<number>; // 1–5
  acneLevel: Field<number>; // 1–5
  skinType: Field<SkinType>;
  moistureTotal: Field<number>;
  moistureTZone: Field<number>;
  moistureUZone: Field<number>;
  skinToneLevel: Field<number>; // 1–6
  darkCircleLevel: Field<number>; // 1–4
  metrics: MetricResult[];
}
