import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { MonthlySales } from '../models/sale';
import { niceStep } from '../utils/chart.util';
import { formatCount, formatPrice } from '../utils/format.util';

interface Series {
  key: 'revenue' | 'margin';
  label: string;
}

const SERIES: Series[] = [
  { key: 'revenue', label: 'Chiffre d’affaires' },
  { key: 'margin', label: 'Bénéfice réalisé' },
];

const HEIGHT = 240;
const MARGIN = { top: 12, right: 16, bottom: 28, left: 64 };
const BAR_GAP = 2;
const MAX_BAR_WIDTH = 24;
const BAR_RADIUS = 4;
const X_LABEL_WIDTH = 80;
const TOOLTIP_HALF_WIDTH = 120;

/** Chiffre d'affaires et bénéfice de chaque mois, côte à côte. */
@Component({
  selector: 'app-sales-chart',
  templateUrl: './sales-chart.component.html',
  styleUrls: ['../styles/chart.css', './sales-chart.component.css'],
})
export class SalesChartComponent {
  readonly months = input.required<MonthlySales[]>();
  readonly series = SERIES;
  readonly margin = MARGIN;
  readonly height = HEIGHT;
  readonly formatPrice = formatPrice;
  readonly width = signal(640);
  readonly hovered = signal<number | null>(null);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const observer = new ResizeObserver(([entry]) =>
        this.width.set(Math.max(280, Math.floor(entry.contentRect.width))),
      );
      observer.observe(this.host.nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  // Changer de période peut retirer le mois survolé.
  readonly active = computed(() => {
    const index = this.hovered();
    return index !== null && index < this.months().length ? index : null;
  });

  // Zéro est toujours visible : les barres partent de lui, une perte descend.
  private readonly domain = computed(() => {
    const values = this.months().flatMap(({ revenue, margin }) => [
      Number(revenue),
      Number(margin),
    ]);
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const step = niceStep(max - min || 1);
    return {
      min: Math.floor(min / step) * step,
      max: Math.ceil(max / step) * step || step,
      step,
    };
  });

  readonly bandWidth = computed(
    () => (this.width() - MARGIN.left - MARGIN.right) / this.months().length,
  );

  bandX(index: number): number {
    return MARGIN.left + index * this.bandWidth();
  }

  private center(index: number): number {
    return this.bandX(index) + this.bandWidth() / 2;
  }

  y(value: number): number {
    const { min, max } = this.domain();
    const inner = HEIGHT - MARGIN.top - MARGIN.bottom;
    return MARGIN.top + (1 - (value - min) / (max - min)) * inner;
  }

  readonly yTicks = computed(() => {
    const { min, max, step } = this.domain();
    const count = Math.round((max - min) / step);
    return Array.from({ length: count + 1 }, (_, index) => {
      const value = min + index * step;
      return { value, y: this.y(value), label: formatCount(value) };
    });
  });

  readonly xTicks = computed(() => {
    const every = Math.ceil(X_LABEL_WIDTH / this.bandWidth());
    const last = this.months().length - 1;
    return this.months()
      .map(({ month }, index) => ({
        index,
        x: this.center(index),
        label: this.monthLabel(month, 'short'),
      }))
      .filter(({ index }) => (last - index) % every === 0);
  });

  // L'extrémité est arrondie, la base reste carrée sur la ligne du zéro.
  readonly bars = computed(() => {
    const width = Math.max(
      1,
      Math.min(MAX_BAR_WIDTH, this.bandWidth() * 0.35 - BAR_GAP / 2),
    );
    const base = this.y(0);
    return this.months().flatMap((month, index) =>
      SERIES.map(({ key }, position) => {
        const left =
          this.center(index) +
          (position === 0 ? -width - BAR_GAP / 2 : BAR_GAP / 2);
        const right = left + width;
        const end = this.y(Number(month[key]));
        const radius = Math.min(BAR_RADIUS, width / 2, Math.abs(end - base));
        const shoulder = end + (end < base ? radius : -radius);
        return {
          id: `${month.month}-${key}`,
          key,
          path:
            `M${left},${base}V${shoulder}Q${left},${end} ${left + radius},${end}` +
            `H${right - radius}Q${right},${end} ${right},${shoulder}V${base}Z`,
        };
      }),
    );
  });

  readonly tooltip = computed(() => {
    const index = this.active();
    if (index === null) return null;
    const month = this.months()[index];
    return {
      x: Math.min(
        Math.max(this.center(index), TOOLTIP_HALF_WIDTH),
        this.width() - TOOLTIP_HALF_WIDTH,
      ),
      month: this.monthLabel(month.month),
      rows: SERIES.map(({ key, label }) => ({
        key,
        label,
        value: formatPrice(month[key]),
      })),
    };
  });

  readonly summary = computed(() => {
    const months = this.months();
    const first = this.monthLabel(months[0].month);
    const last = this.monthLabel(months[months.length - 1].month);
    return `Chiffre d’affaires et bénéfice par mois, de ${first} à ${last}. Flèches gauche et droite pour parcourir les mois.`;
  });

  readonly reversed = computed(() => [...this.months()].reverse());

  hover(event: PointerEvent): void {
    const box = (event.currentTarget as SVGElement).getBoundingClientRect();
    const index = Math.floor(
      (event.clientX - box.left - MARGIN.left) / this.bandWidth(),
    );
    const last = this.months().length - 1;
    this.hovered.set(Math.min(last, Math.max(0, index)));
  }

  step(event: KeyboardEvent): void {
    const last = this.months().length - 1;
    const current = this.active();
    if (event.key === 'ArrowLeft') {
      this.hovered.set(current === null ? last : Math.max(0, current - 1));
    } else if (event.key === 'ArrowRight') {
      this.hovered.set(current === null ? 0 : Math.min(last, current + 1));
    } else return;
    event.preventDefault();
  }

  monthLabel(month: string, format: 'short' | 'long' = 'long'): string {
    return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('fr-CH', {
      month: format,
      year: 'numeric',
      timeZone: 'UTC',
    });
  }
}
