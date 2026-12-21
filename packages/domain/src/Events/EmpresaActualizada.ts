import { BusinessEvent } from './BusinessEvent';
import { EmpresaId } from '../Ids/EmpresaId';

interface Payload { empresaId: string; }

export class EmpresaActualizada extends BusinessEvent<Payload> {
  constructor(empresaId: EmpresaId, version: number = 1, correlationId?: string) {
    super(empresaId.value, { empresaId: empresaId.value }, version, correlationId);
  }
}
