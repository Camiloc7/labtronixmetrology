import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike } from 'typeorm';
import { Client } from './entities/client.entity';
import { CreateClientDto } from './dto/create-client.dto';
import { UpdateClientDto } from './dto/update-client.dto';
import { ExcelService } from '../common/excel/excel.service';
import {
  joinForLegacy,
  parseClientRow,
  splitPhones,
  splitEmails,
} from '../common/utils/client-import';

import { PaginationDto } from '../common/dto/pagination.dto';
import { PaginatedResult } from '../common/interfaces/paginated-result.interface';

@Injectable()
export class ClientsService {
  constructor(
    @InjectRepository(Client)
    private readonly clientsRepo: Repository<Client>,
    private readonly excelService: ExcelService,
  ) {}

  async findAll(paginationDto: PaginationDto): Promise<PaginatedResult<Client>> {
    const { page = 1, limit = 10, search } = paginationDto;
    const skip = (page - 1) * limit;

    const where = search
      ? [
          { companyName: ILike(`%${search}%`) },
          { nit: ILike(`%${search}%`) },
          { contactName: ILike(`%${search}%`) },
        ]
      : {};

    const [data, total] = await this.clientsRepo.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      take: limit,
      skip,
    });

    return {
      data,
      meta: {
        total,
        page,
        lastPage: Math.ceil(total / limit),
        limit,
      },
    };
  }

  async findOne(id: string): Promise<Client> {
    const client = await this.clientsRepo.findOne({ where: { id } });
    if (!client) throw new NotFoundException(`Cliente ${id} no encontrado`);
    return client;
  }

  async create(dto: CreateClientDto): Promise<Client> {
    const client = this.clientsRepo.create(dto);
    return this.clientsRepo.save(client);
  }

  async update(id: string, dto: UpdateClientDto): Promise<Client> {
    const client = await this.findOne(id);
    return this.clientsRepo.save({ ...client, ...dto });
  }

  async deactivate(id: string): Promise<{ message: string }> {
    const client = await this.findOne(id);
    await this.clientsRepo.save({ ...client, isActive: false });
    return { message: 'Cliente desactivado correctamente' };
  }

  async exportToExcel(): Promise<Buffer> {
    const clients = await this.clientsRepo.find({ order: { createdAt: 'DESC' } });
    // El Excel exportado usa las mismas columnas que acepta el importador,
    // para poder descargar, editar y volver a subir sin perder teléfonos,
    // correos ni el cargo del contacto.
    const data = clients.map((client) => {
      const contacts = client.contacts || [];
      const primary = contacts.find((c) => c.isPrimary) || contacts[0];
      const phones = [
        ...new Set([
          ...contacts.flatMap((c) => c.phones || []),
          ...splitPhones(client.phone),
          ...splitPhones(client.telefonoTecnico),
          ...splitPhones(client.telefonoComercial),
        ]),
      ].filter(Boolean);
      const emails = [
        ...new Set([
          ...contacts.flatMap((c) => c.emails || []),
          ...splitEmails(client.email),
          ...splitEmails(client.emailTecnico),
          ...splitEmails(client.emailComercial),
        ]),
      ].filter(Boolean);
      return {
        COD_CLIENTE: client.codCliente,
        NombreEmpresa: client.companyName,
        NIT: client.nit,
        Contacto: primary?.name || client.contactName,
        CONTACTO_TEC: primary?.name || client.contactoTecnico,
        Cargo: primary?.position || '',
        Telefono: joinForLegacy(phones, 250),
        TELEFONO_COM: joinForLegacy(splitPhones(client.telefonoComercial), 250),
        Email: joinForLegacy(emails, 250, '; '),
        Direccion: client.address,
        Ciudad: client.city,
        Estado: client.isActive ? 'Activo' : 'Inactivo',
        Notas: client.notes,
        ID: client.id,
      };
    });
    return this.excelService.exportToExcel(data, 'Clientes');
  }

  async importFromExcel(buffer: Buffer): Promise<{ total: number; created: number; updated: number }> {
    const data = await this.excelService.importFromExcel(buffer);
    let created = 0;
    let updated = 0;

    for (const row of data) {
      const parsed = parseClientRow(row);
      if (!parsed.companyName) continue; // El nombre es obligatorio

      let client: Client | null = null;
      if (parsed.nit) {
        client = await this.clientsRepo.findOne({ where: { nit: parsed.nit } });
      }
      if (!client && parsed.codCliente) {
        client = await this.clientsRepo.findOne({ where: { codCliente: parsed.codCliente } });
      }
      if (!client) {
        client = await this.clientsRepo.findOne({ where: { companyName: parsed.companyName } });
      }

      const payload: Partial<Client> = {
        companyName: parsed.companyName,
        nit: parsed.nit || (client?.nit ?? undefined),
        codCliente: parsed.codCliente || (client?.codCliente ?? undefined),
        contactName: parsed.contactName || (client?.contactName ?? undefined),
        contactoTecnico: parsed.contactName || (client?.contactoTecnico ?? undefined),
        contactoComercial: parsed.contactName || (client?.contactoComercial ?? undefined),
        phone: joinForLegacy(parsed.phones) || client?.phone,
        telefonoTecnico: joinForLegacy(parsed.tecnicoPhones) || client?.telefonoTecnico,
        telefonoComercial: joinForLegacy(parsed.comercialPhones) || client?.telefonoComercial,
        email: joinForLegacy(parsed.emails, 200, '; ') || client?.email,
        emailTecnico: joinForLegacy(parsed.emails, 200, '; ') || client?.emailTecnico,
        emailComercial: joinForLegacy(parsed.emails, 200, '; ') || client?.emailComercial,
        address: parsed.address || client?.address,
        city: parsed.city || client?.city,
        notes: parsed.notes || client?.notes,
        isActive: parsed.isActive === null ? (client?.isActive ?? true) : parsed.isActive,
      };
      // contacts[] conserva TODOS los teléfonos, correos y el cargo inferido.
      if (parsed.contact) payload.contacts = [parsed.contact];

      if (client) {
        await this.clientsRepo.save({ ...client, ...payload });
        updated++;
      } else {
        await this.clientsRepo.save(this.clientsRepo.create(payload));
        created++;
      }
    }

    return { total: data.length, created, updated };
  }
}
