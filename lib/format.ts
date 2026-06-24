export function formatNumber(value: unknown, maxDecimals = 2) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) return "0";
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: maxDecimals,
    minimumFractionDigits: 0
  }).format(number);
}

export function formatFuel(value: unknown) {
  return formatNumber(value, 2);
}
