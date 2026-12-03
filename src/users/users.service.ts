import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike, In } from 'typeorm';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { User } from './entities/user.entity';
import { TipoPersona } from './entities/tipo-persona.entity';
import { PersonaPerfil } from '../seguridad/persona/entities/persona-perfil.entity';
import { Perfil } from '../seguridad/perfil/entities/perfil.entity';
import * as bcrypt from 'bcrypt';
import { Uzdi } from '../estructura-institucional/uzdi/entities/uzdi.entity';
import { territoryScope } from '../common/context/territory-context.storage';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(TipoPersona)
    private readonly tipoPersonaRepo: Repository<TipoPersona>,
    @InjectRepository(PersonaPerfil)
    private readonly prpfRepo: Repository<PersonaPerfil>,
    @InjectRepository(Perfil)
    private readonly perfilRepo: Repository<Perfil>,
    @InjectRepository(Uzdi)
    private readonly uzdiRepo: Repository<Uzdi>,
  ) {}

  private async validarSede(
    id: number | null | undefined,
    requiere: boolean,
  ): Promise<void> {
    if (!id) {
      if (requiere)
        throw new BadRequestException('Debe asignar una UZDI activa');
      return;
    }
    if (!(await this.uzdiRepo.exists({ where: { id, estado: true } })))
      throw new BadRequestException('La UZDI no existe o está inactiva');
  }

  private esNacional(): boolean {
    return ['ADM', 'SADM'].includes(territoryScope().profileCode);
  }

  private verificarUsuario(user: User): void {
    if (!this.esNacional() && user.uzdi_id !== territoryScope().uzdiId)
      throw new ForbiddenException('Usuario fuera de su UZDI');
  }

  private async verificarPrivilegioTecnico(user: User): Promise<void> {
    if (territoryScope().profileCode === 'SADM') return;
    const perfiles = await this.perfilesAsignados(user.id);
    if (perfiles.some((p) => ['SADM', 'ADM'].includes(p.codigo)))
      throw new ForbiddenException(
        'Solo TICs puede modificar cuentas administrativas',
      );
  }

  private async cerrarSesiones(id: number): Promise<void> {
    await this.userRepository.manager.query(
      `UPDATE seguridad.sesn SET sesnfcfn = NOW(), estado = 'F'
       WHERE prsn_id = $1 AND sesnfcfn IS NULL`,
      [id],
    );
  }

  /** RF-12: todos los perfiles a asignar deben existir y estar activos. */
  private async validarPerfiles(perfilesIds: number[]): Promise<Perfil[]> {
    const ids = [...new Set(perfilesIds)];
    const perfiles = await this.perfilRepo.find({
      where: { id: In(ids), estado: true },
    });
    const encontrados = new Set(perfiles.map((p) => p.id));
    const faltantes = ids.filter((id) => !encontrados.has(id));
    if (faltantes.length) {
      throw new BadRequestException(
        `Perfiles inexistentes o inactivos (prfl_id): ${faltantes.join(', ')}. Regístrelos primero (RF-12).`,
      );
    }
    return perfiles;
  }

  /** Deja al usuario exactamente con estos perfiles (activa, reactiva o desactiva en seguridad.prpf). */
  private async sincronizarPerfiles(prsnId: number, perfilesIds: number[]) {
    const deseados = new Set(perfilesIds);
    const actuales = await this.prpfRepo.find({ where: { prsn_id: prsnId } });
    for (const a of actuales) {
      const debeEstar = deseados.has(a.prfl_id);
      if (a.estado !== debeEstar)
        await this.prpfRepo.update(a.id, { estado: debeEstar });
      deseados.delete(a.prfl_id);
    }
    for (const prflId of deseados) {
      await this.prpfRepo.save(
        this.prpfRepo.create({
          prsn_id: prsnId,
          prfl_id: prflId,
          estado: true,
        }),
      );
    }
  }

  /** Perfiles activos asignados a un usuario. */
  async perfilesAsignados(prsnId: number): Promise<Perfil[]> {
    const filas = await this.prpfRepo.find({
      where: { prsn_id: prsnId, estado: true },
      order: { prfl_id: 'ASC' },
    });
    return filas.map((f) => f.perfil).filter((p) => p?.estado);
  }

  async listarPerfiles(prsnId: number) {
    const user = await this.userRepository.findOne({ where: { id: prsnId } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    this.verificarUsuario(user);
    const perfiles = await this.perfilesAsignados(prsnId);
    return {
      message: `Perfiles asignados a ${user.login}`,
      data: perfiles.map((p) => ({
        id: p.id,
        codigo: p.codigo,
        nombre: p.nombre,
      })),
    };
  }

  async asignarPerfiles(prsnId: number, perfilesIds: number[]) {
    if (territoryScope().profileCode !== 'SADM')
      throw new ForbiddenException('Solo TICs puede asignar perfiles');
    const user = await this.userRepository.findOne({ where: { id: prsnId } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    await this.validarPerfiles(perfilesIds);
    await this.sincronizarPerfiles(prsnId, perfilesIds);
    await this.cerrarSesiones(prsnId);
    return this.listarPerfiles(prsnId);
  }

  /**
   * RF-12 → RF-01: el perfil institucional (tipo_persona) debe existir y
   * estar activo ANTES de dar de alta al usuario.
   */
  private async validarPerfilInstitucional(
    tpprId: number,
  ): Promise<TipoPersona> {
    const tipo = await this.tipoPersonaRepo.findOne({ where: { id: tpprId } });
    if (!tipo) {
      throw new BadRequestException(
        `El perfil institucional (tppr_id=${tpprId}) no existe. Regístrelo primero (RF-12).`,
      );
    }
    if (!tipo.estado) {
      throw new BadRequestException(
        `El perfil institucional "${tipo.nombre}" está inactivo.`,
      );
    }
    return tipo;
  }

  async create(createUserDto: CreateUserDto) {
    const scope = territoryScope();
    if (scope.profileCode !== 'SADM' && createUserDto.perfiles_ids?.length)
      throw new ForbiddenException(
        'La asignación de perfiles corresponde a TICs',
      );
    await this.validarSede(createUserDto.uzdi_id, scope.profileCode !== 'SADM');
    const tipoPersona = await this.validarPerfilInstitucional(
      createUserDto.tppr_id,
    );
    const perfiles = await this.validarPerfiles(
      createUserDto.perfiles_ids ?? [],
    );

    const existingUser = await this.userRepository.findOne({
      where: [{ login: createUserDto.login }, { correo: createUserDto.correo }],
    });
    if (existingUser) {
      throw new ConflictException('El login o correo ya está en uso');
    }

    const hashedPassword = await bcrypt.hash(createUserDto.password, 10);

    const datos: Partial<CreateUserDto> = { ...createUserDto };
    delete datos.perfiles_ids;
    const newUser = this.userRepository.create({
      ...datos,
      password: hashedPassword,
      tipoPersona,
      estado: true,
    });

    const savedUser = await this.userRepository.save(newUser);
    delete savedUser.password;
    if (perfiles.length)
      await this.sincronizarPerfiles(
        savedUser.id,
        perfiles.map((p) => p.id),
      );

    return {
      message: 'Usuario registrado correctamente',
      data: {
        ...savedUser,
        perfiles: perfiles.map((p) => ({
          id: p.id,
          codigo: p.codigo,
          nombre: p.nombre,
        })),
      },
    };
  }

  /** Solo usuarios activos (estado = 'V'). */
  async findAll() {
    const users = await this.userRepository.find({
      where: {
        estado: true,
        ...(this.esNacional()
          ? {}
          : { uzdi_id: territoryScope().uzdiId ?? -1 }),
      },
      order: { apellidos: 'ASC' },
    });
    return {
      message: 'Listado general de usuarios',
      data: users,
    };
  }

  async search(query: string) {
    const q = `%${query ?? ''}%`;
    const users = await this.userRepository.find({
      where: [
        {
          estado: true,
          nombres: ILike(q),
          ...(this.esNacional()
            ? {}
            : { uzdi_id: territoryScope().uzdiId ?? -1 }),
        },
        {
          estado: true,
          apellidos: ILike(q),
          ...(this.esNacional()
            ? {}
            : { uzdi_id: territoryScope().uzdiId ?? -1 }),
        },
        {
          estado: true,
          login: ILike(q),
          ...(this.esNacional()
            ? {}
            : { uzdi_id: territoryScope().uzdiId ?? -1 }),
        },
        {
          estado: true,
          correo: ILike(q),
          ...(this.esNacional()
            ? {}
            : { uzdi_id: territoryScope().uzdiId ?? -1 }),
        },
      ],
    });

    return {
      message: `Resultados de búsqueda para: ${query}`,
      data: users,
    };
  }

  async findOne(id: number) {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    this.verificarUsuario(user);
    return {
      message: `Usuario con ID ${id}`,
      data: user,
    };
  }

  /** Uso interno (AuthService): incluye el hash de la contraseña. */
  async findByLoginOrEmail(login: string) {
    return this.userRepository
      .createQueryBuilder('u')
      .addSelect('u.password')
      .leftJoinAndSelect('u.tipoPersona', 'tp')
      .where('u.login = :login OR u.correo = :login', { login })
      .getOne();
  }

  /** Uso interno (AuthService): incluye el hash de la contraseña. */
  async findById(id: number) {
    return this.userRepository
      .createQueryBuilder('u')
      .addSelect('u.password')
      .where('u.id = :id', { id })
      .getOne();
  }

  async changePassword(userId: number, newPasswordHash: string) {
    await this.userRepository.update(userId, { password: newPasswordHash });
  }

  async update(id: number, updateUserDto: UpdateUserDto) {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    this.verificarUsuario(user);
    await this.verificarPrivilegioTecnico(user);
    if (
      updateUserDto.perfiles_ids !== undefined &&
      territoryScope().profileCode !== 'SADM'
    )
      throw new ForbiddenException(
        'La asignación de perfiles corresponde a TICs',
      );
    if (updateUserDto.uzdi_id !== undefined)
      await this.validarSede(updateUserDto.uzdi_id, true);

    if (updateUserDto.tppr_id !== undefined) {
      user.tipoPersona = await this.validarPerfilInstitucional(
        updateUserDto.tppr_id,
      );
      user.tppr_id = updateUserDto.tppr_id;
    }

    if (updateUserDto.perfiles_ids !== undefined) {
      await this.validarPerfiles(updateUserDto.perfiles_ids);
      await this.sincronizarPerfiles(id, updateUserDto.perfiles_ids);
    }

    const { password, ...fields }: UpdateUserDto = updateUserDto;
    delete fields.tppr_id;
    delete fields.perfiles_ids;
    Object.assign(user, fields);
    if (password) {
      user.password = await bcrypt.hash(password, 10);
    }

    await this.userRepository.save(user);
    if (
      updateUserDto.uzdi_id !== undefined ||
      updateUserDto.perfiles_ids !== undefined
    )
      await this.cerrarSesiones(id);
    const updatedUser = await this.userRepository.findOne({ where: { id } });

    return {
      message: 'Información del usuario actualizada',
      data: updatedUser,
    };
  }

  /** Borrado lógico: estado = 'F' (el trigger deja el rastro en seguridad.historial). */
  async remove(id: number, usuarioActualId?: number) {
    if (id === usuarioActualId) {
      throw new BadRequestException('No puede desactivar su propio usuario');
    }
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    this.verificarUsuario(user);
    await this.verificarPrivilegioTecnico(user);

    await this.userRepository.update(id, { estado: false });
    await this.cerrarSesiones(id);

    return {
      message: `Usuario con ID ${id} desactivado exitosamente`,
      data: { id, estado: false },
    };
  }
}
