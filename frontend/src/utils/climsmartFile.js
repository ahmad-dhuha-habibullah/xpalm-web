export function exportClimSmartOP(parameters, blockCode = 'xpalm') {
  const safeCode = String(blockCode || 'xpalm').replace(/[^a-zA-Z0-9_-]/g, '_');
  const payload = {
    format: 'climsmart-op-config',
    version: '1.0',
    block: safeCode,
    exported_at: new Date().toISOString(),
    parameters,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/x-climsmart-op',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeCode}.climsmartOP`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function importClimSmartOP(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const nextParams =
          parsed && parsed.format === 'climsmart-op-config' && parsed.parameters
            ? parsed.parameters
            : parsed;
        if (!nextParams || typeof nextParams !== 'object') {
          reject(new Error('File does not contain a valid parameter object.'));
          return;
        }
        resolve({
          parameters: nextParams,
          block: parsed?.block || null,
          exportedAt: parsed?.exported_at || null,
        });
      } catch (err) {
        reject(new Error('Invalid .climsmartOP JSON file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsText(file);
  });
}
