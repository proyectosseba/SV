import { PeriodoContable } from '../Aggregates/PeriodoContable';
import { PeriodoId } from '../Ids/PeriodoId';
import { EmpresaId } from '../Ids/EmpresaId';
import { Repository } from '../Core/Repository';

export interface IPeriodoRepository extends Repository<PeriodoContable> {
  findById(id: PeriodoId): Promise<PeriodoContable | null>;
  findByEmpresa(empresaId: EmpresaId): Promise<PeriodoContable[]>;
}
