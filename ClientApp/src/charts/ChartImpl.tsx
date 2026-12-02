import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  DoughnutController,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PieController,
  PointElement,
  Tooltip,
  type ChartConfiguration,
} from 'chart.js';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../theme/theme';
import { PALETTE } from './palette';
import type { ChartProps } from './types';

// Only what the five chart types need: Chart.js is tree-shakable and this keeps the chunk small.
ChartJS.register(ArcElement, BarController, BarElement, CategoryScale, DoughnutController, Filler, Legend, LineController, LineElement, LinearScale, PieController, PointElement, Tooltip);

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export default function ChartImpl({ type, labels, series, height = 260, stacked, title, yFormat }: ChartProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { resolved } = useTheme(); // re-colour on light/dark switch
  const { i18n } = useTranslation();
  const rtl = i18n.dir() === 'rtl';

  useEffect(() => {
    if (!ref.current) return;
    const text = css('--app-fg-muted');
    const grid = css('--app-line');
    const round = type === 'pie' || type === 'doughnut';
    const color = (i: number) => PALETTE[i % PALETTE.length];

    const config: ChartConfiguration = {
      type: type === 'area' ? 'line' : type,
      data: {
        labels,
        datasets: series.map((s, i) => ({
          label: s.name,
          data: s.values,
          borderColor: round ? css('--app-surface') : color(i),
          // A pie colours per slice; every other type per series.
          backgroundColor: round ? labels.map((_, j) => color(j)) : type === 'line' ? color(i) : type === 'area' ? `${color(i)}33` : color(i),
          fill: type === 'area',
          tension: 0.35,
          borderWidth: round ? 2 : type === 'bar' ? 0 : 2,
          borderRadius: type === 'bar' ? 6 : 0,
          pointRadius: type === 'line' || type === 'area' ? 3 : 0,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : undefined,
        plugins: {
          legend: { display: series.length > 1 || round, rtl, textDirection: rtl ? 'rtl' : 'ltr', labels: { color: text, usePointStyle: true } },
          tooltip: { rtl, textDirection: rtl ? 'rtl' : 'ltr' },
        },
        ...(round
          ? {}
          : {
              scales: {
                // In RTL the first category sits at the right edge.
                x: { stacked, reverse: rtl, grid: { display: false }, ticks: { color: text } },
                y: { stacked, position: rtl ? 'right' : 'left', beginAtZero: true, grid: { color: grid }, ticks: { color: text, callback: (v) => (yFormat ? yFormat(Number(v)) : v) } },
              },
            }),
      },
    };

    const chart = new ChartJS(ref.current, config);
    return () => chart.destroy();
  }, [type, labels, series, stacked, resolved, rtl, yFormat]);

  // Canvas is opaque to assistive tech: the label states what it shows and the table below carries the numbers.
  return (
    <figure className="m-0">
      {title && <figcaption className="mb-2 text-sm font-semibold text-fg">{title}</figcaption>}
      <div style={{ height }}>
        <canvas ref={ref} role="img" aria-label={title ?? series.map((s) => s.name).join(', ')}>
          <table>
            <tbody>
              {labels.map((l, i) => (
                <tr key={l}>
                  <th>{l}</th>
                  {series.map((s) => (
                    <td key={s.name}>{s.values[i]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </canvas>
      </div>
    </figure>
  );
}
