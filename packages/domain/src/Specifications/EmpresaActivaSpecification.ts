import { Specification } from '../Core/Specification';
import { Empresa } from '../Aggregates/Empresa';
import { EstadoEmpresa } from '../Enums/EstadoEmpresa';

export class EmpresaActivaSpecification implements Specification<Empresa> {
  isSatisfiedBy(candidate: Empresa): boolean {
    return candidate.estado === EstadoEmpresa.ACTIVA;
  }
}
