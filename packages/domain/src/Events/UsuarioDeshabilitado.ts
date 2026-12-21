import { BusinessEvent } from './BusinessEvent';
import { UsuarioId } from '../Ids/UsuarioId';

interface Payload { usuarioId: string; }

export class UsuarioDeshabilitado extends BusinessEvent<Payload> {
  constructor(usuarioId: UsuarioId, version: number = 1, correlationId?: string) {
    super(usuarioId.value, { usuarioId: usuarioId.value }, version, correlationId);
  }
}
