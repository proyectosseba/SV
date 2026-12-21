import { Empresa } from '../Aggregates/Empresa';
import { EmpresaId } from '../Ids/EmpresaId';
import { TenantId } from '../Ids/TenantId';
import { Repository } from '../Core/Repository';

export interface IEmpresaRepository extends Repository<Empresa> {
  findById(id: EmpresaId): Promise<Empresa | null>;
  findByTenant(tenantId: TenantId): Promise<Empresa[]>;
}
