// Saves a CSV built in the browser as a file.
export function downloadCsv(fileName: string, csv: string) {
  // The byte order mark makes Excel read the file as UTF-8.
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${fileName}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Not straight away: some browsers have not started on the file yet.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
