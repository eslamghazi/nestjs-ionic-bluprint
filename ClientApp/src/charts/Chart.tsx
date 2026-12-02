import { lazy, Suspense } from 'react';
import { Skeleton } from '../ui/Skeleton';
import type { ChartProps } from './types';

export type { ChartProps, ChartSeries, ChartType } from './types';

// Chart.js loads only when a chart is first shown.
const Impl = lazy(() => import('./ChartImpl'));

/** `<Chart type="bar" labels={…} series={[{ name, values }]} />`; pass `loading` while data is on its way. */
export function Chart({ loading, ...props }: ChartProps & { loading?: boolean }) {
  const fallback = <Skeleton variant="rect" height={props.height ?? 260} />;
  return loading ? fallback : <Suspense fallback={fallback}><Impl {...props} /></Suspense>;
}
