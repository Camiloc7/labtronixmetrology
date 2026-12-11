import type {
  ClientContact,
  ClientContactType,
} from '../../clients/entities/client.entity';

/**
 * Normaliza un valor de celda de Excel a texto plano.
 * ExcelJS entrega correos con hipervínculo como objetos { text, hyperlink }.
 */
export function normalizeText(value: any): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') {
    const text = (value as any).text ?? (value as any).result ?? (value as any).hyperlink;
    if (text !== undefined && text !== null) {
      const str = String(text)
        .replace(/^mailto:/i, '')
        .trim();
      return str === '' ? null : str;
    }
    return null;
  }
  const str = String(value).replace(/[\n\r]+/g, ' ').trim();
  return str === '' ? null : str;
}

export function normalizeNit(nit: any): string | null {
  const str = normalizeText(nit);
  if (!str) return null;
  const clean = str.replace(/[.,\s]/g, '');
  if (clean === '-' || clean === '') return null;
  return clean;
}

export function parseActive(value: any): boolean | null {
  const raw = normalizeText(value);
  if (!raw) return null;
  const v = raw.toLowerCase();
  if (['activo', 'active', 'si', 'sí', '1', 'true'].includes(v)) return true;
  if (['inactivo', 'inactive', 'no', '0', 'false'].includes(v)) return false;
  return null;
}

/**
 * Un cliente puede traer varios teléfonos en una misma celda, separados por
 * "/", ";", "," o salto de línea. Las extensiones ("Ext. 1103") se conservan
 * junto al número al que pertenecen.
 */
export function splitPhones(value: any): string[] {
  const raw = normalizeText(value);
  if (!raw) return [];
  const parts = raw
    .split(/[\/;,\n]+|\s{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (/^(ext|ext\.|extension|exts)\b/i.test(part) && out.length) {
      out[out.length - 1] += ` ${part}`;
    } else {
      out.push(part);
    }
  }
  return dedupeBy(out, (p) => p.replace(/\D/g, ''));
}

/** Igual que splitPhones, pero para correos (separados por ";", "," o espacios). */
export function splitEmails(value: any): string[] {
  const raw = normalizeText(value);
  if (!raw) return [];
  return dedupeBy(
    raw
      .split(/[;,\/\s]+/)
      .map((e) => e.replace(/^mailto:/i, '').trim())
      .filter((e) => e.includes('@')),
    (e) => e.toLowerCase(),
  );
}

function dedupeBy(values: string[], key: (v: string) => string): string[] {  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const k = key(value) || value;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(value);
    }
  }
  return out;
}

// Orden importa: la primera regla que coincida define el cargo.
const ROLE_PATTERNS: { re: RegExp; type: ClientContactType; position: string }[] = [
  { re: /metrolog/i, type: 'TECNICO', position: 'Metrología' },
  { re: /direccion\.tecnica|dirección\.técnica/i, type: 'TECNICO', position: 'Dirección técnica' },
  { re: /calidad|quality/i, type: 'TECNICO', position: 'Calidad' },
  { re: /operari/i, type: 'TECNICO', position: 'Operario' },
  { re: /laborator/i, type: 'TECNICO', position: 'Laboratorio' },
  { re: /tecnico|técnico|soporte|tecnicoetv/i, type: 'TECNICO', position: 'Soporte técnico' },
  { re: /administrac|administrativ|admin\b/i, type: 'COMPRAS', position: 'Administración' },
  { re: /facturac|factura|contab|tesorer/i, type: 'COMPRAS', position: 'Facturación' },
  { re: /compras|proveedores/i, type: 'COMPRAS', position: 'Compras' },
  { re: /gerenc|gerent|jefe|director/i, type: 'GENERAL', position: 'Gerencia' },
  { re: /coordin/i, type: 'GENERAL', position: 'Coordinación' },
  { re: /ventas|comercial/i, type: 'COMPRAS', position: 'Ventas' },
  { re: /ingenier|^ing\b|ingeniero/i, type: 'TECNICO', position: 'Ingeniero' },
];

/**
 * El Excel no trae una columna "Cargo" poblada, pero el tratamiento del nombre
 * (Ing., Sr., Sra.) y el correo (administracion@, facturacion@, calidad@,
 * metrologia@, compras@...) permiten inferir el rol del contacto.
 */
