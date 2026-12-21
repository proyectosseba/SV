import { CuentaContable } from '../Aggregates/CuentaContable';
import { CuentaId } from '../Ids/CuentaId';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { Repository } from '../Core/Repository';

export interface ICuentaContableRepository extends Repository<CuentaContable> {
  findById(id: CuentaId): Promise<CuentaContable | null>;
  findByPlan(planId: PlanCuentaId): Promise<CuentaContable[]>;
}
