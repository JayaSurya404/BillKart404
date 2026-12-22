type CodedItem = {
  barcode: string | null;
  sku: string | null;
  active: boolean;
  available: boolean;
};

// A keyboard scanner sends a string followed by Enter. Preserve leading zeroes
// and reject collisions even when one of the matching products is unavailable.
export function scanMatch<T extends CodedItem>(items: T[], raw: string) {
  const code = raw.trim();
  if (!code) return;
  const matches = items.filter(
    (item) => item.barcode === code || item.sku === code.toUpperCase(),
  );
  if (matches.length === 1 && matches[0].active && matches[0].available)
    return matches[0];
}
