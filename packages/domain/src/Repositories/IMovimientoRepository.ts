import { MovimientoContable } from '../Entities/MovimientoContable';
import { MovimientoId } from '../Ids/MovimientoId';
import { Repository } from '../Core/Repository';

export interface IMovimientoRepository extends Repository<MovimientoContable> {
  findById(id: MovimientoId): Promise<MovimientoContable | null>;
}
