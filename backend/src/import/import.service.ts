import { Injectable, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as ExcelJS from 'exceljs';
import { Client } from '../clients/entities/client.entity';
import { Quote } from '../quotes/entities/quote.entity';
import { ServiceTracking } from '../quotes/entities/service-tracking.entity';
import { EquipmentReception } from '../equipment/entities/equipment-reception.entity';

function normalizeNit(nit: any): string | null {
  if (!nit) return null;
  const str = String(nit).replace(/[.,\s]/g, '');
  if (str === '-' || str === '') return null;
  return str;
}

function normalizeText(value: any): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') {
    if ('text' in (value as any) && (value as any).text) return String((value as any).text).trim();
    if ('result' in (value as any) && (value as any).result) return String((value as any).result).trim();
    if ('hyperlink' in (value as any) && (value as any).hyperlink) return String((value as any).text || (value as any).hyperlink).trim();
  }
  const str = String(value).trim();
  return str === '' ? null : str;
}

function parseActive(value: any): boolean | null {
  const raw = normalizeText(value);
  if (!raw) return null;
  const v = raw.toLowerCase();
  if (['activo', 'active', 'si', 'sí', '1', 'true'].includes(v)) return true;
  if (['inactivo', 'inactive', 'no', '0', 'false'].includes(v)) return false;
  return null;
}

@Injectable()
export class ImportService {
  constructor(
    @InjectRepository(Client)
    private readonly clientRepo: Repository<Client>,
    @InjectRepository(Quote)
    private readonly quoteRepo: Repository<Quote>,
    @InjectRepository(ServiceTracking)
    private readonly trackingRepo: Repository<ServiceTracking>,
    @InjectRepository(EquipmentReception)
    private readonly receptionRepo: Repository<EquipmentReception>,
  ) {}

