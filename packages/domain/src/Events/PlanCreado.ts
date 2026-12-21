import { BusinessEvent } from './BusinessEvent';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { EmpresaId } from '../Ids/EmpresaId';

interface Payload { planId: string; empresaId: string; }

export class PlanCreado extends BusinessEvent<Payload> {
  constructor(planId: PlanCuentaId, empresaId: EmpresaId, version: number = 1, correlationId?: string) {
    super(planId.value, { planId: planId.value, empresaId: empresaId.value }, version, correlationId);
  }
}