export function inferContactRole(
  name: string | null,
  emails: string[],
  explicitPosition?: string | null,
): { type: ClientContactType; position: string | null } {
  const text = [name || '', ...emails].join(' ').toLowerCase();
  const match = ROLE_PATTERNS.find((p) => p.re.test(text));
  if (match) {
    return { type: match.type, position: explicitPosition || match.position };
  }
  if (/^(ing)\b/i.test((name || '').trim())) {
    return { type: 'TECNICO', position: explicitPosition || 'Ingeniero' };
  }
  if (/^(sr|sra|srta|dr|dra)\b/i.test((name || '').trim())) {
    return { type: 'GENERAL', position: explicitPosition || 'Contacto general' };
  }
  return { type: 'GENERAL', position: explicitPosition || null };
}

/**
 * Las columnas legacy (phone, email, telefono_*) tienen límite de longitud.
 * Se guarda ahí una versión compacta; la lista completa va en contacts[].
 */
export function joinForLegacy(
  values: string[],
  maxLength = 100,
  separator = ' / ',
): string | null {
  if (!values.length) return null;
  const joined = values.join(separator);
  return joined.length > maxLength ? joined.slice(0, maxLength) : joined;
}

export interface ParsedClientRow {
  codCliente: string | null;
  companyName: string | null;
  nit: string | null;
  address: string | null;
  city: string | null;
  notes: string | null;
  isActive: boolean | null;
  /** Nombre de la persona de contacto (CONTACTO_TEC / Contacto / CONTACTO_COM). */
  contactName: string | null;
  /** TODOS los teléfonos, uniendo Telefono y TELEFONO_COM, sin repetidos. */
  phones: string[];
  /** TODOS los correos, sin repetidos. */
  emails: string[];
  tecnicoPhones: string[];
  comercialPhones: string[];
  position: string | null;
  contactType: ClientContactType;
  contact: ClientContact | null;
}

/**
 * Interpreta una fila de cualquier hoja de clientes, tanto del formato real
 * (NombreEmpresa, Contacto, Telefono, Email, TELEFONO_COM, CONTACTO_TEC,
 * Cargo, Estado...) como del legacy (RAZON_SOCIAL, CUIDAD, EMAIL_TEC...).
 */
export function parseClientRow(row: Record<string, any>): ParsedClientRow {
  const get = (...keys: string[]): string | null => {
    for (const key of keys) {
      const value = normalizeText(row[key]);
      if (value) return value;
    }
    return null;
  };

  const codCliente = get('COD_CLIENTE', 'COD_CLIENTE_2');
  const companyName = get('RAZON_SOCIAL', 'NombreEmpresa', 'CLIENTE');
  const nit = normalizeNit(row['NIT']);
  const contactName = get(
    'CONTACTO_TEC',
    'Contacto',
    'CONTACTO',
    'CONTACTO_COM',
    'contact_name',
  );
  const explicitPosition = get('Cargo', 'CARGO', 'cargo');

  const tecnicoPhones = splitPhones(
    row['TELEFONO_TEC'] ?? row['Telefono'] ?? row['Teléfono'] ?? row['TELEFONO'],
  );
  const comercialPhones = splitPhones(row['TELEFONO_COM']);
  const phones = dedupeBy(
    [...tecnicoPhones, ...comercialPhones],
    (p) => p.replace(/\D/g, ''),
  );

  const emails = dedupeBy(
    [
      ...splitEmails(row['Email'] ?? row['EMAIL'] ?? row['Correo']),
      ...splitEmails(row['EMAIL_COM'] ?? row['EMAIL_TEC']),
    ],
    (e) => e.toLowerCase(),
  );

  const { type, position } = inferContactRole(contactName, emails, explicitPosition);

  const contact: ClientContact | null =
    contactName || phones.length || emails.length
      ? {
          id: `import-${(codCliente || nit || (companyName || 'row').slice(0, 30)).toString()}`,
          type,
          name: contactName || companyName || 'Contacto',
          position: position || undefined,
          phones,
          emails,
          isPrimary: true,
        }
      : null;

  return {
    codCliente,
    companyName,
    nit,
    address: get('DIRECCION', 'Dirección', 'Direccion'),
    city: get('CUIDAD', 'CIUDAD', 'Ciudad'),
    notes: get('Observaciones', 'OBSERVACIONES', 'Notas'),
    isActive: parseActive(row['Estado'] ?? row['ESTADO']),
    contactName,
    phones,
    emails,
    tecnicoPhones,
    comercialPhones,
    position,
    contactType: type,
    contact,
  };
}
