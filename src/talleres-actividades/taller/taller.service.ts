import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateTallerDto } from './dto/create-taller.dto';
import { UpdateTallerDto } from './dto/update-taller.dto';
import { Taller } from './entities/taller.entity';
import { Uzdi } from '../../estructura-institucional/uzdi/entities/uzdi.entity';
import { User } from '../../users/entities/user.entity';
import {
  assertTerritory,
  scopedUzdiForRead,
  requireUzdi,
  canReadNational,
} from '../../common/context/territory-context.storage';

@Injectable()
export class TallerService {
  constructor(
    @InjectRepository(Taller)
    private readonly repository: Repository<Taller>,
    @InjectRepository(Uzdi)
    private readonly uzdiRepository: Repository<Uzdi>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  private validarHoras(horaInicio: string, horaFin: string) {
    if (horaFin <= horaInicio) {
      throw new BadRequestException(
        'La hora de finalización debe ser estrictamente posterior a la hora de inicio',
      );
    }
  }

  async create(createTallerDto: CreateTallerDto) {
    if (!canReadNational() && createTallerDto.uzdi_id !== requireUzdi())
      throw new ForbiddenException('No puede crear talleres en otra UZDI');
    this.validarHoras(createTallerDto.hora_inicio, createTallerDto.hora_fin);

    const uzdi = await this.uzdiRepository.findOne({
      where: { id: createTallerDto.uzdi_id, estado: true },
    });
    if (!uzdi) {
      throw new NotFoundException(
        'La sede UZDI especificada no existe o está inactiva',
      );
    }

    const responsable = await this.userRepository.findOne({
      where: { id: createTallerDto.prsn_id, estado: true },
    });
    if (!responsable) {
      throw new NotFoundException(
        'El profesional responsable especificado no existe o está inactivo',
      );
    }
    if (responsable.uzdi_id !== createTallerDto.uzdi_id)
      throw new ForbiddenException('El responsable pertenece a otra UZDI');

    const newEntity = this.repository.create(createTallerDto);
    return this.repository.save(newEntity);
  }

  async findAll() {
    return this.repository.find({
      where: {
        estado: true,
        ...(scopedUzdiForRead() ? { uzdi_id: scopedUzdiForRead() } : {}),
      },
      order: { fecha: 'DESC', hora_inicio: 'ASC' },
    });
  }

  async findOne(id: number) {
    const item = await this.repository.findOne({
      where: { id, estado: true },
    });
    if (!item) {
      throw new NotFoundException('Taller activo no encontrado');
    }
    assertTerritory(item.uzdi_id, true);
    return item;
  }

  async update(id: number, updateTallerDto: UpdateTallerDto) {
    const item = await this.findOne(id);
    if (
      updateTallerDto.uzdi_id !== undefined &&
      updateTallerDto.uzdi_id !== item.uzdi_id
    )
      throw new ForbiddenException(
        'El traslado de taller requiere autorización',
      );

    const hInicio = updateTallerDto.hora_inicio ?? item.hora_inicio;
    const hFin = updateTallerDto.hora_fin ?? item.hora_fin;
    this.validarHoras(hInicio, hFin);

    if (updateTallerDto.prsn_id && updateTallerDto.prsn_id !== item.prsn_id) {
      const responsable = await this.userRepository.findOne({
        where: { id: updateTallerDto.prsn_id, estado: true },
      });
      if (!responsable) {
        throw new NotFoundException(
          'El responsable especificado no existe o está inactivo',
        );
      }
      if (responsable.uzdi_id !== item.uzdi_id)
        throw new ForbiddenException('El responsable pertenece a otra UZDI');
    }

    await this.repository.update(
      { id, estado: true, uzdi_id: item.uzdi_id },
      updateTallerDto,
    );
    return this.findOne(id);
  }

  async remove(id: number) {
    const item = await this.findOne(id);
    const result = await this.repository.update(
      { id, estado: true, uzdi_id: item.uzdi_id },
      { estado: false },
    );
    if (!result.affected) {
      throw new NotFoundException('Taller activo no encontrado');
    }
    return { message: 'Taller inactivado correctamente' };
  }
}
