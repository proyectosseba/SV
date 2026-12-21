import { BusinessEvent } from './BusinessEvent';
import { CuentaId } from '../Ids/CuentaId';

interface Payload { cuentaId: string; }

export class CuentaActivada extends BusinessEvent<Payload> {
  constructor(cuentaId: CuentaId, version: number = 1, correlationId?: string) {
    super(cuentaId.value, { cuentaId: cuentaId.value }, version, correlationId);
  }
}