  async processExcel(buffer: Buffer) {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch (e) {
      throw new BadRequestException('El archivo no es un Excel válido');
    }

    const result = {
      clientesImportados: 0,
      cotizacionesImportadas: 0,
      recepcionesImportadas: 0,
      errores: [] as string[],
    };

    // 1. Process "Clientes" (supports legacy "Clientes" and real "Clientes..." sheets)
    let sheetClientes = workbook.getWorksheet('Clientes');
    if (!sheetClientes) {
      sheetClientes = workbook.worksheets.find((s) => {
        const name = s.name
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        return name.includes('cliente');
      });
    }
    if (!sheetClientes) {
      sheetClientes = workbook.worksheets.find((s) => {
        const headers = this.getHeaders(s);
        return headers.includes('NIT') && (headers.includes('RAZON_SOCIAL') || headers.includes('NombreEmpresa'));
      });
    }

    // In-memory cache for speed
    const dbClients = await this.clientRepo.find();
    const clientByNit = new Map<string, Client>();
    const clientByName = new Map<string, Client>();
    const clientByCod = new Map<string, Client>();

    for (const c of dbClients) {
      if (c.nit) clientByNit.set(c.nit, c);
      if (c.companyName) clientByName.set(this.normalizeCompanyKey(c.companyName), c);
      if (c.codCliente) clientByCod.set(String(c.codCliente).trim(), c);
    }

    if (sheetClientes) {
      const rows = this.extractData(sheetClientes);

      for (const row of rows) {
        try {
          const codCliente = normalizeText(row['COD_CLIENTE'] || row['COD_CLIENTE_2']);
          const companyName = normalizeText(row['RAZON_SOCIAL'] || row['NombreEmpresa'] || row['CLIENTE']);
          const normalizedNit = normalizeNit(row['NIT']);

          // Skip empty/template rows
          if (!companyName && !normalizedNit && !codCliente) continue;
          if (!companyName) continue;

          let client: Client | null = null;

          if (normalizedNit && clientByNit.has(normalizedNit)) {
            client = clientByNit.get(normalizedNit)!;
          }
          if (!client && codCliente && clientByCod.has(codCliente)) {
            client = clientByCod.get(codCliente)!;
          }
          const companyKey = this.normalizeCompanyKey(companyName);
          if (!client && companyKey && clientByName.has(companyKey)) {
            client = clientByName.get(companyKey)!;
          }

          if (!client) {
            client = this.clientRepo.create();
          }

          client.codCliente = (codCliente || client.codCliente || null) as any;
          client.companyName = companyName;
          client.nit = (normalizedNit || client.nit || null) as any;
          client.address = (normalizeText(row['DIRECCION'] || row['Dirección'] || row['Direccion']) || null) as any;
          client.city = (normalizeText(row['CUIDAD'] || row['CIUDAD'] || row['Ciudad']) || null) as any;

          // Real client sheet uses generic contact fields; legacy uses TEC/COM columns.
          const genericContact = normalizeText(row['Contacto'] || row['CONTACTO']);
          const genericPhone = normalizeText(row['Telefono'] || row['Teléfono'] || row['TELEFONO']);
          const genericEmail = normalizeText(row['Email'] || row['EMAIL'] || row['Correo']);

          client.contactoTecnico = (normalizeText(row['CONTACTO_TEC']) || null) as any;
          client.emailTecnico = (normalizeText(row['EMAIL_TEC']) || null) as any;
          client.telefonoTecnico = (normalizeText(row['TELEFONO_TEC']) || null) as any;

          client.contactoComercial = (normalizeText(row['CONTACTO_COM'] || genericContact) || null) as any;
          client.emailComercial = (normalizeText(row['EMAIL_COM'] || genericEmail) || null) as any;
          client.telefonoComercial = (normalizeText(row['TELEFONO_COM'] || genericPhone) || null) as any;

          // Keep legacy primary contact in sync for listings that use it.
          if (!client.contactName) client.contactName = (client.contactoComercial || client.contactoTecnico || genericContact || null) as any;
          if (!client.email) client.email = (client.emailComercial || client.emailTecnico || genericEmail || null) as any;
          if (!client.phone) client.phone = (client.telefonoComercial || client.telefonoTecnico || genericPhone || null) as any;

          const notes = normalizeText(row['Observaciones'] || row['OBSERVACIONES']);
          client.notes = (notes || null) as any;

          const active = parseActive(row['Estado'] ?? row['ESTADO']);
          if (active !== null) client.isActive = active;

          // Build contacts[] when the sheet provides structured contact info.
          const contactName = genericContact || client.contactoComercial || client.contactoTecnico;
          const contactEmail = genericEmail || client.emailComercial || client.emailTecnico;
          const contactPhone = genericPhone || client.telefonoComercial || client.telefonoTecnico;
          const contactPosition = normalizeText(row['Cargo'] || row['CARGO']);
          if ((!client.contacts || client.contacts.length === 0) && (contactName || contactEmail || contactPhone)) {
            client.contacts = [{
              id: `import-${(codCliente || normalizedNit || companyKey || 'row').toString().slice(0, 40)}`,
              type: 'COMPRAS',
              name: contactName || companyName,
              position: contactPosition || undefined,
              phones: contactPhone ? [contactPhone] : [],
              emails: contactEmail ? [contactEmail] : [],
              isPrimary: true,
            }];
          }

          client = await this.clientRepo.save(client);

          // Update Cache
          if (client.nit) clientByNit.set(client.nit, client);
          if (client.companyName) clientByName.set(this.normalizeCompanyKey(client.companyName), client);
          if (client.codCliente) clientByCod.set(String(client.codCliente).trim(), client);

          result.clientesImportados++;
        } catch (e: any) {
          result.errores.push(
            `Error en cliente ${row['RAZON_SOCIAL'] || row['NombreEmpresa'] || row['NIT'] || 'fila'}: ${e.message}`,
          );
        }
      }
    } else {
      result.errores.push('No se encontró la hoja de clientes (esperada "Clientes" o una hoja con columnas NIT/NombreEmpresa)');
    }

    // 2. Process "Cotizaciones"
    const sheetCotizaciones = workbook.getWorksheet('Cotizaciones');

    // In-memory cache for Quotes and Tracking
    const dbQuotes = await this.quoteRepo.find();
    const quoteByNumber = new Map<string, Quote>();
    for (const q of dbQuotes) {
      quoteByNumber.set(q.quoteNumber, q);
    }

    const dbTrackings = await this.trackingRepo.find();
    const trackingByQuoteId = new Map<string, ServiceTracking>();
    for (const t of dbTrackings) {
      trackingByQuoteId.set(t.quoteId, t);
    }

    if (sheetCotizaciones) {
      const rows = this.extractData(sheetCotizaciones);
      for (const row of rows) {
        try {
          const rawQuoteNumber = row['Cotizacion'] || row['ID Cotización'];
          const quoteNumber = rawQuoteNumber
            ? String(rawQuoteNumber).trim()
            : null;
          if (!quoteNumber) continue;

          const hasMoreData = Object.entries(row).some(([key, value]) => {
            const k = key.trim();
            if (k === 'Cotizacion' || k === 'ID Cotización') return false;
            return value !== null && value !== '' && value !== undefined;
          });

          if (!hasMoreData) {
            continue;
          }

          // Find client using cache
          const normalizedNit = normalizeNit(row['NIT']);
          const companyName = normalizeText(row['Cliente'] || row['NombreCliente'] || row['RAZON_SOCIAL']);
          let client: Client | null = null;

          if (normalizedNit && clientByNit.has(normalizedNit)) {
            client = clientByNit.get(normalizedNit)!;
          }
          const companyKey = companyName ? this.normalizeCompanyKey(companyName) : null;
          if (!client && companyKey && clientByName.has(companyKey)) {
            client = clientByName.get(companyKey)!;
          }

          let quote = quoteByNumber.get(quoteNumber);
          if (!quote) {
            quote = this.quoteRepo.create({ quoteNumber });
          }

          // Si el excel no trae cliente, pero la cotización ya existía con un cliente, lo usamos.
          if (!client && quote.clientId) {
            client = { id: quote.clientId } as Client;
          }

          // Create dummy client if not found to avoid null constraint
          if (!client && (companyName || normalizedNit)) {
            client = this.clientRepo.create({
              companyName: companyName || 'Cliente Importado Sin Nombre',
              nit: (normalizedNit || 'PENDIENTE') as any,
            });
            client = await this.clientRepo.save(client);
            if (client.nit) clientByNit.set(client.nit, client);
            if (client.companyName)
              clientByName.set(this.normalizeCompanyKey(client.companyName), client);
          }

          if (!client) {
            throw new Error(
              'Falta información del cliente (NIT o Nombre) para vincular la cotización.',
            );
          }

          if (client) {
            quote.clientId = client.id;
          }

          const valor = parseFloat(row['Valor']);
          if (!isNaN(valor)) {
            quote.totalValue = valor;
          }
          quote.notes = (normalizeText(row['Observaciones']) || null) as any;

          quote = await this.quoteRepo.save(quote);
          quoteByNumber.set(quoteNumber, quote); // Update cache

          // Service Tracking
          let tracking = trackingByQuoteId.get(quote.id);
          if (!tracking) {
            tracking = this.trackingRepo.create({ quoteId: quote.id });
          }

          tracking.fechaPactadaServicio = this.parseDate(
            row['Fecha pactada de la Prestación del Servicio'],
          ) as any;
          tracking.idOrdenTrabajo = normalizeText(row['ID Orden de Trabajo']) as any;
          tracking.idRequisicion = normalizeText(row['ID Requisición']) as any;
          tracking.fechaReporte = this.parseDate(
            row['Fecha de Reporte'],
          ) as any;
          tracking.idReporteServicio = normalizeText(row['ID Reporte de Servicio']) as any;
          tracking.fechaRecepcionEquipos = this.parseDate(
            row['Fecha de Recepción de Equipos'],
          ) as any;
          tracking.idRecepcionEquipos = normalizeText(row['ID Recepción de Equipos']) as any;
          tracking.fechaEntregaOc = this.parseDate(
            row['Fecha de entrega OC'],
          ) as any;
          tracking.idOrdenCompra = normalizeText(row['ID Orden de Compra']) as any;
          tracking.fechaIngresoLabExterno = this.parseDate(
            row['Fecha de Ingreso a Lab. Externo'],
          ) as any;
          tracking.laboratorioExterno = normalizeText(row['Laboratorio Externo']) as any;
          tracking.fechaEntregaEquipoLabExterno = this.parseDate(
            row['Fecha de Entrega del Equipo Lab Externo'],
          ) as any;
          tracking.fechaRecogerEquipo = this.parseDate(
            row['Fecha de Recoger el Equipo'],
          ) as any;
          tracking.fechaEntregaEquipoCliente = this.parseDate(
            row['Fecha de Entrega del Equipo al Cliente'],
          ) as any;
          tracking.idReporteEntregaServicios =
            normalizeText(row['ID Reporte Entrega de Servicios']) as any;
          tracking.fechaReporteEntregaServicio = this.parseDate(
            row['Fecha de Reporte Entrega de Servicio'],
          ) as any;
          tracking.fechaEmisionCertificado = this.parseDate(
            row['Fecha de Emisión del Certificado'],
          ) as any;
          tracking.idCertificado = normalizeText(row['ID Certificado']) as any;
          tracking.fechaEntregaCertificado = this.parseDate(
            row['Fecha de Entrega Certificado'],
          ) as any;
          tracking.idFactura = normalizeText(row['ID Factura']) as any;
          tracking.fechaFactura = this.parseDate(
            row['Fecha de Factura'],
          ) as any;
          tracking.fechaPago = this.parseDate(row['Fecha de Pago']) as any;
          tracking.comprobanteEgreso = normalizeText(row['Comprobante de Egreso']) as any;

          tracking = await this.trackingRepo.save(tracking);
          trackingByQuoteId.set(quote.id, tracking); // Update cache

          result.cotizacionesImportadas++;
        } catch (e: any) {
          result.errores.push(
            `Error en cotización ${row['Cotizacion']}: ${e.message}`,
          );
        }
      }
    }

    // 3. Process "Recepción Equi"
    let sheetRecepcion: ExcelJS.Worksheet | undefined;
    workbook.eachSheet((sheet) => {
      const name = sheet.name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      if (name.includes('recepcion')) {
        sheetRecepcion = sheet;
      }
    });

    // In-memory cache for Receptions
    const dbReceptions = await this.receptionRepo.find();
    const receptionByN = new Map<string, EquipmentReception>();
    for (const r of dbReceptions) {
      if (r.nRecepcion) receptionByN.set(r.nRecepcion, r);
    }

    if (sheetRecepcion) {
      const rows = this.extractData(sheetRecepcion);
      for (const row of rows) {
        try {
          const rawNRecepcion = row['N_Recepcion'];
          const nRecepcion = rawNRecepcion
            ? String(rawNRecepcion).trim()
            : null;

          const rawQuoteNumber = row['Cotizacion'];
          const quoteNumber = rawQuoteNumber
            ? String(rawQuoteNumber).trim()
            : null;

          let quote: Quote | null = null;
          if (quoteNumber) {
            quote = quoteByNumber.get(quoteNumber) || null;
          }

          let reception: EquipmentReception | null = null;
          if (nRecepcion) {
            reception = receptionByN.get(nRecepcion) || null;
          }
          if (!reception) {
            reception = this.receptionRepo.create();
          }

          reception.nRecepcion = nRecepcion as any;
          if (quote) {
            reception.quoteId = quote.id;
            reception.clientId = quote.clientId;
          }

          reception.fechaRecepcion = (this.parseDate(row['Fecha recepción']) ||
            this.parseDate(row['Fecha de Recepción'])) as any;
          reception.cantidad = parseInt(row['Cantidad']) || 1;
          reception.magnitud = (normalizeText(row['Magnitud']) || null) as any;
          reception.acreditacion = (normalizeText(row['Acreditacion']) || null) as any;
          reception.lugarCalibracion = (normalizeText(row['Lugar_Calibracion']) || null) as any;
          reception.descripcion = (normalizeText(row['Descripcion']) || null) as any;
          reception.fechaDevolucion = this.parseDate(
            row['Fecha de devolución'],
          ) as any;
          reception.consecutivoEntrega = (normalizeText(row['Consecutivo Entrega']) || null) as any;
          reception.entregadoPor = (normalizeText(row['Entregado por']) || null) as any;
          reception.fechaCalibracion = this.parseDate(
            row['Fecha de Calibración'],
          ) as any;
          reception.fechaEnvioCertificado = this.parseDate(
            row['Fecha de envio de Certificado'],
          ) as any;
          reception.noCertificado = (normalizeText(row['No. Certificado']) || null) as any;

          reception = await this.receptionRepo.save(reception);
          if (nRecepcion) receptionByN.set(nRecepcion, reception); // Update cache

          result.recepcionesImportadas++;
        } catch (e: any) {
          result.errores.push(
            `Error en recepción ${row['N_Recepcion']}: ${e.message}`,
          );
        }
      }
    }

    return result;
  }

