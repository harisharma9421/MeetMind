export function toCamel(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
  const output = {};
  for (const [key, value] of Object.entries(row)) {
    const camel = key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
    output[camel] = value;
  }
  return output;
}

export function mapRows(rows) {
  return rows.map((row) => toCamel(row));
}
