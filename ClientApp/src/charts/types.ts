export type ChartType = 'line' | 'area' | 'bar' | 'pie' | 'doughnut';

export interface ChartSeries {
  name: string;
  values: number[];
}

export interface ChartProps {
  type: ChartType;
  /** One label per value: months, categories, slices. */
  labels: string[];
  series: ChartSeries[];
  height?: number;
  /** Stack series on top of each other (bar, area). */
  stacked?: boolean;
  title?: string;
  /** Formats y-axis ticks, e.g. (n) => `${n}%`. Keep it referentially stable (module level or useCallback). */
  yFormat?: (n: number) => string;
}
