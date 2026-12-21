import { CuentaId } from '../Ids/CuentaId';
import { EmpresaId } from '../Ids/EmpresaId';
import { Repository } from '../Core/Repository';
// Assuming PlanCuenta aggregate will be built later.
export interface IPlanCuentaRepository extends Repository<any> {
  findById(id: CuentaId): Promise<any | null>;
  findByEmpresa(empresaId: EmpresaId): Promise<any[]>;
}
