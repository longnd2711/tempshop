import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import type { ParsedExcelImportResult } from '../utils/adminExcelLogic';

export interface PreviewColumn {
  label: string;
  align?: 'left' | 'right';
}

interface AdminExcelToolbarProps<T> {
  entityLabel: string;
  onDownloadTemplate: () => void;
  onExportExcel: () => void;
  exportCount: number;
  parseImportFile: (
    data: ArrayBuffer | string,
    fileName: string,
  ) => ParsedExcelImportResult<T>;
  getPreviewCells: (row: T) => string[];
  previewColumns: PreviewColumn[];
  onCommitImport: (rows: T[]) => Promise<{
    successCount: number;
    errorCount: number;
    errors: string[];
  }>;
  compact?: boolean;
}

export function AdminExcelToolbar<T>({
  entityLabel,
  onDownloadTemplate,
  onExportExcel,
  exportCount,
  parseImportFile,
  getPreviewCells,
  previewColumns,
  onCommitImport,
  compact = false,
}: AdminExcelToolbarProps<T>) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsedResult, setParsedResult] =
    useState<ParsedExcelImportResult<T> | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    successCount: number;
    errorCount: number;
    errors: string[];
  } | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportError(null);
    setImportResult(null);
    setSelectedFileName(file.name);

    try {
      const lower = file.name.toLowerCase();
      const data = lower.endsWith('.csv')
        ? await file.text()
        : await file.arrayBuffer();
      const parsed = parseImportFile(data, file.name);
      if (parsed.errorMessage && parsed.rows.length === 0) {
        setParsedResult(null);
        setImportError(parsed.errorMessage);
        return;
      }
      setParsedResult(parsed);
    } catch (err) {
      setParsedResult(null);
      setImportError(
        err instanceof Error ? err.message : 'Không thể đọc file đã chọn.',
      );
    }
  };

  const handleConfirmImport = async () => {
    if (!parsedResult || parsedResult.rows.length === 0 || isImporting) return;
    setIsImporting(true);
    setImportError(null);
    try {
      const res = await onCommitImport(parsedResult.rows);
      setImportResult(res);
      if (res.successCount > 0 && res.errorCount === 0) {
        setParsedResult(null);
      }
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Lỗi khi nhập dữ liệu vào hệ thống.',
      );
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="space-y-2">
      <div
        className={`flex flex-wrap items-center gap-2 ${
          compact ? '' : 'rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 mr-1">
          <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
          Excel / CSV ({entityLabel}):
        </span>

        <button
          type="button"
          onClick={onDownloadTemplate}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <Download className="h-3.5 w-3.5 text-slate-600" />
          Tải file mẫu
        </button>

        <button
          type="button"
          onClick={onExportExcel}
          disabled={exportCount === 0}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 transition-colors cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Xuất Excel ({exportCount})
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Upload className="h-3.5 w-3.5" />
          Nhập Excel / CSV
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={(e) => void handleFileChange(e)}
          className="hidden"
        />
      </div>

      {importError && (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <span className="inline-flex items-center gap-1.5">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {importError}
          </span>
          <button
            type="button"
            onClick={() => setImportError(null)}
            className="text-red-600 hover:text-red-800 cursor-pointer"
            aria-label="Đóng thông báo lỗi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {importResult && (
        <div
          className={`flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            importResult.errorCount > 0
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              Đã nhập thành công {importResult.successCount} {entityLabel}
              {importResult.errorCount > 0
                ? `, lỗi ${importResult.errorCount} dòng.`
                : '.'}
            </p>
            {importResult.errors.length > 0 && (
              <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                {importResult.errors.slice(0, 5).map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            onClick={() => setImportResult(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="Đóng thông báo kết quả"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {parsedResult && parsedResult.rows.length > 0 && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-slate-900">
                Xem trước dữ liệu nhập ({selectedFileName})
              </p>
              <p className="text-xs text-slate-600 mt-0.5">
                Hợp lệ: <strong>{parsedResult.rows.length}</strong> · Khớp cập nhật:{' '}
                <strong>{parsedResult.matchedCount}</strong> · Tạo mới:{' '}
                <strong>{parsedResult.newCount}</strong>
                {parsedResult.skippedCount > 0 && (
                  <>
                    {' '}
                    · Bỏ qua: <strong className="text-amber-700">{parsedResult.skippedCount}</strong>
                  </>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setParsedResult(null)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isImporting}
                onClick={() => void handleConfirmImport()}
                className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {isImporting
                  ? 'Đang nhập dữ liệu...'
                  : `Xác nhận nhập ${parsedResult.rows.length} ${entityLabel}`}
              </button>
            </div>
          </div>

          {parsedResult.errors.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 space-y-0.5">
              {parsedResult.errors.slice(0, 5).map((err, idx) => (
                <p key={idx}>• {err}</p>
              ))}
              {parsedResult.errors.length > 5 && (
                <p>... và {parsedResult.errors.length - 5} cảnh báo khác.</p>
              )}
            </div>
          )}

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-2.5 py-2 text-left w-10">#</th>
                  {previewColumns.map((col, idx) => (
                    <th
                      key={idx}
                      className={`px-2.5 py-2 font-semibold ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {parsedResult.rows.slice(0, 8).map((row, rowIdx) => {
                  const cells = getPreviewCells(row);
                  return (
                    <tr key={rowIdx} className="hover:bg-slate-50/70">
                      <td className="px-2.5 py-1.5 text-slate-400">{rowIdx + 1}</td>
                      {previewColumns.map((col, colIdx) => (
                        <td
                          key={colIdx}
                          className={`px-2.5 py-1.5 text-slate-800 ${
                            col.align === 'right' ? 'text-right tabular-nums' : 'text-left'
                          }`}
                        >
                          {cells[colIdx] ?? ''}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {parsedResult.rows.length > 8 && (
              <div className="px-3 py-1.5 text-[11px] text-slate-500 bg-slate-50 border-t border-slate-100">
                Đang hiển thị 8 / {parsedResult.rows.length} dòng đầu tiên...
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
