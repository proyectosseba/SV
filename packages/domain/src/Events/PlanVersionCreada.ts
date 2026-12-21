import { BusinessEvent } from './BusinessEvent';
import { PlanVersionId } from '../Entities/PlanVersion';
import { PlanCuentaId } from '../Ids/PlanCuentaId';

interface Payload { versionId: string; planId: string; }

export class PlanVersionCreada extends BusinessEvent<Payload> {
  constructor(versionId: PlanVersionId, planId: PlanCuentaId, version: number = 1, correlationId?: string) {
    super(versionId.value, { versionId: versionId.value, planId: planId.value }, version, correlationId);
  }
}
