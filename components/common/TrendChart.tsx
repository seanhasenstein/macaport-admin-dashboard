import React from 'react';
import styled from 'styled-components';
import { TrendPoint } from '../../utils/storeStats';

// "$1.2k" for an axis, where the full amount would not fit.
export function shortMoney(cents: number) {
  const amount = cents / 100;
  if (amount >= 1000) {
    const thousands = amount / 1000;
    return `$${
      Number.isInteger(thousands) ? thousands : thousands.toFixed(1)
    }k`;
  }
  return `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
}

// The smallest round number at or above the largest value that splits into
// four even steps, so the gridlines land on round figures.
function axisTop(max: number, whole: boolean) {
  if (max <= 0) return whole ? 4 : 400;
  const rough = max / 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const step =
    [1, 2, 2.5, 5, 10].map(m => m * magnitude).find(s => s >= rough) ??
    10 * magnitude;
  return (whole ? Math.max(1, Math.ceil(step)) : step) * 4;
}

const WIDTH = 660;
// Unless a taller one is asked for.
const HEIGHT = 190;
const PLOT = { left: 46, right: 4, top: 20, bottom: 24 };

type ChartProps = {
  title: string;
  points: TrendPoint[];
  value: (point: TrendPoint) => number;
  axisLabel: (value: number) => string;
  whole?: boolean;
  // In the same units as the 660 it is wide.
  height?: number;
  // Draw a line through the values rather than a bar for each: for a
  // running total, where each value carries on from the one before.
  line?: boolean;
  // The last point the line runs to, when later ones have not happened
  // yet. All of them when left out.
  lineThrough?: number;
  // Earlier figures to set these against, point for point: drawn as a
  // faint dashed line over the chart.
  compare?: number[];
  // Dates to mark, by the `start` of the bar they fall in.
  markers: { start: string; label: string }[];
  hovered: number | null;
  onHover: (index: number | null) => void;
  // Given, a click on a bar's column picks it.
  onSelect?: (index: number) => void;
};

export default function TrendChart({
  title,
  points,
  value,
  axisLabel,
  whole = false,
  height: chartHeight = HEIGHT,
  line = false,
  lineThrough,
  compare = [],
  markers,
  hovered,
  onHover,
  onSelect,
}: ChartProps) {
  const plotWidth = WIDTH - PLOT.left - PLOT.right;
  const plotHeight = chartHeight - PLOT.top - PLOT.bottom;
  // No further than the chart itself goes.
  const compared = compare.slice(0, points.length);
  const top = axisTop(Math.max(...points.map(value), ...compared), whole);
  const band = plotWidth / points.length;
  // A 2px gap between bars, less only when the bars are thinner than that.
  const barWidth = Math.max(1, band - Math.min(2, band * 0.3));
  const y = (v: number) => PLOT.top + plotHeight - (v / top) * plotHeight;
  const baseline = PLOT.top + plotHeight;
  const center = (index: number) => PLOT.left + band * index + band / 2;
  // About eight labels along the bottom, however many bars there are.
  const tickEvery = Math.max(1, Math.ceil(points.length / 8));
  const drawn = points.slice(0, (lineThrough ?? points.length - 1) + 1);

  return (
    <TrendChartStyles>
      <svg
        viewBox={`0 0 ${WIDTH} ${chartHeight}`}
        role="img"
        aria-label={title}
        onMouseLeave={() => onHover(null)}
      >
        {[0, 1, 2, 3, 4].map(step => {
          const v = (top / 4) * step;
          return (
            <g key={step}>
              <line
                x1={PLOT.left}
                x2={WIDTH - PLOT.right}
                y1={y(v)}
                y2={y(v)}
                className={step === 0 ? 'axis' : 'grid'}
              />
              <text x={PLOT.left - 8} y={y(v) + 3.5} className="y-label">
                {axisLabel(v)}
              </text>
            </g>
          );
        })}

        {line && drawn.length > 1 && (
          <>
            <path
              d={`M${center(0)},${baseline} ${drawn
                .map((p, i) => `L${center(i)},${y(value(p))}`)
                .join(' ')} L${center(drawn.length - 1)},${baseline} Z`}
              className="area"
            />
            <path
              d={drawn
                .map((p, i) => `${i ? 'L' : 'M'}${center(i)},${y(value(p))}`)
                .join(' ')}
              className="line"
            />
          </>
        )}

        {points.map((point, index) => {
          const x = PLOT.left + band * index + (band - barWidth) / 2;
          const height = baseline - y(value(point));
          // Rounded at the data end, square on the baseline.
          const radius = Math.min(4, barWidth / 2, height);
          return (
            <g key={point.start}>
              {hovered === index && !line && (
                <rect
                  x={PLOT.left + band * index}
                  y={PLOT.top}
                  width={band}
                  height={plotHeight}
                  className="band"
                />
              )}
              {line && (hovered === index || points.length === 1) && (
                <>
                  <line
                    x1={center(index)}
                    x2={center(index)}
                    y1={PLOT.top}
                    y2={baseline}
                    className="crosshair"
                  />
                  {index < drawn.length && (
                    <circle
                      cx={center(index)}
                      cy={y(value(point))}
                      r={4}
                      className="point"
                    />
                  )}
                </>
              )}
              {!line && height > 0 && (
                <path
                  d={`M${x},${baseline} V${baseline - height + radius} Q${x},${
                    baseline - height
                  } ${x + radius},${baseline - height} H${
                    x + barWidth - radius
                  } Q${x + barWidth},${baseline - height} ${x + barWidth},${
                    baseline - height + radius
                  } V${baseline} Z`}
                  className={hovered === index ? 'bar hovered' : 'bar'}
                />
              )}
              {index % tickEvery === 0 && (
                <text
                  x={PLOT.left + band * index + band / 2}
                  y={chartHeight - 7}
                  className="x-label"
                >
                  {point.tick}
                </text>
              )}
              {/* The whole column is the hover target, not only the bar. */}
              <rect
                x={PLOT.left + band * index}
                y={PLOT.top}
                width={band}
                height={plotHeight + PLOT.bottom}
                className={onSelect ? 'hit pick' : 'hit'}
                onMouseEnter={() => onHover(index)}
                onClick={onSelect ? () => onSelect(index) : undefined}
              />
            </g>
          );
        })}

        {compared.length > 1 && (
          <path
            d={compared
              .map((v, i) => `${i ? 'L' : 'M'}${center(i)},${y(v)}`)
              .join(' ')}
            className="compare"
          />
        )}

        {markers.map(marker => {
          const index = points.findIndex(p => p.start === marker.start);
          if (index < 0) return null;
          const x = PLOT.left + band * index + band / 2;
          // Keep the word inside the plot at either end; a longer label
          // needs more room.
          const edge = Math.max(30, marker.label.length * 3);
          const anchor =
            x < PLOT.left + edge
              ? 'start'
              : x > WIDTH - PLOT.right - edge
              ? 'end'
              : 'middle';
          return (
            <g key={marker.label} className="marker">
              <line x1={x} x2={x} y1={PLOT.top - 6} y2={baseline} />
              <text x={x} y={PLOT.top - 10} textAnchor={anchor}>
                {marker.label}
              </text>
            </g>
          );
        })}
      </svg>
    </TrendChartStyles>
  );
}

const TrendChartStyles = styled.figure`
  margin: 0.375rem 0 0;

  svg {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
  }

  .grid {
    stroke: #e5e7eb;
    stroke-width: 1;
  }

  .axis {
    stroke: #9ca3af;
    stroke-width: 1;
  }

  .y-label,
  .x-label {
    font-size: 10.5px;
    fill: #6b7280;
    font-variant-numeric: tabular-nums;
  }

  .y-label {
    text-anchor: end;
  }

  .x-label {
    text-anchor: middle;
  }

  /* Near black unless the page sets its own ink (--chart-ink and
     --chart-ink-strong), so the app's blue stays for links and selected
     controls. */
  .bar {
    fill: var(--chart-ink, #374151);

    &.hovered {
      fill: var(--chart-ink-strong, #111827);
    }
  }

  .line {
    fill: none;
    stroke: var(--chart-line, var(--chart-ink, #1f2937));
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  /* Light enough to sit behind the figures, with a white edge so it
     still shows where it crosses a bar. */
  .compare {
    fill: none;
    stroke: #9ca3af;
    stroke-width: 1.5;
    stroke-dasharray: 4 3;
    stroke-linejoin: round;
    pointer-events: none;
    paint-order: stroke;
    filter: drop-shadow(0 0 1px #fff);
  }

  .area {
    fill: var(--chart-line, var(--chart-ink, #374151));
    opacity: var(--chart-area, 0.1);
  }

  .crosshair {
    stroke: #9ca3af;
    stroke-width: 1;
  }

  .point {
    fill: var(--chart-ink-strong, #111827);
    stroke: #fff;
    stroke-width: 2;
  }

  .marker {
    pointer-events: none;

    line {
      stroke: #6b7280;
      stroke-width: 1;
      stroke-dasharray: 3 3;
    }

    text {
      font-size: 10px;
      font-weight: 600;
      fill: #4b5563;
    }
  }

  .band {
    fill: #f3f4f6;
  }

  .hit {
    fill: transparent;

    &.pick {
      cursor: pointer;
    }
  }
`;
