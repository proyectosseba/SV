import { Specification } from '../Core/Specification';
import { Usuario } from '../Aggregates/Usuario';
import { EstadoUsuario } from '../Enums/EstadoUsuario';

export class UsuarioActivoSpecification implements Specification<Usuario> {
  isSatisfiedBy(candidate: Usuario): boolean {
    return candidate.estado === EstadoUsuario.ACTIVO;
  }
}
