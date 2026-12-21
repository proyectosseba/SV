import { BusinessEvent } from './BusinessEvent';
import { MovimientoId } from '../Ids/MovimientoId';
import { AsientoId } from '../Ids/AsientoId';

interface Payload { movimientoId: string; asientoId: string; }

export class MovimientoContableCreado extends BusinessEvent<Payload> {
  constructor(movimientoId: MovimientoId, asientoId: AsientoId, version: number = 1, correlationId?: string) {
    super(movimientoId.value, { movimientoId: movimientoId.value, asientoId: asientoId.value }, version, correlationId);
  }
}
