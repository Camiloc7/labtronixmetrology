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

/** Dedupe por número base, conservando la versión que trae extensiones. */
function dedupePhones(values: string[]): string[] {
  const map = new Map<string, string>();
  for (const value of values) {
    const key = value.split(' Ext.')[0];
    const prev = map.get(key);
    if (!prev || (value.includes(' Ext.') && !prev.includes(' Ext.'))) {
      map.set(key, value);
    }
  }
  return [...map.values()];
}

function phoneCandidates(fragment: string): { digits: string[]; ext: string | null } {
  let ext: string | null = null;
  const cleaned = fragment.replace(
    /(?:ext|extension)\s*\.?\s*:?\s*(\d+)/gi,
    (_m, n) => {
      ext = n;
      return ' ';
    },
  );
  const parts = cleaned
    .split(/-+/)
    .map((p) => p.replace(/\D/g, ''))
    .filter(Boolean);
  if (
    parts.length > 1 &&
    parts.every((p) => p.length <= 4) &&
    parts.join('').length >= 7
  ) {
    return { digits: [parts.join('')], ext };
  }
  return { digits: parts, ext };
}

export function splitPhones(value: string): string[] {
  if (!value || !value.trim()) return [];
  const out: string[] = [];

  const appendExt = (index: number, values: string[]) => {
    if (index < 0 || !values.length) return;
    const existing = out[index].match(/ Ext\. (.+)$/);
    const all = existing ? [...existing[1].split(', '), ...values] : values;
    out[index] = `${out[index].replace(/ Ext\. .+$/, '')} Ext. ${[...new Set(all)].join(', ')}`;
  };

  for (const fragment of value.split(/[\/;,\n]+/)) {
    const { digits, ext } = phoneCandidates(fragment);
    const nums: string[] = [];
    const extensions: string[] = [];
    if (ext) extensions.push(ext);

    for (const part of digits) {
      for (const n of splitDigitRuns(part)) {
        if (n.length >= 7) nums.push(n);
        else if (n.length >= 3) extensions.push(n);
      }
    }
    if (!nums.length) {
      appendExt(out.length - 1, extensions);
      continue;
    }
    out.push(...nums);
    appendExt(out.length - 1, extensions);
  }

  return dedupePhones(out);
}
