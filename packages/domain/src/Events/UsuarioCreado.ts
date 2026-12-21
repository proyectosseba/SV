import { BusinessEvent } from './BusinessEvent';
import { UsuarioId } from '../Ids/UsuarioId';
import { TenantId } from '../Ids/TenantId';

interface Payload { usuarioId: string; tenantId: string; }

export class UsuarioCreado extends BusinessEvent<Payload> {
  constructor(usuarioId: UsuarioId, tenantId: TenantId, version: number = 1, correlationId?: string) {
    super(usuarioId.value, { usuarioId: usuarioId.value, tenantId: tenantId.value }, version, correlationId);
  }
}
