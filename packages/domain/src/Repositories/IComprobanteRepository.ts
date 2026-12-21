import { ComprobanteContable } from '../Aggregates/ComprobanteContable';
import { ComprobanteId } from '../Ids/ComprobanteId';
import { Repository } from '../Core/Repository';

export interface IComprobanteRepository extends Repository<ComprobanteContable> {
  findById(id: ComprobanteId): Promise<ComprobanteContable | null>;
}
