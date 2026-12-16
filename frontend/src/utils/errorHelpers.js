export function detectWeatherRhIssues(weatherRows) {
  if (!Array.isArray(weatherRows) || weatherRows.length === 0) return [];
  const rhCols = ['Rh', 'Rh_min', 'Rh_max', 'rh', 'rh_min', 'rh_max'];
  const sample = weatherRows[0] || {};
  const activeCols = Object.keys(sample).filter((k) =>
    rhCols.some((r) => r.toLowerCase() === k.toLowerCase())
  );
  const issues = [];
  for (let i = 0; i < weatherRows.length; i++) {
    const row = weatherRows[i];
    for (const col of activeCols) {
      const val = Number(row[col]);
      if (Number.isFinite(val) && val > 1.0001) {
        issues.push({
          rowIndex: i,
          col,
          value: val,
          date: row.date || ''
        });
      }
    }
  }
  return issues;
}

export function normalizeWeatherRh(weatherRows) {
  if (!Array.isArray(weatherRows)) return weatherRows;
  return weatherRows.map((row) => {
    const next = { ...row };
    for (const key of Object.keys(next)) {
      if (['rh', 'rh_min', 'rh_max', 'rhmin', 'rhmax'].includes(key.toLowerCase())) {
        const v = Number(next[key]);
        if (Number.isFinite(v) && v > 1.0001) {
          next[key] = Number((v / 100.0).toFixed(4));
        }
      }
    }
    return next;
  });
}

export function parseApiError(errOrPayload) {
  if (!errOrPayload) {
    return {
      code: 'UNKNOWN_ERROR',
      title: 'Unexpected Error',
      message: 'An unknown error occurred.',
      hint: '',
      location: null,
      auto_fix: null
    };
  }
  if (errOrPayload.status === 'error') {
    return {
      code: errOrPayload.code || 'ENGINE_ERROR',
      title: errOrPayload.title || 'Engine Error',
      message: errOrPayload.message || 'Operation failed.',
      hint: errOrPayload.hint || '',
      location: errOrPayload.location || null,
      auto_fix: errOrPayload.auto_fix || null
    };
  }
  return {
    code: 'CLIENT_ERROR',
    title: 'Request Failed',
    message: errOrPayload.message || String(errOrPayload),
    hint: 'Check network connectivity to the Julia Oxygen.jl server.',
    location: null,
    auto_fix: null
  };
}
