import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { getColumnSortMeta, type SortRule } from '../utils/tableSort';

interface SortableTableHeaderProps {
  columnKey: string;
  label: string;
  sortRules: readonly SortRule[];
  onToggleSort: (columnKey: string) => void;
  align?: 'left' | 'center' | 'right';
  className?: string;
}

export function SortableTableHeader({
  columnKey,
  label,
  sortRules,
  onToggleSort,
  align = 'left',
  className = '',
}: SortableTableHeaderProps) {
  const meta = getColumnSortMeta(sortRules, columnKey);
  const isActive = meta.direction !== null;

  const ariaSort =
    meta.direction === 'asc'
      ? 'ascending'
      : meta.direction === 'desc'
        ? 'descending'
        : 'none';

  const alignClass =
    align === 'right'
      ? 'justify-end text-right'
      : align === 'center'
        ? 'justify-center text-center'
        : 'justify-start text-left';

  return (
    <th
      aria-sort={ariaSort}
      className={`px-3 py-2.5 text-xs font-semibold tracking-tight select-none ${
        align === 'right'
          ? 'text-right'
          : align === 'center'
            ? 'text-center'
            : 'text-left'
      } ${className}`}
    >
      <button
        type="button"
        onClick={() => onToggleSort(columnKey)}
        title={`Sắp xếp theo ${label} (hỗ trợ tối đa 3 cột, bấm lần lượt Tăng dần → Giảm dần → Bỏ sắp xếp)`}
        className={`group inline-flex w-full items-center gap-1.5 rounded px-1 py-0.5 transition-colors cursor-pointer ${alignClass} ${
          isActive
            ? 'text-blue-700 bg-blue-50/70 hover:bg-blue-100/70'
            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
        }`}
      >
        <span>{label}</span>
        {meta.direction === 'asc' ? (
          <ArrowUp className="w-3.5 h-3.5 shrink-0 text-blue-600" aria-hidden="true" />
        ) : meta.direction === 'desc' ? (
          <ArrowDown className="w-3.5 h-3.5 shrink-0 text-blue-600" aria-hidden="true" />
        ) : (
          <ArrowUpDown
            className="w-3.5 h-3.5 shrink-0 text-slate-400 opacity-50 group-hover:opacity-100 transition-opacity"
            aria-hidden="true"
          />
        )}
        {meta.priority !== null && (
          <span
            className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded bg-blue-600 text-white text-[10px] font-bold leading-none tabular-nums"
            aria-label={`Ưu tiên sắp xếp số ${meta.priority}`}
          >
            {meta.priority}
          </span>
        )}
      </button>
    </th>
  );
}
