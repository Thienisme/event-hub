/** Tạo CSV UTF-8 có BOM cho Excel và vô hiệu hóa công thức ở đầu ô. */
export function createCsv(rows: readonly (readonly (string | number | null)[])[]): string {
  const lines = rows.map((row) => row.map((cell) => {
    const value = String(cell ?? '');
    const safe = /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
    return /[,"\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  }).join(','));

  return '\uFEFF' + lines.join('\r\n');
}
