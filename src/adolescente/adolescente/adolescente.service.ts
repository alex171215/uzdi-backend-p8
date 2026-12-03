import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateAdolescenteDto } from './dto/create-adolescente.dto';
import { UpdateAdolescenteDto } from './dto/update-adolescente.dto';
import { Adolescente } from './entities/adolescente.entity';
import {
  assertTerritory,
  canReadNational,
  requireUzdi,
  scopedUzdiForRead,
} from '../../common/context/territory-context.storage';

@Injectable()
export class AdolescenteService {
  constructor(
    @InjectRepository(Adolescente)
    private readonly repository: Repository<Adolescente>,
  ) {}

  create(createAdolescenteDto: CreateAdolescenteDto) {
    const uzdiId = canReadNational()
      ? createAdolescenteDto.uzdi_id
      : requireUzdi();
    if (!uzdiId)
      throw new BadRequestException('Debe asignar una UZDI al adolescente');
    if (createAdolescenteDto.uzdi_id && createAdolescenteDto.uzdi_id !== uzdiId)
      throw new ForbiddenException('No puede crear adolescentes en otra UZDI');
    const newEntity = this.repository.create({
      ...createAdolescenteDto,
      uzdi_id: uzdiId,
    });
    return this.repository.save(newEntity);
  }

  findAll() {
    return this.repository.find({
      where: {
        estado: true,
        ...(scopedUzdiForRead() ? { uzdi_id: scopedUzdiForRead() } : {}),
      },
      order: { apellido: 'ASC', nombre: 'ASC' },
    });
  }

  async search(query: string) {
    if (!query || !query.trim()) {
      throw new BadRequestException('El parámetro q es obligatorio');
    }
    // Búsqueda sin distinguir mayúsculas ni tildes: "perez" encuentra "Pérez".
    const q = `%${query.trim()}%`;
    const sinTildes = (col: string) =>
      `translate(lower(${col}), 'áéíóúüñ', 'aeiouun')`;
    return this.repository
      .createQueryBuilder('a')
      .where('a.estado = :activo', { activo: 'V' })
      .andWhere(
        scopedUzdiForRead() ? 'a.uzdi_id = :scopeUzdi' : '1=1',
        scopedUzdiForRead() ? { scopeUzdi: scopedUzdiForRead() } : {},
      )
      .andWhere(
        `(${sinTildes('a.nombre')} LIKE ${sinTildes(':q')}
          OR ${sinTildes('a.apellido')} LIKE ${sinTildes(':q')}
          OR ${sinTildes("a.nombre || ' ' || a.apellido")} LIKE ${sinTildes(':q')}
          OR lower(a.cedula) LIKE lower(:q))`,
        { q },
      )
      .orderBy('a.apellido', 'ASC')
      .addOrderBy('a.nombre', 'ASC')
      .getMany();
  }

  async findOne(id: number) {
    const adolescente = await this.repository.findOne({
      where: { id, estado: true },
    });
    if (!adolescente)
      throw new NotFoundException('Adolescente activo no encontrado');
    assertTerritory(adolescente.uzdi_id, true);
    return adolescente;
  }

  async update(id: number, updateAdolescenteDto: UpdateAdolescenteDto) {
    const actual = await this.findOne(id);
    if (
      updateAdolescenteDto.uzdi_id !== undefined &&
      updateAdolescenteDto.uzdi_id !== actual.uzdi_id
    )
      throw new ForbiddenException(
        'El traslado requiere un procedimiento autorizado',
      );
    const result = await this.repository.update(
      { id, estado: true, uzdi_id: actual.uzdi_id },
      updateAdolescenteDto,
    );
    if (!result.affected)
      throw new NotFoundException('Adolescente activo no encontrado');
    return result;
  }

  async remove(id: number) {
    const actual = await this.findOne(id);
    const result = await this.repository.update(
      { id, estado: true, uzdi_id: actual.uzdi_id },
      { estado: false },
    );
    if (!result.affected)
      throw new NotFoundException('Adolescente activo no encontrado');
    return result;
  }
}