  private getHeaders(worksheet: ExcelJS.Worksheet): string[] {
    const headerRow = worksheet.getRow(1);
    const headers: string[] = [];
    headerRow.eachCell((cell) => {
      const v = cell.value as any;
      const text = typeof v === 'object' && v?.text ? v.text : v;
      if (text !== null && text !== undefined) {
        headers.push(String(text).replace(/[\n\r]+/g, ' ').replace(/\s+/g, ' ').trim());
      }
    });
    return headers;
  }

  private normalizeCompanyKey(name: string): string {
    return String(name)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  private extractData(worksheet: ExcelJS.Worksheet): any[] {
    const rows: any[] = [];
    let headers: string[] = [];

    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) {
        headers = (row.values as any[]).slice(1).map((h) =>
          String(h ?? '')
            .replace(/[\n\r]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim(),
        );
      } else {
        const rowData: any = {};
        const values = (row.values as any[]).slice(1);

        headers.forEach((header, index) => {
          if (!header) return;
          let val = values[index];
          if (val && typeof val === 'object' && 'result' in val)
            val = (val as any).result;
          if (val && typeof val === 'object' && 'text' in val) {
            rowData[header] = (val as any).text;
          } else if (val && typeof val === 'object' && 'hyperlink' in val) {
            rowData[header] = (val as any).text || (val as any).hyperlink;
          } else if (val && typeof val === 'object' && !(val instanceof Date)) {
            // Ignore unhandled objects like unresolved formulas
            rowData[header] = null;
          } else {
            rowData[header] = val !== undefined ? val : null;
          }
        });

        if (Object.values(rowData).some((v) => v !== null && v !== '')) {
          rows.push(rowData);
        }
      }
    });

    return rows;
  }

  private parseDate(val: any): Date | null {
    if (!val) return null;
    if (val instanceof Date) return val;
    // Excel might send strings like DD/MM/YYYY
    if (typeof val === 'string') {
      const parsed = new Date(val);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    // Excel dates are often floats (number of days since 1900-01-01)
    if (typeof val === 'number') {
      // Excel's epoch starts on Jan 1, 1900 (with the 1900 leap year bug)
      // 25569 is the difference in days between 1900 and 1970 (Unix epoch)
      const unixTime = (val - 25569) * 86400 * 1000;
      return new Date(unixTime);
    }
    return null;
  }
}
