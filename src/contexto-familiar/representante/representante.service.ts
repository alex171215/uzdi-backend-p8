import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateRepresentanteDto } from './dto/create-representante.dto';
import { UpdateRepresentanteDto } from './dto/update-representante.dto';
import { Representante } from './entities/representante.entity';
import { Canton } from '../../estructura-institucional/canton/entities/canton.entity';
import {
  assertTerritory,
  canReadNational,
  requireUzdi,
} from '../../common/context/territory-context.storage';

@Injectable()
export class RepresentanteService {
  constructor(
    @InjectRepository(Representante)
    private readonly repository: Repository<Representante>,
    @InjectRepository(Canton)
    private readonly cantonRepository: Repository<Canton>,
  ) {}

  private async assertVisible(id: number): Promise<void> {
    if (canReadNational()) return;
    const rows: unknown[] = await this.repository.query(
      `SELECT 1 FROM contexto_familiar.adolescente_representante v
       JOIN adolescente.adolescente a ON a.adlc_id = v.adlc_id
       WHERE v.repr_id = $1 AND v.estado = 'V' AND a.estado = 'V'
         AND a.uzdi_id = $2 LIMIT 1`,
      [id, requireUzdi()],
    );
    if (!rows.length)
      throw new ForbiddenException('Representante fuera de su UZDI');
  }

  private async assertNotShared(id: number): Promise<void> {
    if (canReadNational()) return;
    const rows: Array<{ uzdi_id: number }> = await this.repository.query(
      `SELECT DISTINCT a.uzdi_id FROM contexto_familiar.adolescente_representante v
       JOIN adolescente.adolescente a ON a.adlc_id = v.adlc_id
       WHERE v.repr_id = $1 AND v.estado = 'V'`,
      [id],
    );
    if (rows.some((r) => Number(r.uzdi_id) !== requireUzdi()))
      throw new ForbiddenException(
        'La ficha compartida requiere conciliación nacional',
      );
  }

  async create(createRepresentanteDto: CreateRepresentanteDto) {
    if (
      !canReadNational() &&
      (!createRepresentanteDto.adlc_id || !createRepresentanteDto.tprt_id)
    )
      throw new BadRequestException(
        'El alta local requiere adolescente y parentesco',
      );
    if (createRepresentanteDto.adlc_id) {
      const rows: Array<{ uzdi_id: number }> = await this.repository.query(
        `SELECT uzdi_id FROM adolescente.adolescente WHERE adlc_id = $1 AND estado = 'V'`,
        [createRepresentanteDto.adlc_id],
      );
      if (!rows.length)
        throw new NotFoundException('Adolescente no encontrado');
      assertTerritory(Number(rows[0].uzdi_id), true);
    }
    const canton = await this.cantonRepository.findOne({
      where: { id: createRepresentanteDto.cntn_id, estado: true },
    });
    if (!canton) {
      throw new NotFoundException(
        'El cantón especificado no existe o está inactivo',
      );
    }

    const existeCedula = await this.repository.findOne({
      where: { cedula: createRepresentanteDto.cedula, estado: true },
    });
    if (existeCedula) {
      throw new ConflictException(
        'La identidad ya está registrada; use la vinculación por cédula',
      );
    }

    const { adlc_id, tprt_id, ...datos } = createRepresentanteDto;
    return this.repository.manager.transaction(async (manager) => {
      const newEntity = await manager
        .getRepository(Representante)
        .save(manager.getRepository(Representante).create(datos));
      if (adlc_id && tprt_id)
        await manager.query(
          `INSERT INTO contexto_familiar.adolescente_representante
         (adlc_id, repr_id, tprt_id, estado) VALUES ($1, $2, $3, 'V')`,
          [adlc_id, newEntity.id, tprt_id],
        );
      return newEntity;
    });
  }

  async findAll() {
    if (!canReadNational())
      return this.repository
        .createQueryBuilder('r')
        .innerJoin(
          'contexto_familiar.adolescente_representante',
          'v',
          "v.repr_id = r.id AND v.estado = 'V'",
        )
        .innerJoin(
          'adolescente.adolescente',
          'a',
          "a.adlc_id = v.adlc_id AND a.estado = 'V'",
        )
        .where('r.estado = :activo AND a.uzdi_id = :sede', {
          activo: 'V',
          sede: requireUzdi(),
        })
        .distinct(true)
        .orderBy('r.apellido', 'ASC')
        .getMany();
    return this.repository.find({
      where: { estado: true },
      order: { apellido: 'ASC', nombre: 'ASC' },
    });
  }

  async findOne(id: number) {
    const item = await this.repository.findOne({
      where: { id, estado: true },
    });
    if (!item) {
      throw new NotFoundException('Representante activo no encontrado');
    }
    await this.assertVisible(item.id);
    return item;
  }

  async findByCedula(cedula: string) {
    const item = await this.repository.findOne({
      where: { cedula, estado: true },
    });
    if (!item) {
      throw new NotFoundException(
        `Representante activo con cédula ${cedula} no encontrado`,
      );
    }
    await this.assertVisible(item.id);
    return item;
  }

  async update(id: number, updateRepresentanteDto: UpdateRepresentanteDto) {
    if (updateRepresentanteDto.adlc_id || updateRepresentanteDto.tprt_id)
      throw new BadRequestException(
        'Los vínculos se editan en adolescente-representante',
      );
    const item = await this.findOne(id);
    await this.assertNotShared(id);

    if (
      updateRepresentanteDto.cntn_id &&
      updateRepresentanteDto.cntn_id !== item.cntn_id
    ) {
      const canton = await this.cantonRepository.findOne({
        where: { id: updateRepresentanteDto.cntn_id, estado: true },
      });
      if (!canton) {
        throw new NotFoundException(
          'El cantón especificado no existe o está inactivo',
        );
      }
    }

    if (
      updateRepresentanteDto.cedula &&
      updateRepresentanteDto.cedula !== item.cedula
    ) {
      const duplicado = await this.repository.findOne({
        where: { cedula: updateRepresentanteDto.cedula, estado: true },
      });
      if (duplicado && duplicado.id !== id) {
        throw new ConflictException(
          `La cédula ${updateRepresentanteDto.cedula} ya se encuentra registrada en otro representante`,
        );
      }
    }

    const {
      adlc_id: _adlc,
      tprt_id: _tprt,
      ...campos
    } = updateRepresentanteDto;
    await this.repository.update({ id, estado: true }, campos);
    return this.findOne(id);
  }

  async remove(id: number) {
    await this.findOne(id);
    await this.assertNotShared(id);
    const result = await this.repository.update(
      { id, estado: true },
      { estado: false },
    );
    if (!result.affected) {
      throw new NotFoundException('Representante activo no encontrado');
    }
    return { message: 'Representante inactivado correctamente' };
  }
}
