import { AsientoContable } from '../Aggregates/AsientoContable';
import { AsientoId } from '../Ids/AsientoId';
import { Repository } from '../Core/Repository';

export interface IAsientoRepository extends Repository<AsientoContable> {
  findById(id: AsientoId): Promise<AsientoContable | null>;
}
