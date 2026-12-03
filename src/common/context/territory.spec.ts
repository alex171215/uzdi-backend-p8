import { ForbiddenException } from '@nestjs/common';
import { Repository } from 'typeorm';
import {
  territoryContextStorage,
  type TerritoryScope,
} from './territory-context.storage';
import { AdolescenteService } from '../../adolescente/adolescente/adolescente.service';
import { Adolescente } from '../../adolescente/adolescente/entities/adolescente.entity';
import { ExpedienteService } from '../../adolescente/expediente/expediente.service';
import { Expediente } from '../../adolescente/expediente/entities/expediente.entity';
import { Infraccion } from '../../adolescente/infraccion/entities/infraccion.entity';
import { Uzdi } from '../../estructura-institucional/uzdi/entities/uzdi.entity';
import { UzdiService } from '../../estructura-institucional/uzdi/uzdi.service';
import { Canton } from '../../estructura-institucional/canton/entities/canton.entity';
import { ReportesService } from '../../reportes/reportes.service';

const local: TerritoryScope = {
  userId: 7,
  profileId: 3,
  profileCode: 'LEGAL',
  uzdiId: 1,
};
const enSede = <T>(fn: () => T): T =>
  territoryContextStorage.run({ scope: local }, fn);

describe('aislamiento territorial', () => {
  it('rechaza detalle de adolescente de otra UZDI con 403', async () => {
    const service = new AdolescenteService({
      findOne: jest.fn().mockResolvedValue({ id: 4, estado: true, uzdi_id: 2 }),
    } as unknown as Repository<Adolescente>);
    await expect(enSede(() => service.findOne(4))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('impone sede de sesión al crear y filtra listados', async () => {
    const create = jest.fn().mockImplementation((value) => value);
    const save = jest.fn().mockImplementation(async (value) => value);
    const find = jest.fn().mockResolvedValue([]);
    const service = new AdolescenteService({
      create,
      save,
      find,
    } as unknown as Repository<Adolescente>);
    await enSede(() => service.create({ nombre: 'A' } as any));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ uzdi_id: 1 }),
    );
    await enSede(() => service.findAll());
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ uzdi_id: 1 }),
      }),
    );
    expect(() => enSede(() => service.create({ uzdi_id: 2 } as any))).toThrow(
      ForbiddenException,
    );
  });

  it('impide crear un expediente para un adolescente de otra sede', async () => {
    const service = new ExpedienteService(
      {} as Repository<Expediente>,
      {} as Repository<Infraccion>,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ id: 9, estado: true, uzdi_id: 2 }),
      } as unknown as Repository<Adolescente>,
      {} as Repository<Uzdi>,
    );
    await expect(
      enSede(() => service.create({ adlc_id: 9, uzdi_id: 1, infc_id: 1 })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('solo lista la UZDI propia para un perfil local', async () => {
    const find = jest.fn().mockResolvedValue([]);
    const service = new UzdiService(
      { find } as unknown as Repository<Uzdi>,
      {} as Repository<Canton>,
    );
    await enSede(() => service.findAll());
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 1 }),
      }),
    );
  });

  it('rechaza detalle de otra UZDI', async () => {
    const service = new UzdiService(
      {
        findOne: jest.fn().mockResolvedValue({ id: 2, estado: true }),
      } as unknown as Repository<Uzdi>,
      {} as Repository<Canton>,
    );
    await expect(enSede(() => service.findOne(2))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('filtra el consolidado de expedientes antes de recuperar filas', async () => {
    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const service = new ReportesService(
      {} as Repository<Adolescente>,
      {
        createQueryBuilder: jest.fn().mockReturnValue(qb),
      } as unknown as Repository<Expediente>,
      {} as Repository<Uzdi>,
    );
    const reporte = await enSede(() => service.obtenerReporteExpedientes({}));
    expect(qb.andWhere).toHaveBeenCalledWith('expe.uzdi_id = :sede', {
      sede: 1,
    });
    expect(reporte.filtros_aplicados.uzdi_id).toBe(1);
  });
});
