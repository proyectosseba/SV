import { Specification } from '../Core/Specification';
import { Tenant } from '../Aggregates/Tenant';
import { EstadoEmpresa } from '../Enums/EstadoEmpresa';

export class TenantActivoSpecification implements Specification<Tenant> {
  isSatisfiedBy(candidate: Tenant): boolean {
    return candidate.activo;
  }
}
