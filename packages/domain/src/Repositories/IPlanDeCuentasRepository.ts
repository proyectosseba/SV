import { PlanDeCuentas } from '../Aggregates/PlanDeCuentas';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { EmpresaId } from '../Ids/EmpresaId';
import { Repository } from '../Core/Repository';

export interface IPlanDeCuentasRepository extends Repository<PlanDeCuentas> {
  findById(id: PlanCuentaId): Promise<PlanDeCuentas | null>;
  findByEmpresa(empresaId: EmpresaId): Promise<PlanDeCuentas[]>;
}
