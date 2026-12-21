import { BusinessEvent } from './BusinessEvent';
import { PeriodoId } from '../Ids/PeriodoId';

interface Payload { periodoId: string; }

export class PeriodoContableReabierto extends BusinessEvent<Payload> {
  constructor(periodoId: PeriodoId, version: number = 1, correlationId?: string) {
    super(periodoId.value, { periodoId: periodoId.value }, version, correlationId);
  }
}
