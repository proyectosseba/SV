import { BusinessEvent } from './BusinessEvent';
import { EmpresaId } from '../Ids/EmpresaId';
import { TenantId } from '../Ids/TenantId';

interface Payload { empresaId: string; tenantId: string; }

export class EmpresaCreada extends BusinessEvent<Payload> {
  constructor(empresaId: EmpresaId, tenantId: TenantId, version: number = 1, correlationId?: string) {
    super(empresaId.value, { empresaId: empresaId.value, tenantId: tenantId.value }, version, correlationId);
  }
}
