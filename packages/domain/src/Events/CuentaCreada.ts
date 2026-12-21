import { BusinessEvent } from './BusinessEvent';
import { CuentaId } from '../Ids/CuentaId';
import { PlanCuentaId } from '../Ids/PlanCuentaId';

interface Payload { cuentaId: string; planId: string; }

export class CuentaCreada extends BusinessEvent<Payload> {
  constructor(cuentaId: CuentaId, planId: PlanCuentaId, version: number = 1, correlationId?: string) {
    super(cuentaId.value, { cuentaId: cuentaId.value, planId: planId.value }, version, correlationId);
  }
}
