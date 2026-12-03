import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';

export interface TerritoryScope {
  userId: number;
  profileId: number;
  profileCode: string;
  uzdiId: number | null;
}

export const territoryContextStorage = new AsyncLocalStorage<{
  scope?: TerritoryScope;
}>();

export function territoryScope(): TerritoryScope {
  const scope = territoryContextStorage.getStore()?.scope;
  if (!scope)
    throw new UnauthorizedException('Contexto de sesión no disponible');
  return scope;
}

export function canReadNational(): boolean {
  return territoryScope().profileCode === 'ADM';
}

export function requireUzdi(): number {
  const id = territoryScope().uzdiId;
  if (!id) throw new ForbiddenException('Usuario sin UZDI asignada');
  return id;
}

export function assertTerritory(
  uzdiId: number | null | undefined,
  read = false,
): void {
  if (read && canReadNational()) return;
  if (!uzdiId || uzdiId !== requireUzdi()) {
    throw new ForbiddenException('Registro fuera de la UZDI autorizada');
  }
}

export function scopedUzdiForRead(): number | undefined {
  return canReadNational() ? undefined : requireUzdi();
}
