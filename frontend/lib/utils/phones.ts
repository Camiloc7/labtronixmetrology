/**
 * Normalización de teléfonos en el cliente, coherente con
 * backend/src/common/utils/client-import.ts.
 *
 * Se conservan los dígitos tal cual (sin añadir indicativos ni cambiar el
 * largo), se quitan guiones, paréntesis y espacios, y cuando hay varios
 * números se separa cada bloque de 10 dígitos que empiece en 3 (celular).
 * La extensión se conserva como sufijo "Ext. N".
 */

const MOBILE_10 = /^3[01235]\d{8}$/;

function splitDigitRuns(digits: string): string[] {
  if (!digits) return [];
  const out: string[] = [];
  let buffer = '';
  let i = 0;
  while (i < digits.length) {
    const candidate = digits.slice(i, i + 10);
    if (MOBILE_10.test(candidate)) {
      if (buffer) {
        out.push(buffer);
        buffer = '';
      }
      out.push(candidate);
      i += 10;
    } else {
      buffer += digits[i];
      i++;
    }
  }
  if (buffer) out.push(buffer);
  return out;
}

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.replace(/\D/g, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function splitPhones(value: string): string[] {
  if (!value || !value.trim()) return [];
  const out: string[] = [];

  for (const fragment of value.split(/[\/;,\n]+/)) {
    let ext: string | null = null;
    const cleaned = fragment.replace(
      /(?:ext|extension)\s*\.?\s*:?\s*(\d+)/gi,
      (_m, n) => {
        ext = n;
        return ' ';
      },
    );
    const digits = cleaned.replace(/\D/g, '');
    const nums = splitDigitRuns(digits).filter((n) => n.length >= 7);
    if (!nums.length) continue;
    if (ext) nums[nums.length - 1] += ` Ext. ${ext}`;
    out.push(...nums);
  }

  return dedupe(out);
}
