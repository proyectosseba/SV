import { BusinessEvent } from './BusinessEvent';
import { TenantId } from '../Ids/TenantId';

interface Payload { tenantId: string; nombre: string; }

export class TenantCreado extends BusinessEvent<Payload> {
  constructor(tenantId: TenantId, nombre: string, version: number = 1, correlationId?: string) {
    super(tenantId.value, { tenantId: tenantId.value, nombre }, version, correlationId);
  }
}
